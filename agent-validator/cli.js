#!/usr/bin/env node

/**
 * [AgentMarketPlatform] 에이전트 검증 및 연동 브릿지 CLI 도구
 * 사용법:
 *   node agent-validator/cli.js <에이전트 폴더, manifest 경로, 또는 .zip 패키지> [옵션]
 *
 * 옵션:
 *   --package          표준 다운로드 패키지(agent.json v2.2.0) JSON 출력
 *   --backend-dto      2번 파트 Spring Boot(AgentCreateRequest) 호환 JSON 출력
 *   --write-integrity  4번 파트 커넥터(connector/integrity.py) 호환 integrity.json 생성
 *   --browser-package  Browser Package 1.0 ZIP 엄격 규격 강제 검증
 *   --diff             두 버전 경로(<구버전> <신버전>)의 권한 상승·위험도 변화 비교
 *   --revalidate       발급된 v2.2.0 패키지 JSON의 무결성 + 최신 보안 규칙 지속 재검증
 *   --trust-card       마켓 상세/PR 리뷰용 보안 성적표(Trust Card) 마크다운 또는 JSON 출력
 *   --a2a-card         Google A2A(Agent2Agent) 표준 agent-card.json 출력
 *   --format=summary|json  출력 형식 지정 (기본: summary)
 *   --min-severity=LOW|MEDIUM|CRITICAL  지정 위험도 이상일 때 실패(Exit 1) 처리
 *   --json             검증 리포트를 JSON으로 출력 (--format=json 동일)
 */

import fs from "fs";
import path from "path";
import { AgentValidator } from "./validator.js";

const args = process.argv.slice(2);
const flags = new Set(args.filter(a => a.startsWith("-")));
const positionals = args.filter(a => !a.startsWith("-"));
const targetPath = positionals[0];

function printUsage() {
    console.log("\n사용법: node agent-validator/cli.js <에이전트_경로|.zip> [옵션]");
    console.log("        node agent-validator/cli.js --diff <구버전_경로> <신버전_경로> [--format=summary|json|--json]");
    console.log("        node agent-validator/cli.js --revalidate <패키지_json_경로> [--format=summary|json|--json]");
    console.log("\n옵션 (총 11종):");
    console.log("  --package                           표준 다운로드 패키지(agent.json v2.2.0) JSON 출력");
    console.log("  --backend-dto                       2번 파트 Spring Boot(AgentCreateRequest) 호환 JSON 출력");
    console.log("  --write-integrity                   4번 파트 커넥터(connector/integrity.py) 호환 integrity.json 생성");
    console.log("  --browser-package                   Browser Package 1.0 ZIP 엄격 규격 강제 검증");
    console.log("  --diff                              두 버전 경로(<구버전> <신버전>) 권한 상승·위험도 변화 비교");
    console.log("  --revalidate                        발급된 v2.2.0 패키지 JSON의 무결성 + 최신 보안 규칙 지속 재검증");
    console.log("  --trust-card                        마켓 상세/PR 리뷰용 보안 성적표(Trust Card) 출력");
    console.log("  --a2a-card                          Google A2A(Agent2Agent) 표준 agent-card.json 출력");
    console.log("  --format=summary|json               출력 형식 지정 (기본: summary)");
    console.log("  --min-severity=LOW|MEDIUM|CRITICAL  지정 위험도 이상일 때 실패(Exit 1) 처리");
    console.log("  --json                              검증 리포트를 JSON으로 출력 (--format=json 동일)");
    console.log("  --help, -h                          도움말 출력 (Exit 0)");
    console.log("\n예시:   node agent-validator/cli.js agents/paper_summarizer --package\n");
}

if (flags.has("--help") || flags.has("-h")) {
    printUsage();
    process.exit(0);
}

const getFlagValue = (prefix) => {
    const found = args.find(a => a.startsWith(`${prefix}=`));
    return found ? found.slice(prefix.length + 1).trim() : null;
};
const outputFormat = (getFlagValue("--format") || (flags.has("--json") ? "json" : "summary")).toLowerCase();
const isJsonOutput = outputFormat === "json";
const minSeverity = (getFlagValue("--min-severity") || "").toUpperCase();
const SEVERITY_RANK = { LOW: 1, MEDIUM: 2, CRITICAL: 3 };
const exceedsMinSeverity = (riskLevel) => {
    if (!minSeverity || !SEVERITY_RANK[minSeverity]) return false;
    return (SEVERITY_RANK[String(riskLevel || "LOW").toUpperCase()] || 0) >= SEVERITY_RANK[minSeverity];
};

function loadAgentTarget(inputPath) {
    const resolved = path.resolve(inputPath);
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
        rawManifestText = fs.readFileSync(manifestPath, "utf-8").replace(/^\uFEFF/, "");
        const parsed = AgentValidator.parseJsonStrict(rawManifestText);
        if (!parsed.ok) {
            throw new Error(parsed.error);
        }
        manifest = parsed.value;
    } catch (e) {
        console.error(`\n❌ 오류: ${path.basename(manifestPath)} 파싱 실패: ${e.message}\n`);
        process.exit(1);
    }

    let code = "";
    const entrypoint = manifest.entrypoint || "agent.py";
    if (typeof entrypoint !== "string" || path.isAbsolute(entrypoint) || entrypoint.split(/[\\/]/).includes("..")) {
        console.error(`\n❌ 오류: 안전하지 않은 entrypoint 경로입니다: ${entrypoint}\n`);
        process.exit(1);
    }
    const realAgentDir = fs.realpathSync(agentDir);
    const codePath = path.resolve(realAgentDir, entrypoint);
    const relCodePath = path.relative(realAgentDir, codePath);
    if (relCodePath.startsWith("..") || path.isAbsolute(relCodePath)) {
        console.error(`\n❌ 오류: entrypoint가 에이전트 디렉터리 경계를 벗어났습니다: ${entrypoint}\n`);
        process.exit(1);
    }

    if (fs.existsSync(codePath)) {
        const realCodePath = fs.realpathSync(codePath);
        const realRel = path.relative(realAgentDir, realCodePath);
        if (realRel.startsWith("..") || path.isAbsolute(realRel)) {
            console.error(`\n❌ 오류: entrypoint 심볼릭 링크가 에이전트 디렉터리 경계를 벗어났습니다: ${entrypoint}\n`);
            process.exit(1);
        }
        code = fs.readFileSync(realCodePath, "utf-8");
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

    return { agentDir, manifestPath, rawManifestText, manifest, codePath, code };
}

if (!targetPath) {
    printUsage();
    process.exit(1);
}

if (flags.has("--diff")) {
    if (positionals.length < 2) {
        console.error("\n❌ 오류: --diff 옵션은 <구버전_경로> <신버전_경로> 두 개의 경로가 필요합니다.\n");
        process.exit(1);
    }
    const prev = loadAgentTarget(positionals[0]);
    const next = loadAgentTarget(positionals[1]);
    const diff = AgentValidator.compareVersionSecurity(prev.manifest, next.manifest, prev.code, next.code);
    if (isJsonOutput) {
        console.log(JSON.stringify(diff, null, 2));
    } else {
        console.log("\n========================================================");
        console.log(`📈 [버전 권한 상승 Diff] ${diff.prevVersion} -> ${diff.nextVersion}`);
        console.log(`- 위험도 변화: ${diff.prevRisk} -> ${diff.nextRisk}`);
        console.log(`- 판정: ${diff.summary}`);
        console.log(`- 재심사 필요 여부: ${diff.requiresReReview ? "예 (HIGH)" : "아니오"}`);
        console.log("========================================================\n");
    }
    process.exit(diff.requiresReReview ? 2 : 0);
}

if (flags.has("--revalidate")) {
    const pkgPath = path.resolve(targetPath);
    if (!fs.existsSync(pkgPath)) {
        console.error(`\n❌ 오류: 패키지 파일을 찾을 수 없습니다: ${pkgPath}\n`);
        process.exit(1);
    }
    let pkg = null;
    try {
        const rawPkg = fs.readFileSync(pkgPath, "utf-8").replace(/^\uFEFF/, "");
        const parsedPkg = AgentValidator.parseJsonStrict(rawPkg);
        if (!parsedPkg.ok) {
            throw new Error(parsedPkg.error);
        }
        pkg = parsedPkg.value;
    } catch (e) {
        console.error(`\n❌ 오류: 패키지 JSON 파싱 실패: ${e.message}\n`);
        process.exit(1);
    }
    const reval = AgentValidator.revalidatePackage(pkg);
    if (isJsonOutput) {
        console.log(JSON.stringify(reval, null, 2));
    } else {
        console.log("\n========================================================");
        console.log(`🔄 [패키지 지속 재검증] ${pkg?.agent?.id || "알 수 없음"}`);
        console.log(`- 결과: ${reval.valid ? "✅ 통과" : "❌ 차단"} (${reval.stage})`);
        console.log(`- 사유: ${reval.reason}`);
        console.log("========================================================\n");
    }
    process.exit(reval.valid ? 0 : 1);
}

const resolvedTarget = path.resolve(targetPath);
const isZipTarget = fs.existsSync(resolvedTarget)
    && fs.statSync(resolvedTarget).isFile()
    && resolvedTarget.toLowerCase().endsWith(".zip");

if (isZipTarget) {
    const zipBytes = fs.readFileSync(resolvedTarget);
    const zipResult = await AgentValidator.inspectZipPackage(zipBytes, {
        browserSupport: flags.has("--browser-package")
    });

    if (!zipResult.success) {
        if (isJsonOutput) {
            console.log(JSON.stringify({ status: "FAIL", ...zipResult }, null, 2));
        } else {
            console.error("\n========================================================");
            console.error(`📦 [ZIP 패키지 검증] 대상: ${resolvedTarget}`);
            console.error("========================================================\n");
            console.error(`❌ [검증 실패 - 반려] 단계: ${zipResult.stage} (${zipResult.errorCode || "ERR_UNKNOWN"})`);
            console.error(`- 사유: ${zipResult.summary}`);
            console.error("\n========================================================\n");
        }
        process.exit(1);
    }

    if (zipResult.packageType === "STANDARD_AGENT") {
        const zipRisk = zipResult.structure?.normalizedManifest?.riskLevel;
        if (exceedsMinSeverity(zipRisk)) {
            const sevMsg = `위험도 임계치 초과: 탐지 위험도(${zipRisk}) >= --min-severity=${minSeverity}`;
            if (isJsonOutput) {
                const { code: _omittedCode, ...report } = zipResult;
                console.log(JSON.stringify({ status: "FAIL", ...report, success: false, severityBlocked: true, summary: sevMsg }, null, 2));
            } else {
                console.error(`❌ [위험도 정책 차단] ${sevMsg}`);
            }
            process.exit(1);
        }
        if (flags.has("--package")) {
            console.log(JSON.stringify(AgentValidator.buildDownloadPackage(zipResult.manifest, zipResult.code), null, 2));
            process.exit(0);
        }
        if (flags.has("--trust-card")) {
            const card = AgentValidator.buildTrustCard(zipResult.manifest, zipResult.code);
            console.log(isJsonOutput ? JSON.stringify(card, null, 2) : card.markdownSummary);
            process.exit(0);
        }
        if (flags.has("--a2a-card")) {
            console.log(JSON.stringify(AgentValidator.toA2AAgentCard(zipResult.manifest, zipResult.code), null, 2));
            process.exit(0);
        }
        if (flags.has("--backend-dto")) {
            console.log(JSON.stringify(AgentValidator.toBackendPayload(zipResult.manifest, zipResult.code), null, 2));
            process.exit(0);
        }
    }

    if (isJsonOutput) {
        const { code: _omittedCode, ...report } = zipResult;
        console.log(JSON.stringify({ status: "PASS", ...report }, null, 2));
        process.exit(0);
    }

    console.log("\n========================================================");
    console.log(`📦 [ZIP 패키지 검증 성공] 대상: ${resolvedTarget}`);
    console.log("========================================================\n");
    console.log(`- 패키지 유형: ${zipResult.packageType}`);
    console.log(`- 포함 파일 수: ${zipResult.files.length}개 (${zipResult.archiveStats.archiveSize}B -> ${zipResult.archiveStats.totalUncompressedSize}B)`);
    if (zipResult.packageType === "BROWSER_PACKAGE_1_0") {
        console.log(`- Agent ID: ${zipResult.manifest.agentId} (v${zipResult.manifest.version})`);
        console.log(`- 워크플로우 단계: ${zipResult.browserPackage.stepCount}단계 (sequential-json)`);
    } else {
        console.log(`- Agent ID: ${zipResult.structure.normalizedManifest.id} (${zipResult.structure.type})`);
        console.log(`- 위험도 등급: ${zipResult.structure.normalizedManifest.riskLevel}`);
        console.log(`- 스캔된 소스 파일: ${(zipResult.scannedSourceFiles || []).join(", ") || "없음"}`);
        if (zipResult.integrityCheck?.present) {
            console.log("- integrity.json 무결성: ✅ 일치");
        }
    }
    console.log("\n========================================================\n");
    process.exit(0);
}

const { agentDir, manifestPath, rawManifestText, manifest, codePath, code } = loadAgentTarget(targetPath);

const result = AgentValidator.inspect(manifest, code);

if (!result.success) {
    if (isJsonOutput) {
        console.log(JSON.stringify({ status: "FAIL", ...result }, null, 2));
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

const detectedRisk = result.structure.normalizedManifest.riskLevel;
if (exceedsMinSeverity(detectedRisk)) {
    const sevMsg = `위험도 임계치 초과: 탐지 위험도(${detectedRisk}) >= --min-severity=${minSeverity}`;
    if (isJsonOutput) {
        console.log(JSON.stringify({ status: "FAIL", ...result, success: false, severityBlocked: true, summary: sevMsg }, null, 2));
    } else {
        console.error(`❌ [위험도 정책 차단] ${sevMsg}`);
    }
    process.exit(1);
}

if (flags.has("--package")) {
    const pkg = AgentValidator.buildDownloadPackage(manifest, code);
    console.log(JSON.stringify(pkg, null, 2));
    process.exit(0);
}

if (flags.has("--trust-card")) {
    const card = AgentValidator.buildTrustCard(manifest, code);
    console.log(flags.has("--json") ? JSON.stringify(card, null, 2) : card.markdownSummary);
    process.exit(0);
}

if (flags.has("--a2a-card")) {
    const a2aCard = AgentValidator.toA2AAgentCard(manifest, code);
    console.log(JSON.stringify(a2aCard, null, 2));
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

if (isJsonOutput) {
    console.log(JSON.stringify({ status: "PASS", ...result }, null, 2));
    process.exit(0);
}

console.log("\n========================================================");
console.log(`🔍 [에이전트 검증 시작] ID: ${manifest.id || "알 수 없음"}`);
console.log(`📁 검사 대상: ${agentDir}`);
console.log("========================================================\n");
console.log("✅ [검증 성공 - status: PASS] 마켓플레이스 등록 및 배포 가능");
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
