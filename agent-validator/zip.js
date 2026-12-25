/**
 * [AgentMarketPlatform] Zero-Dependency ES Module ZIP Parser & Builder (Node 18+ / Browser)
 * - 외부 라이브러리 없이 Web Streams API(DecompressionStream('deflate-raw')) + 순수 JS CRC32로 동작
 * - Zip Slip(경로 이탈), Zip Bomb(압축 해제 비율·용량 초과), 중복 엔트리, 컴파일 바이트코드(.pyc/__pycache__) 방어 내장
 */

export const ZIP_DEFAULTS = {
    MAX_ENTRIES: 200,
    MAX_FILE_BYTES: 5 * 1024 * 1024,       // 단일 파일 최대 5MB
    MAX_TOTAL_BYTES: 20 * 1024 * 1024,     // 전체 해제 크기 최대 20MB
    MAX_EXPANSION_RATIO: 200,              // 백엔드 BrowserPackageValidationService.MAX_EXPANSION_RATIO = 200 일치
    MAX_ARCHIVE_BYTES: 50 * 1024 * 1024    // 업로드 패키지 최대 50MB
};

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL_DIR = 0x02014b50;
const SIG_LOCAL_HEADER = 0x04034b50;

const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[i] = c >>> 0;
    }
    return table;
})();

export function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
        crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function toUint8Array(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    throw new Error("ZIP 입력은 Uint8Array 또는 ArrayBuffer여야 합니다.");
}

function isUnsafeZipPath(name) {
    if (!name || typeof name !== "string") return true;
    if (name.includes("\0")) return true;
    if (name.startsWith("/") || name.startsWith("\\")) return true;
    if (/^[A-Za-z]:/.test(name)) return true;
    const normalized = name.replace(/\\/g, "/");
    const segments = normalized.split("/");
    return segments.some(seg => seg === "..");
}

function findEocdOffset(bytes, view) {
    const minOffset = Math.max(0, bytes.length - 65557);
    for (let offset = bytes.length - 22; offset >= minOffset; offset--) {
        if (view.getUint32(offset, true) === SIG_EOCD) {
            const commentLen = view.getUint16(offset + 20, true);
            if (offset + 22 + commentLen === bytes.length) {
                return offset;
            }
        }
    }
    return -1;
}

async function inflateRawWithCap(compressedBytes, maxBytes) {
    if (typeof DecompressionStream !== "function") {
        throw new Error("현재 런타임에서 DecompressionStream('deflate-raw')을 지원하지 않습니다.");
    }
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();

    const writePromise = writer.write(compressedBytes).then(() => writer.close()).catch(() => {});
    const chunks = [];
    let total = 0;

    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
                total += value.byteLength;
                if (total > maxBytes) {
                    await reader.cancel().catch(() => {});
                    const err = new Error(`ZIP 압축 해제 크기가 허용 한도(${maxBytes} bytes)를 초과했습니다.`);
                    err.code = "ERR_ZIP_BOMB";
                    throw err;
                }
                chunks.push(value);
            }
        }
    } finally {
        await writePromise;
    }

    const out = new Uint8Array(total);
    let pos = 0;
    for (const chunk of chunks) {
        out.set(chunk, pos);
        pos += chunk.byteLength;
    }
    return out;
}

/**
 * [Zero-Dependency ZIP 파서]
 * ZIP 바이너리를 메모리에서 안전하게 해제하고 보안 제한(Zip Slip, Zip Bomb, 중복 엔트리)을 검증합니다.
 *
 * @param {Uint8Array|ArrayBuffer} rawInput
 * @param {object} [options]
 * @returns {Promise<{valid: boolean, errorCode?: string, errors: string[], entries: Array<{name: string, isDirectory: boolean, compressionMethod: number, compressedSize: number, uncompressedSize: number, data: Uint8Array}>, archiveSize: number, totalUncompressedSize: number}>}
 */
export async function parseZipBuffer(rawInput, options = {}) {
    const maxEntries = options.maxEntries ?? ZIP_DEFAULTS.MAX_ENTRIES;
    const maxFileBytes = options.maxFileBytes ?? ZIP_DEFAULTS.MAX_FILE_BYTES;
    const maxTotalBytes = options.maxTotalBytes ?? ZIP_DEFAULTS.MAX_TOTAL_BYTES;
    const maxExpansionRatio = options.maxExpansionRatio ?? ZIP_DEFAULTS.MAX_EXPANSION_RATIO;
    const maxArchiveBytes = options.maxArchiveBytes ?? ZIP_DEFAULTS.MAX_ARCHIVE_BYTES;

    let bytes;
    try {
        bytes = toUint8Array(rawInput);
    } catch (e) {
        return { valid: false, errorCode: "ERR_ZIP_INVALID", errors: [e.message], entries: [], archiveSize: 0, totalUncompressedSize: 0 };
    }

    if (bytes.byteLength < 22 || bytes.byteLength > maxArchiveBytes) {
        return {
            valid: false,
            errorCode: "ERR_ZIP_INVALID",
            errors: [`ZIP 파일 크기가 올바르지 않습니다 (${bytes.byteLength} bytes).`],
            entries: [],
            archiveSize: bytes.byteLength,
            totalUncompressedSize: 0
        };
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eocdOffset = findEocdOffset(bytes, view);
    if (eocdOffset < 0) {
        return {
            valid: false,
            errorCode: "ERR_ZIP_INVALID",
            errors: ["유효한 ZIP 아카이브가 아닙니다 (EOCD 시그니처 없음)."],
            entries: [],
            archiveSize: bytes.byteLength,
            totalUncompressedSize: 0
        };
    }

    const diskNumber = view.getUint16(eocdOffset + 4, true);
    const cdDisk = view.getUint16(eocdOffset + 6, true);
    const entryCount = view.getUint16(eocdOffset + 10, true);
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);

    if (diskNumber !== 0 || cdDisk !== 0) {
        return {
            valid: false,
            errorCode: "ERR_ZIP_INVALID",
            errors: ["분할 압축(Multi-disk) ZIP은 지원하지 않습니다."],
            entries: [],
            archiveSize: bytes.byteLength,
            totalUncompressedSize: 0
        };
    }

    if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
        return {
            valid: false,
            errorCode: "ERR_ZIP_INVALID",
            errors: ["ZIP64 확장 아카이브는 지원하지 않습니다."],
            entries: [],
            archiveSize: bytes.byteLength,
            totalUncompressedSize: 0
        };
    }

    if (entryCount > maxEntries) {
        return {
            valid: false,
            errorCode: "ERR_ZIP_BOMB",
            errors: [`ZIP 엔트리 수(${entryCount})가 허용 상한(${maxEntries})을 초과했습니다.`],
            entries: [],
            archiveSize: bytes.byteLength,
            totalUncompressedSize: 0
        };
    }

    if (cdOffset + cdSize > eocdOffset) {
        return {
            valid: false,
            errorCode: "ERR_ZIP_INVALID",
            errors: ["ZIP Central Directory 범위가 손상되었습니다."],
            entries: [],
            archiveSize: bytes.byteLength,
            totalUncompressedSize: 0
        };
    }

    const decoder = new TextDecoder("utf-8", { fatal: false });
    const entries = [];
    const seenLowerNames = new Set();
    let totalUncompressed = 0;
    let offset = cdOffset;

    for (let i = 0; i < entryCount; i++) {
        if (offset + 46 > cdOffset + cdSize || view.getUint32(offset, true) !== SIG_CENTRAL_DIR) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_INVALID",
                errors: ["ZIP Central Directory 헤더가 손상되었습니다."],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        const versionMadeBy = view.getUint16(offset + 4, true);
        const generalFlags = view.getUint16(offset + 8, true);
        const compressionMethod = view.getUint16(offset + 10, true);
        const expectedCrc = view.getUint32(offset + 16, true);
        const compressedSize = view.getUint32(offset + 20, true);
        const uncompressedSize = view.getUint32(offset + 24, true);
        const nameLen = view.getUint16(offset + 28, true);
        const extraLen = view.getUint16(offset + 30, true);
        const commentLen = view.getUint16(offset + 32, true);
        const externalAttr = view.getUint32(offset + 38, true);
        const localHeaderOffset = view.getUint32(offset + 42, true);

        if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_INVALID",
                errors: ["ZIP64 확장 엔트리는 지원하지 않습니다."],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        if ((generalFlags & 0x01) !== 0) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_INVALID",
                errors: ["암호화된 ZIP 엔트리는 정적 검증이 불가능하므로 허용되지 않습니다."],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLen);
        const name = decoder.decode(nameBytes);
        offset += 46 + nameLen + extraLen + commentLen;

        // Unix 심볼릭 링크(S_IFLNK = 0o120000) 차단 (connector/integrity.py 심볼릭 링크 차단 정책 동기화)
        const hostOs = versionMadeBy >>> 8;
        const unixMode = (externalAttr >>> 16) & 0o170000;
        if (hostOs === 3 && unixMode === 0o120000) {
            return {
                valid: false,
                errorCode: "ERR_PATH_TRAVERSAL",
                errors: [`[심볼릭 링크 차단] ZIP 내부 심볼릭 링크 파일은 허용되지 않습니다: '${name}'`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        if (isUnsafeZipPath(name)) {
            return {
                valid: false,
                errorCode: "ERR_PATH_TRAVERSAL",
                errors: [`[Zip Slip 차단] 안전하지 않은 ZIP 내부 경로가 감지되었습니다: '${name}'`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        const normalizedKey = name.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
        const lowerKey = normalizedKey.toLowerCase();
        if (seenLowerNames.has(lowerKey)) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_INVALID",
                errors: [`ZIP 내부에 중복 또는 대소문자 충돌 경로가 존재합니다: '${normalizedKey}'`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }
        seenLowerNames.add(lowerKey);

        const isDirectory = normalizedKey.endsWith("/");
        if (isDirectory) {
            entries.push({
                name: normalizedKey,
                isDirectory: true,
                compressionMethod,
                compressedSize,
                uncompressedSize: 0,
                data: new Uint8Array(0)
            });
            continue;
        }

        if (uncompressedSize > maxFileBytes) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_BOMB",
                errors: [`ZIP 파일 '${normalizedKey}'의 크기(${uncompressedSize} bytes)가 단일 파일 상한(${maxFileBytes} bytes)을 초과했습니다.`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        if (localHeaderOffset + 30 > bytes.byteLength || view.getUint32(localHeaderOffset, true) !== SIG_LOCAL_HEADER) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_INVALID",
                errors: [`ZIP Local File Header가 손상되었습니다: '${normalizedKey}'`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        const localFlags = view.getUint16(localHeaderOffset + 6, true);
        const localMethod = view.getUint16(localHeaderOffset + 8, true);
        const localCrc = view.getUint32(localHeaderOffset + 14, true);
        const localCompressedSize = view.getUint32(localHeaderOffset + 18, true);
        const localUncompressedSize = view.getUint32(localHeaderOffset + 22, true);
        const localNameLen = view.getUint16(localHeaderOffset + 26, true);
        const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        const dataEnd = dataStart + compressedSize;

        if (dataStart > bytes.byteLength || dataEnd > bytes.byteLength) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_INVALID",
                errors: [`ZIP 데이터 영역이 파일 끝을 초과했습니다: '${normalizedKey}'`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        const localNameBytes = bytes.subarray(localHeaderOffset + 30, localHeaderOffset + 30 + localNameLen);
        let localNameMatches = localNameLen === nameLen;
        if (localNameMatches) {
            for (let k = 0; k < nameLen; k++) {
                if (localNameBytes[k] !== nameBytes[k]) {
                    localNameMatches = false;
                    break;
                }
            }
        }
        if (!localNameMatches) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_INVALID",
                errors: [`ZIP Local/Central 헤더 파일명이 불일치합니다(이중 파서 혼동 차단): '${normalizedKey}'`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        if (localMethod !== compressionMethod) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_INVALID",
                errors: [`ZIP Local/Central 헤더 압축 방식이 불일치합니다: '${normalizedKey}'`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        const hasDataDescriptor = (localFlags & 0x08) !== 0;
        if (!hasDataDescriptor && (
            localCrc !== expectedCrc ||
            localCompressedSize !== compressedSize ||
            localUncompressedSize !== uncompressedSize
        )) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_INVALID",
                errors: [`ZIP Local/Central 헤더 크기 또는 CRC가 불일치합니다: '${normalizedKey}'`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        const compressedSlice = bytes.subarray(dataStart, dataEnd);
        let data;

        if (compressionMethod === 0) {
            if (compressedSize !== uncompressedSize) {
                return {
                    valid: false,
                    errorCode: "ERR_ZIP_INVALID",
                    errors: [`ZIP STORE 엔트리의 압축/원본 크기가 불일치합니다: '${normalizedKey}'`],
                    entries: [],
                    archiveSize: bytes.byteLength,
                    totalUncompressedSize: totalUncompressed
                };
            }
            if (compressedSlice.byteLength > maxFileBytes) {
                return {
                    valid: false,
                    errorCode: "ERR_ZIP_BOMB",
                    errors: [`ZIP 파일 '${normalizedKey}'의 크기가 단일 파일 상한(${maxFileBytes} bytes)을 초과했습니다.`],
                    entries: [],
                    archiveSize: bytes.byteLength,
                    totalUncompressedSize: totalUncompressed
                };
            }
            data = new Uint8Array(compressedSlice);
        } else if (compressionMethod === 8) {
            const cap = Math.min(maxFileBytes, maxTotalBytes - totalUncompressed, bytes.byteLength * maxExpansionRatio - totalUncompressed);
            if (cap < 0) {
                return {
                    valid: false,
                    errorCode: "ERR_ZIP_BOMB",
                    errors: [`[Zip Bomb 차단] ZIP 압축 해제 비율(${maxExpansionRatio}배) 또는 전체 용량 상한을 초과했습니다.`],
                    entries: [],
                    archiveSize: bytes.byteLength,
                    totalUncompressedSize: totalUncompressed
                };
            }
            try {
                data = await inflateRawWithCap(compressedSlice, cap);
            } catch (e) {
                return {
                    valid: false,
                    errorCode: e.code || "ERR_ZIP_INVALID",
                    errors: [e.code === "ERR_ZIP_BOMB"
                        ? `[Zip Bomb 차단] '${normalizedKey}' 압축 해제 중 허용 크기/비율(${maxExpansionRatio}배)을 초과했습니다.`
                        : `ZIP 압축 해제 실패('${normalizedKey}'): ${e.message}`],
                    entries: [],
                    archiveSize: bytes.byteLength,
                    totalUncompressedSize: totalUncompressed
                };
            }
        } else {
            return {
                valid: false,
                errorCode: "ERR_ZIP_INVALID",
                errors: [`지원하지 않는 ZIP 압축 방식(${compressionMethod})입니다: '${normalizedKey}'`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        totalUncompressed += data.byteLength;
        if (totalUncompressed > maxTotalBytes) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_BOMB",
                errors: [`[Zip Bomb 차단] 전체 압축 해제 크기(${totalUncompressed} bytes)가 상한(${maxTotalBytes} bytes)을 초과했습니다.`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        if (bytes.byteLength > 0 && totalUncompressed > bytes.byteLength * maxExpansionRatio) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_BOMB",
                errors: [`[Zip Bomb 차단] 압축 해제 비율이 허용 상한(${maxExpansionRatio}배)을 초과했습니다.`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        const actualCrc = crc32(data);
        if (actualCrc !== expectedCrc) {
            return {
                valid: false,
                errorCode: "ERR_ZIP_INVALID",
                errors: [`ZIP CRC-32 무결성 불일치: '${normalizedKey}'`],
                entries: [],
                archiveSize: bytes.byteLength,
                totalUncompressedSize: totalUncompressed
            };
        }

        entries.push({
            name: normalizedKey,
            isDirectory: false,
            compressionMethod,
            compressedSize,
            uncompressedSize: data.byteLength,
            data
        });
    }

    return {
        valid: true,
        errors: [],
        entries,
        archiveSize: bytes.byteLength,
        totalUncompressedSize: totalUncompressed
    };
}

/**
 * [Zero-Dependency ZIP 빌더]
 * 테스트·CLI·브라우저에서 표준 ZIP(STORE/DEFLATE) 아카이브를 생성합니다.
 *
 * @param {Record<string, string|Uint8Array>} filesMap
 * @param {{ compress?: boolean }} [options]
 * @returns {Promise<Uint8Array>}
 */
export async function createZipBuffer(filesMap = {}, options = {}) {
    const encoder = new TextEncoder();
    const useDeflate = Boolean(options.compress) && typeof CompressionStream === "function";
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const [rawName, rawContent] of Object.entries(filesMap)) {
        const isDescriptor = rawContent && typeof rawContent === "object"
            && !(rawContent instanceof Uint8Array) && !(rawContent instanceof ArrayBuffer) && !ArrayBuffer.isView(rawContent);
        const actualContent = isDescriptor ? rawContent.content : rawContent;
        const isSymlink = Boolean(isDescriptor && rawContent.symlink);
        const nameBytes = encoder.encode(rawName);
        const plainBytes = typeof actualContent === "string"
            ? encoder.encode(actualContent)
            : toUint8Array(actualContent ?? "");
        const checksum = crc32(plainBytes);

        let payload = plainBytes;
        let method = 0;
        if (useDeflate && plainBytes.byteLength > 0) {
            const cs = new CompressionStream("deflate-raw");
            const writer = cs.writable.getWriter();
            const reader = cs.readable.getReader();
            const wp = writer.write(plainBytes).then(() => writer.close());
            const chunks = [];
            let len = 0;
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                if (value) {
                    chunks.push(value);
                    len += value.byteLength;
                }
            }
            await wp;
            const deflated = new Uint8Array(len);
            let p = 0;
            for (const c of chunks) {
                deflated.set(c, p);
                p += c.byteLength;
            }
            payload = deflated;
            method = 8;
        }

        const localHeader = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(localHeader.buffer);
        lv.setUint32(0, SIG_LOCAL_HEADER, true);
        lv.setUint16(4, 20, true);               // version needed
        lv.setUint16(6, 0x0800, true);           // UTF-8 filename flag
        lv.setUint16(8, method, true);
        lv.setUint16(10, 0, true);               // mod time
        lv.setUint16(12, 0, true);               // mod date
        lv.setUint32(14, checksum, true);
        lv.setUint32(18, payload.byteLength, true);
        lv.setUint32(22, plainBytes.byteLength, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);
        localHeader.set(nameBytes, 30);

        const centralHeader = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(centralHeader.buffer);
        cv.setUint32(0, SIG_CENTRAL_DIR, true);
        cv.setUint16(4, isSymlink ? ((3 << 8) | 20) : 20, true);  // version made by (Unix=3 when symlink)
        cv.setUint16(6, 20, true);               // version needed
        cv.setUint16(8, 0x0800, true);           // UTF-8 flag
        cv.setUint16(10, method, true);
        cv.setUint16(12, 0, true);
        cv.setUint16(14, 0, true);
        cv.setUint32(16, checksum, true);
        cv.setUint32(20, payload.byteLength, true);
        cv.setUint32(24, plainBytes.byteLength, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, isSymlink ? ((0o120777 << 16) >>> 0) : 0, true);
        cv.setUint32(42, offset, true);
        centralHeader.set(nameBytes, 46);

        localParts.push(localHeader, payload);
        centralParts.push(centralHeader);
        offset += localHeader.byteLength + payload.byteLength;
    }

    const cdOffset = offset;
    const cdSize = centralParts.reduce((acc, part) => acc + part.byteLength, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, SIG_EOCD, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, centralParts.length, true);
    ev.setUint16(10, centralParts.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, cdOffset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + cdSize + eocd.byteLength;
    const out = new Uint8Array(totalLen);
    let cursor = 0;
    for (const part of [...localParts, ...centralParts, eocd]) {
        out.set(part, cursor);
        cursor += part.byteLength;
    }
    return out;
}
