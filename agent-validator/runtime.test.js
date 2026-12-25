/**
 * [AgentMarketPlatform] 3번 파트 정책 집행 로컬 런타임(runtime.js) 단위 테스트
 */

import { AgentValidator } from "./validator.js";
import { LocalSecretVault, PolicyEnforcedRunner } from "./runtime.js";

let passed = 0;
let total = 0;
function assert(cond, msg) {
    total++;
    if (cond) {
        passed++;
        console.log(`  ✅ PASS: ${msg}`);
    } else {
        console.error(`  ❌ FAIL: ${msg}`);
    }
}

console.log("\n🧪 [PolicyEnforcedRunner & LocalSecretVault 단위 테스트 시작]\n");

const pipelinePkg = AgentValidator.buildDownloadPackage({
    id: "report_pipeline_agent",
    name: "레포트 3단계 파이프라인",
    version: "1.0.0",
    description: "자료 조사, 요약, 최종 마크다운 초안 작성 순차 파이프라인입니다.",
    type: "AGENTIC",
    prompt: "사용자 승인 후 최종 보고서를 작성하세요.",
    requiredTools: ["text_analyzer", "paper_summarizer"],
    requiredSecrets: ["NOTION_TOKEN"],
    artifactType: "markdown",
    pipelineSteps: [
        { type: "tool", agentId: "text_analyzer" },
        { type: "approval", agentId: "paper_summarizer", requireApproval: true },
        { type: "llm" }
    ],
    executionLimits: { timeoutMs: 2000, circuitBreaker: { maxConsecutiveErrors: 2 } }
});

// 1. 시크릿 볼트 주입 + 출력·감사로그 마스킹
{
    const vault = new LocalSecretVault({ NOTION_TOKEN: "secret_notion_xyz987654" });
    const runner = new PolicyEnforcedRunner({
        vault,
        toolExecutors: {
            text_analyzer: async (inp) => `분석됨(${inp})`,
            paper_summarizer: async (inp, ctx) => `요약됨(${inp}) with ${ctx.secrets.NOTION_TOKEN}`,
            report_pipeline_agent: async (inp) => `# 보고서\n${inp}`
        }
    });

    const res = await runner.executePackage(pipelinePkg, "AI 보안 동향", {
        onApprovalRequired: async ({ params }) => ({
            approved: true,
            editedParams: `${params} + 사용자수정`
        })
    });

    assert(res.ok === true && res.status === "COMPLETED", "3단계 HITL 파이프라인 정상 실행 완료");
    assert(res.output.includes("[REDACTED:NOTION_TOKEN]") && !res.output.includes("secret_notion_xyz987654"), "출력에서 시크릿 볼트 값 자동 마스킹");
    assert(res.output.includes("사용자수정"), "HITL 중간 데이터 편집(editedParams) 다음 단계 반영");
    assert(res.checkpoints.length === 3, "3개 단계 체크포인트 스냅샷 저장 확인");
    assert(runner.auditLogs.every(l => !String(l.detail || "").includes("secret_notion_xyz987654")), "감사 로그 내 시크릿 값 비노출 마스킹 확인");
}

// 2. HITL 거부 시 즉시 중단
{
    const vault = new LocalSecretVault({ NOTION_TOKEN: "secret_notion_xyz987654" });
    let step2Executed = false;
    const runner = new PolicyEnforcedRunner({
        vault,
        toolExecutors: {
            text_analyzer: async (inp) => `1단계:${inp}`,
            paper_summarizer: async () => { step2Executed = true; return "실행됨"; }
        }
    });
    const res = await runner.executePackage(pipelinePkg, "결제 요청", {
        onApprovalRequired: async () => ({ approved: false })
    });
    assert(res.ok === false && res.status === "ABORTED_BY_USER" && step2Executed === false, "HITL 거부 시 외부 도구 미호출 및 즉시 중단");
}

// 3. 체크포인트 기반 특정 단계 재실행 (Retry / Resume — 1단계 재실행 안 함)
{
    const vault = new LocalSecretVault({ NOTION_TOKEN: "secret_notion_xyz987654" });
    let step0Count = 0;
    let step1FailOnce = true;
    const runner = new PolicyEnforcedRunner({
        vault,
        toolExecutors: {
            text_analyzer: async (inp) => { step0Count++; return `STEP0:${inp}`; },
            paper_summarizer: async (inp) => {
                if (step1FailOnce) {
                    step1FailOnce = false;
                    throw new Error("일시적 네트워크 오류");
                }
                return `STEP1_OK:${inp}`;
            },
            report_pipeline_agent: async (inp) => `FINAL:${inp}`
        }
    });

    const firstRun = await runner.executePackage(pipelinePkg, "초안 주제", {
        onApprovalRequired: async () => ({ approved: true })
    });
    assert(firstRun.ok === false && firstRun.failedStepIndex === 1, "2단계 실패 시 실패 지점 기록 및 롤백 상태 반환");

    const retryRun = await runner.retryFromCheckpoint(firstRun.sessionId, 1, undefined, {
        onApprovalRequired: async () => ({ approved: true })
    });
    assert(retryRun.ok === true && retryRun.status === "COMPLETED", "2단계 체크포인트 재실행(retryFromCheckpoint) 성공");
    assert(step0Count === 1, "1단계(step 0)는 다시 실행하지 않고 2단계부터 재개 확인");
}

// 4. 서킷 브레이커 작동 (연속 오류 2회 초과 시 차단)
{
    const vault = new LocalSecretVault({ NOTION_TOKEN: "secret_notion_xyz987654" });
    const runner = new PolicyEnforcedRunner({
        vault,
        toolExecutors: {
            text_analyzer: async () => { throw new Error("지속 장애"); }
        }
    });
    await runner.executePackage(pipelinePkg, "시도1");
    const tripRes = await runner.executePackage(pipelinePkg, "시도2");
    const blockedRes = await runner.executePackage(pipelinePkg, "시도3");
    assert(tripRes.status === "CIRCUIT_OPEN" && blockedRes.status === "CIRCUIT_OPEN", "연속 오류 상한 도달 시 서킷 브레이커 자동 차단");
}

// 5. 실행 전 Kill Switch & SHA-256 변조 차단 + Dry-Run 시뮬레이션
{
    const vault = new LocalSecretVault({ NOTION_TOKEN: "secret_notion_xyz987654" });
    const runner = new PolicyEnforcedRunner({
        vault,
        revocationProvider: () => ({ revokedIds: ["report_pipeline_agent"] })
    });
    const ksRes = await runner.executePackage(pipelinePkg, "테스트");
    assert(ksRes.ok === false && ksRes.status === "KILL_SWITCH", "실행 전 원격 Kill Switch 목록 대조 차단");

    const cleanRunner = new PolicyEnforcedRunner({ vault });
    const dryRes = await cleanRunner.executePackage(pipelinePkg, "미리보기", { dryRun: true });
    assert(dryRes.ok === true && dryRes.status === "DRY_RUN_READY" && dryRes.plan.length === 3, "Dry-Run 모드 실행 계획 시뮬레이션 반환");

    // 7. A6: 구조화(객체/배열) 출력 내부 시크릿 · PII 재귀 마스킹
    const lowPkg = AgentValidator.buildDownloadPackage({
        id: "obj_mask_helper",
        name: "구조화 출력 도우미",
        version: "1.0.0",
        description: "구조화 객체 결과를 반환하는 테스트 도구입니다.",
        type: "TOOL"
    }, "def run(t):\n    return t\n");
    const objVault = new LocalSecretVault({ TEST_API_KEY: "sk-proj-SUPER_SECRET_1234567890" });
    const objRunner = new PolicyEnforcedRunner({
        vault: objVault,
        toolExecutors: {
            [lowPkg.agent.id]: async () => ({
                nested: { token: "sk-proj-SUPER_SECRET_1234567890", phone: "010-1234-5678" },
                list: ["Bearer abcdefghijklmnopqrstuvwxyz123456"]
            })
        }
    });
    const objRes = await objRunner.executePackage(lowPkg, "객체 마스킹 테스트");
    assert(
        objRes.ok === true &&
        objRes.output.nested.token.includes("[REDACTED:TEST_API_KEY]") &&
        !objRes.output.nested.token.includes("SUPER_SECRET") &&
        objRes.output.nested.phone.includes("010-****-****") &&
        objRes.output.list[0].includes("[REDACTED_TOKEN]"),
        "A6: 구조화 객체/배열 출력 내부 시크릿·PII 재귀 마스킹 확인"
    );
}

console.log(`\n📊 [런타임 테스트 결과] ${passed} / ${total} 통과\n`);
process.exit(passed === total ? 0 : 1);
