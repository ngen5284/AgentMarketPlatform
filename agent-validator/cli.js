#!/usr/bin/env node

/**
 * [AgentMarketPlatform] 에이전트 검증 및 연동 브릿지 CLI 도구
 * 사용법:
 *   node agent-validator/cli.js <에이전트 폴더 또는 manifest 경로> [옵션]
 *
 * 옵션:
 *   --package          표준 다운로드 패키지(agent.json v2.2.0) JSON 출력
 *   --backend-dto      2번 파트 Spring Boot(AgentCreateRequest) 호환 JSON 출력
 *   --write-integrity  4번 파트 커넥터(connector/integrity.py) 호환 integrity.json 생성
 *   --json             검증 리포트를 JSON으로 출력
 */

import fs from "fs";
import path from "path";
import { AgentValidator } from "./validator.js";

const args = process.argv.slice(2);
const flags = new Set(args.filter(a => a.startsWith("--")));
const targetPath = args.find(a => !a.startsWith("--"));

if (!targetPath) {
    console.log("\n사용법: node agent-validator/cli.js <에이전트_경로> [--package|--backend-dto|--write-integrity|--json]");
    console.log("예시:   node agent-validator/cli.js agents/paper_summarizer --package\n");
    process.exit(1);
}

const resolved = path.resolve(targetPath);

let manifestPath = resolved;
let agentDir = resolved;

if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
    const manifestCandidate = path.join(resolved, "manifest.json");
    const agentJsonCandidate = path.join(resolved, "agent.json");
    manifestPath = fs.existsSync(manifestCandidate) ? manifestCandidate : agentJsonCandidate;
    agentDir = resolved;
} else {
    agentDir = path.dirname(resolved);
}

if (!fs.existsSync(manifestPath)) {
    console.error(`\n❌ 오류: manifest.json 또는 agent.json을 찾을 수 없습니다: ${agentDir}\n`);
    process.exit(1);
}

let rawManifestText = "";
let manifest = {};
try {
    rawManifestText = fs.readFileSync(manifestPath, "utf-8");
    manifest = JSON.parse(rawManifestText);
} catch (e) {
    console.error(`\n❌ 오류: ${path.basename(manifestPath)} 파싱 실패: ${e.message}\n`);
    process.exit(1);
}

let code = "";
const entrypoint = manifest.entrypoint || "agent.py";
const codePath = path.join(agentDir, entrypoint);

if (fs.existsSync(codePath)) {
    code = fs.readFileSync(codePath, "utf-8");
}

const reqPath = path.join(agentDir, "requirements.txt");
if (!manifest.dependencies && !manifest.requirements && fs.existsSync(reqPath)) {
    const reqLines = fs.readFileSync(reqPath, "utf-8")
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line && !line.startsWith("#"));
    if (reqLines.length > 0) {
        manifest = { ...manifest, requirements: reqLines };
    }
}

const result = AgentValidator.inspect(manifest, code);

if (!result.success) {
    if (flags.has("--json")) {
        console.log(JSON.stringify(result, null, 2));
    } else {
        console.error("\n========================================================");
        console.error(`🔍 [에이전트 검증 시작] ID: ${manifest.id || "알 수 없음"}`);
        console.error(`📁 검사 대상: ${agentDir}`);
        console.error("========================================================\n");
        console.error(`❌ [검증 실패 - 반려] 단계: ${result.stage}`);
        console.error(`- 사유: ${result.summary}`);
        console.error("\n========================================================\n");
    }
    process.exit(1);
}

if (flags.has("--package")) {
    const pkg = AgentValidator.buildDownloadPackage(manifest, code);
    console.log(JSON.stringify(pkg, null, 2));
    process.exit(0);
}

if (flags.has("--backend-dto")) {
    const dto = AgentValidator.toBackendPayload(manifest, code);
    console.log(JSON.stringify(dto, null, 2));
    process.exit(0);
}

if (flags.has("--write-integrity")) {
    const filesMap = {};
    filesMap[path.basename(manifestPath)] = rawManifestText;
    if (fs.existsSync(codePath)) {
        filesMap[path.basename(codePath)] = code;
    }
    const integrity = AgentValidator.toIntegrityManifest(filesMap);
    const outPath = path.join(agentDir, "integrity.json");
    fs.writeFileSync(outPath, JSON.stringify(integrity, null, 2) + "\n", "utf-8");
    console.log(`✅ integrity.json 생성 완료: ${outPath}`);
    process.exit(0);
}

if (flags.has("--json")) {
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
}

console.log("\n========================================================");
console.log(`🔍 [에이전트 검증 시작] ID: ${manifest.id || "알 수 없음"}`);
console.log(`📁 검사 대상: ${agentDir}`);
console.log("========================================================\n");
console.log("✅ [검증 성공] 마켓플레이스 등록 및 배포 가능");
console.log(`- 유형: ${result.structure.type}`);
console.log(`- 위험도 등급: ${result.structure.normalizedManifest.riskLevel}`);
console.log(`- 사람 승인 필수 여부: ${result.structure.normalizedManifest.requiresConfirmation ? "예(필수)" : "아니오"}`);
console.log(`- 격리 샌드박스 필수: ${result.structure.normalizedManifest.guardrails.sandboxRequired ? "예" : "아니오"}`);
if (result.structure.normalizedManifest.requiredTools.length > 0) {
    console.log(`- 요구 도구 목록: ${result.structure.normalizedManifest.requiredTools.join(", ")}`);
}
const allWarnings = [
    ...(result.structure.warnings || []),
    ...(result.security?.warnings || [])
];
if (allWarnings.length > 0) {
    console.log("- 권고/경고 사항:");
    for (const w of allWarnings) {
        console.log(`  · ${w}`);
    }
}
console.log("\n========================================================\n");
process.exit(0);
