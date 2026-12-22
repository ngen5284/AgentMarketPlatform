/**
 * [AgentMarketPlatform] 3번 파트 크로스 파트 통합 일관성 검증기
 * 1. agents/ 폴더 내 모든 에이전트 자동 검증 + 패키징 + 무결성 검증 + 2번 백엔드 DTO 적합성 검사
 * 2. 4번 파트 Python 보안 스캐너(connector/security.py)와 JS 검증기(validator.js)의 차단 모듈 100% 일치 확인
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
    AgentValidator,
    BACKEND_SCHEMA_LIMITS,
    BROWSER_PACKAGE_LIMITS,
    BLOCKED_CALLS,
    BLOCKED_MACRO_MODULES,
    BLOCKED_SECURITY_MODULES,
    RESERVED_AGENT_IDS,
    createZipBuffer
} from "./validator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const agentsDir = path.join(repoRoot, "agents");
const securityPyPath = path.join(repoRoot, "connector", "security.py");

let passed = 0;
let failed = 0;

function check(cond, msg) {
    if (cond) {
        console.log(`  ✅ ${msg}`);
        passed++;
    } else {
        console.error(`  ❌ ${msg}`);
        failed++;
    }
}

console.log("\n🔎 [1/3] agents/ 전체 에이전트 표준·무결성·백엔드 DTO 호환성 검사\n");

const agentDirs = fs.readdirSync(agentsDir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name)
    .sort();

for (const dirName of agentDirs) {
    const dirPath = path.join(agentsDir, dirName);
    const manifestPath = fs.existsSync(path.join(dirPath, "manifest.json"))
        ? path.join(dirPath, "manifest.json")
        : path.join(dirPath, "agent.json");

    if (!fs.existsSync(manifestPath)) {
        check(false, `${dirName}: manifest.json 또는 agent.json 없음`);
        continue;
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
    const codePath = path.join(dirPath, manifest.entrypoint || "agent.py");
    const code = fs.existsSync(codePath) ? fs.readFileSync(codePath, "utf-8") : "";

    const inspectRes = AgentValidator.inspect(manifest, code);
    check(inspectRes.success, `[${dirName}] 3단계 검증 통과 (${inspectRes.structure?.type}, ${inspectRes.structure?.normalizedManifest?.riskLevel})`);

    if (inspectRes.success) {
        const pkg = AgentValidator.buildDownloadPackage(manifest, code);
        const integrityRes = AgentValidator.verifyPackageIntegrity(pkg);
        check(integrityRes.valid, `[${dirName}] 다운로드 패키지(v${pkg.schemaVersion}) SHA-256 무결성 검증 통과`);

        const dto = AgentValidator.toBackendPayload(manifest, code);
        const dtoValid =
            /^[a-z0-9_]+$/.test(dto.id) &&
            /^\d+\.\d+\.\d+$/.test(dto.version) &&
            Boolean(dto.agentName && dto.description && dto.prompt) &&
            dto.inputSchema !== null &&
            dto.outputSchema !== null &&
            typeof dto.browserSupport === "boolean" &&
            typeof dto.mcpSupport === "boolean" &&
            dto.author === undefined;
        check(dtoValid, `[${dirName}] 2번 파트 백엔드 DTO(docs/BACKEND.md 11필드) 규격 호환 확인`);

        if (path.basename(manifestPath) === "agent.json") {
            const requiredForConnector = [
                "id", "agentName", "version", "description", "prompt",
                "inputSchema", "outputSchema", "requiredTools", "browserSupport", "mcpSupport"
            ];
            const missing = requiredForConnector.filter(k => manifest[k] === undefined);
            check(
                missing.length === 0 && /^[a-z0-9_]{1,64}$/.test(manifest.id) && manifest.id === dirName,
                missing.length === 0
                    ? `[${dirName}] 4번 커넥터 agent.json 10개 필수 필드 호환 확인`
                    : `[${dirName}] 4번 커넥터 agent.json 누락 필드: ${missing.join(", ")}`
            );
        } else {
            const integrityPath = path.join(dirPath, "integrity.json");
            const hasEntry = typeof manifest.entrypoint === "string" && manifest.entrypoint.trim().length > 0;
            let integrityOk = true;
            if (fs.existsSync(integrityPath)) {
                const ig = JSON.parse(fs.readFileSync(integrityPath, "utf-8"));
                integrityOk = ig.algorithm === "sha256" && ig.files && typeof ig.files === "object";
            }
            check(hasEntry && integrityOk, `[${dirName}] 레거시 manifest/integrity 규격(entrypoint + algorithm) 호환 확인`);
        }
    }
}

console.log("\n🔎 [2/3] 3번(validator.js) ↔ 4번(connector/security.py) 보안 차단 모듈 동기화 검사\n");

if (!fs.existsSync(securityPyPath)) {
    check(false, "connector/security.py 파일을 찾을 수 없습니다.");
} else {
    const pySource = fs.readFileSync(securityPyPath, "utf-8");
    const expectedModules = [...BLOCKED_MACRO_MODULES, ...BLOCKED_SECURITY_MODULES];
    const missingInPy = expectedModules.filter(mod => !pySource.includes(`"${mod}"`));
    check(
        missingInPy.length === 0,
        missingInPy.length === 0
            ? `Python BLOCKED_MODULES와 JS 차단 모듈 ${expectedModules.length}종 100% 일치`
            : `Python security.py 누락 모듈 발견: ${missingInPy.join(", ")}`
    );

    const callsBlockMatch = pySource.match(/BLOCKED_CALLS\s*=\s*\{([\s\S]*?)\}/);
    const pyCalls = callsBlockMatch
        ? Array.from(callsBlockMatch[1].matchAll(/"([^"]+)"/g)).map(m => m[1])
        : [];
    const missingInJsCalls = pyCalls.filter(c => !BLOCKED_CALLS.includes(c));
    check(
        pyCalls.length > 0 && missingInJsCalls.length === 0,
        missingInJsCalls.length === 0
            ? `Python BLOCKED_CALLS ${pyCalls.length}종이 JS BLOCKED_CALLS에 100% 포함됨`
            : `JS validator.js에 누락된 Python BLOCKED_CALLS 발견: ${missingInJsCalls.join(", ")}`
    );

    const agentManagerPyPath = path.join(repoRoot, "connector", "agent_manager.py");
    if (fs.existsSync(agentManagerPyPath)) {
        const amPy = fs.readFileSync(agentManagerPyPath, "utf-8");
        const missingReserved = RESERVED_AGENT_IDS.filter(rid => !amPy.includes(`"${rid}"`));
        check(
            missingReserved.length === 0,
            missingReserved.length === 0
                ? `커넥터 예약 ID(${RESERVED_AGENT_IDS.join(", ")}) 차단 규칙 일치`
                : `커넥터 예약 ID 불일치: ${missingReserved.join(", ")}`
        );
    }
}

console.log("\n🔎 [3/3] 3번(validator.js) ↔ 2번(Spring Boot 백엔드) 스키마 · Browser Package 1.0 규격 동기화 및 ZIP 검사\n");

const backendSchemaPath = path.join(repoRoot, "src", "main", "java", "com", "agentmarket", "backend", "service", "AgentSchemaValidationService.java");
const backendBrowserPkgPath = path.join(repoRoot, "src", "main", "java", "com", "agentmarket", "backend", "service", "BrowserPackageValidationService.java");

if (fs.existsSync(backendSchemaPath)) {
    const schemaJava = fs.readFileSync(backendSchemaPath, "utf-8");
    const depthOk = schemaJava.includes(`MAX_DEPTH = ${BACKEND_SCHEMA_LIMITS.MAX_DEPTH};`);
    const nodesOk = schemaJava.includes(`MAX_NODES = ${BACKEND_SCHEMA_LIMITS.MAX_NODES};`);
    const bytesOk = schemaJava.includes("MAX_BYTES = 64 * 1024;") && BACKEND_SCHEMA_LIMITS.MAX_BYTES === 64 * 1024;
    const typesOk = BACKEND_SCHEMA_LIMITS.ALLOWED_TYPES.every(t => schemaJava.includes(`"${t}"`));
    const keywordsOk = BACKEND_SCHEMA_LIMITS.ALLOWED_KEYWORDS.every(k => schemaJava.includes(`"${k}"`));
    check(
        depthOk && nodesOk && bytesOk && typesOk && keywordsOk,
        `백엔드 AgentSchemaValidationService 상수(DEPTH=${BACKEND_SCHEMA_LIMITS.MAX_DEPTH}, NODES=${BACKEND_SCHEMA_LIMITS.MAX_NODES}, BYTES=64KB, 타입 6종·키워드 4종) 100% 일치`
    );
} else {
    check(false, "AgentSchemaValidationService.java 파일을 찾을 수 없습니다.");
}

if (fs.existsSync(backendBrowserPkgPath)) {
    const bpJava = fs.readFileSync(backendBrowserPkgPath, "utf-8");
    const limitsOk = bpJava.includes("MAX_JSON_BYTES = 128 * 1024;")
        && bpJava.includes(`MAX_ENTRIES = ${BROWSER_PACKAGE_LIMITS.MAX_ENTRIES};`)
        && bpJava.includes(`MAX_EXPANSION_RATIO = ${BROWSER_PACKAGE_LIMITS.MAX_EXPANSION_RATIO};`);
    const fieldsOk = BROWSER_PACKAGE_LIMITS.MANIFEST_FIELDS.every(f => bpJava.includes(`"${f}"`))
        && BROWSER_PACKAGE_LIMITS.LLM_FIELDS.every(f => bpJava.includes(`"${f}"`))
        && BROWSER_PACKAGE_LIMITS.TOOL_FIELDS.every(f => bpJava.includes(`"${f}"`));
    check(
        limitsOk && fieldsOk,
        `백엔드 BrowserPackageValidationService 규격(128KB, 2파일, 비율 ${BROWSER_PACKAGE_LIMITS.MAX_EXPANSION_RATIO}배, Manifest 10필드·LLM/Tool 4필드) 100% 일치`
    );
} else {
    check(false, "BrowserPackageValidationService.java 파일을 찾을 수 없습니다.");
}

// agents/paper_summarizer 실제 파일들을 DEFLATE .zip으로 패킹해 inspectZipPackage 라운드트립 검증
const sampleDir = path.join(agentsDir, "paper_summarizer");
if (fs.existsSync(sampleDir)) {
    const zipFiles = {};
    for (const fname of fs.readdirSync(sampleDir)) {
        const fpath = path.join(sampleDir, fname);
        if (fs.statSync(fpath).isFile()) {
            zipFiles[fname] = fs.readFileSync(fpath, "utf-8");
        }
    }
    const zipBuf = await createZipBuffer(zipFiles, { compress: true });
    const zipRes = await AgentValidator.inspectZipPackage(zipBuf);
    check(
        zipRes.success && zipRes.packageType === "STANDARD_AGENT",
        `실제 에이전트(agents/paper_summarizer) DEFLATE .zip 패키징 및 inspectZipPackage() 통과 (${zipBuf.byteLength}B)`
    );
}

console.log(`\n📊 [크로스 파트 통합 검증 결과] ${passed} / ${passed + failed} 통과\n`);
process.exit(failed === 0 ? 0 : 1);
