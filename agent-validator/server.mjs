#!/usr/bin/env node
/**
 * [AgentMarketPlatform] 3번 파트 경량 로컬 HTTP 검증 사이드카 (Zero-Dependency)
 * - 2번 Spring Boot 백엔드가 매 요청 ProcessBuilder로 Node 프로세스를 띄우는 병목을 제거하고
 *   로컬 루프백(127.0.0.1) HTTP로 ~1ms 정적·ZIP 검증을 호출할 수 있도록 제공
 *
 * 실행: node agent-validator/server.mjs [--port=8787]
 * 엔드포인트:
 *   GET  /health        상태 확인
 *   POST /validate      JSON({ manifest, code, options }) 3단계 정적 검증
 *   POST /validate-zip  application/zip 바이너리 ZIP 패키지 검증 (?browserSupport=true 지원)
 */

import http from "node:http";
import { fileURLToPath } from "node:url";
import { AgentValidator } from "./validator.js";

const MAX_JSON_BODY = 1024 * 1024;       // 1 MB
const MAX_ZIP_BODY = 10 * 1024 * 1024;   // 10 MB

function readBody(req, maxBytes) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        req.on("data", (chunk) => {
            total += chunk.length;
            if (total > maxBytes) {
                reject(Object.assign(new Error("요청 본문이 허용 크기를 초과했습니다."), { statusCode: 413 }));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => resolve(Buffer.concat(chunks)));
        req.on("error", reject);
    });
}

function sendJson(res, statusCode, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
        "Cache-Control": "no-store"
    });
    res.end(body);
}

export function createValidatorServer() {
    return http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url || "/", "http://127.0.0.1");

            if (req.method === "GET" && url.pathname === "/health") {
                return sendJson(res, 200, {
                    ok: true,
                    service: "agent-validator-sidecar",
                    schemaVersion: "2.2.0",
                    zeroDependency: true
                });
            }

            if (req.method === "POST" && url.pathname === "/validate") {
                const raw = await readBody(req, MAX_JSON_BODY);
                const parsed = AgentValidator.parseJsonStrict(raw.toString("utf-8"));
                if (!parsed.ok || !parsed.value || typeof parsed.value !== "object") {
                    return sendJson(res, 400, {
                        status: "FAIL",
                        success: false,
                        stage: "STRUCTURE",
                        errorCode: "ERR_SCHEMA_INVALID",
                        summary: `JSON 파싱 오류: ${parsed.error || "올바른 JSON 객체가 아닙니다."}`
                    });
                }
                const { manifest, code = "", options = {} } = parsed.value;
                const result = AgentValidator.inspect(manifest, code, options);
                return sendJson(res, result.success ? 200 : 400, {
                    status: result.success ? "PASS" : "FAIL",
                    ...result
                });
            }

            if (req.method === "POST" && url.pathname === "/validate-zip") {
                const zipBuf = await readBody(req, MAX_ZIP_BODY);
                const browserSupport = url.searchParams.get("browserSupport") === "true";
                const result = await AgentValidator.inspectZipPackage(zipBuf, { browserSupport });
                const { code: _omitted, ...safeReport } = result;
                return sendJson(res, result.success ? 200 : 400, {
                    status: result.success ? "PASS" : "FAIL",
                    ...safeReport
                });
            }

            return sendJson(res, 404, { error: "지원하지 않는 경로입니다." });
        } catch (err) {
            const code = err.statusCode || 500;
            return sendJson(res, code, {
                status: "FAIL",
                success: false,
                errorCode: code === 413 ? "ERR_INPUT_LIMIT_EXCEEDED" : "ERR_INTERNAL",
                summary: code === 413 ? err.message : "검증 서버 내부 오류가 발생했습니다."
            });
        }
    });
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
    const portArg = process.argv.find(a => a.startsWith("--port="));
    const port = portArg ? Number(portArg.slice("--port=".length)) : Number(process.env.VALIDATOR_PORT || 8787);
    const server = createValidatorServer();
    server.listen(port, "127.0.0.1", () => {
        console.log(`🛡️ agent-validator 로컬 검증 사이드카 실행 중: http://127.0.0.1:${port}`);
    });
}
