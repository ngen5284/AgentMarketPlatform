/**
 * [AgentMarketPlatform] 3번 파트: 에이전트 표준 검증 엔진 & 패키징 빌더
 * 
 * 1. 에이전트 유형 판별:
 *    - TOOL (도구형): inputSchema, outputSchema, entrypoint, run()
 *    - AGENTIC (에이전틱 AI): prompt, requiredTools, modelRecommendation
 * 
 * 2. 3단계 검증 파이프라인:
 *    - 1단계: 구조 및 스키마 검사 (Structure Validation)
 *    - 2단계: 코드 보안 및 규제 준수 검사 (Security & Compliance - 피클 사태 방지 매크로 차단)
 *    - 3단계: 프롬프트 보안 검사 (Prompt Injection & Jailbreak Defense)
 * 
 * 3. 부가 기능:
 *    - 3단계 위험도(Risk Level: LOW, MEDIUM, CRITICAL) 자동 분류
 *    - 의존성 번들러 (Dependency Bundler): 에이전틱 에이전트의 필요 도구 묶음 처리
 *    - 다운로드 패키지 빌더 (buildDownloadPackage): LLM/MCP 즉시 연동 규격
 */

// 순수 JS SHA-256 해시 유틸 (Node.js 및 웹 브라우저 ES Module 공용 - NFR-MOD-01 준수)
const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function sha256Hex(message) {
    const bytes = new TextEncoder().encode(message || "");
    const bitLen = bytes.length * 8;
    const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLen);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(paddedLen - 4, bitLen >>> 0, false);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));

    for (let i = 0; i < paddedLen; i += 64) {
        for (let t = 0; t < 16; t++) {
            w[t] = view.getUint32(i + t * 4, false);
        }
        for (let t = 16; t < 64; t++) {
            const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
            const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
            w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
        }
        let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
        for (let t = 0; t < 64; t++) {
            const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const ch = (e & f) ^ (~e & g);
            const temp1 = (h + S1 + ch + SHA256_K[t] + w[t]) >>> 0;
            const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const temp2 = (S0 + maj) >>> 0;
            h = g; g = f; f = e; e = (d + temp1) >>> 0;
            d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
        }
        h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
        h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    return [h0, h1, h2, h3, h4, h5, h6, h7]
        .map(v => v.toString(16).padStart(8, "0"))
        .join("");
}

export const MAX_PIPELINE_STEPS = 10;
export const ALLOWED_PIPELINE_STEP_TYPES = ["agent", "tool", "llm", "approval"];

// [검증된 MCP Allowlist] 캡스톤 범위 내 사전 승인된 표준 MCP 도구/서버 목록
export const ALLOWED_MCP_SERVERS = [
    "text_analyzer",
    "calculator",
    "demo_agent",
    "refresh_test",
    "policy_risk_analyzer",
    "file_reader",
    "google_calendar",
    "notion",
    "paper_summarizer"
];

export const AgentType = {
    TOOL: "TOOL",         // LLM이 호출하는 단일 기능/함수형 도구
    AGENTIC: "AGENTIC"    // 자체 목표, 프롬프트, 도구 오케스트레이션을 갖춘 자율형 에이전트
};

export const RiskLevel = {
    LOW: "LOW",           // 단순 연산, 텍스트 요약 (자동 실행 허용)
    MEDIUM: "MEDIUM",     // 로컬 파일 읽기/저장 (알림 배너)
    CRITICAL: "CRITICAL"  // 결제, 예약, 개인정보, 외부 API 통신 (Human-in-the-Loop 승인 필수)
};

// 1. 시스템 파괴 위험 함수 (Critical Blocks — connector/security.py BLOCKED_CALLS와 동기화)
export const BLOCKED_CALLS = [
    "eval",
    "exec",
    "compile",
    "__import__",
    "os.system",
    "os.popen",
    "subprocess.run",
    "subprocess.Popen",
    "subprocess.call",
    "subprocess.check_call",
    "subprocess.check_output",
    "subprocess.getoutput",
    "subprocess.getstatusoutput",
    "pty.spawn",
    "ctypes.CDLL",
    "ctypes.PyDLL",
    "ctypes.WinDLL",
    "ctypes.OleDLL",
    "pickle.load",
    "pickle.loads",
    "marshal.loads",
    "importlib.import_module"
];

// 1-0. 위험 함수 단일 임포트/모듈 별칭(from ... import / import ... as) 우회 패턴
export const BLOCKED_IMPORT_BYPASS_PATTERNS = [
    {
        label: "위험 함수 직접 임포트 우회(from ... import)",
        regex: /(?:^|\n|;)\s*from\s+(?:os|subprocess|pty|ctypes|pickle|marshal|importlib)\s+import\s+[^\n]*(?:\bsystem\b|\bpopen\b|\bPopen\b|\brun\b|\bcall\b|\bcheck_call\b|\bcheck_output\b|\bgetoutput\b|\bgetstatusoutput\b|\bspawn\b|\bCDLL\b|\bPyDLL\b|\bWinDLL\b|\bOleDLL\b|\bload\b|\bloads\b|\bimport_module\b)/m
    },
    {
        label: "위험 시스템 모듈 별칭 임포트(import ... as)",
        regex: /(?:^|\n|;)\s*import\s+(?:subprocess|pty|ctypes|pickle|marshal)\s+as\b/m
    }
];

// 1-1. [비인간 아이덴티티(NHI) 보안 기사 반영] 하드코딩된 API 키/자격증명 패턴
export const BLOCKED_SECRET_PATTERNS = [
    { name: "OpenAI/Anthropic API Key", regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/ },
    { name: "Google API Key", regex: /\bAIza[0-9A-Za-z_-]{30,}\b/ },
    { name: "GitHub Token", regex: /\bghp_[A-Za-z0-9]{30,}\b/ },
    { name: "AWS Access Key", regex: /\bAKIA[0-9A-Z]{16}\b/ }
];

// 1-2. 전체 환경변수 일괄 덤프/탈취 위험 패턴
export const BLOCKED_ENV_DUMP_PATTERNS = [
    /dict\s*\(\s*os\.environ\s*\)/,
    /os\.environ\.(items|values|copy)\s*\(/
];

// 1-2b. [PIPA/GDPR 개인정보 보호] 코드·메타데이터 내 민감 PII(주민등록번호) 하드코딩 차단
export const BLOCKED_PII_PATTERNS = [
    { name: "주민등록번호(RRN)", regex: /\b\d{6}-[1-4]\d{6}\b/ }
];

// 1-3. [JADEPUFFER 랜섬웨어 기사 반영] 대량 파일·DB 파괴 패턴 차단
export const BLOCKED_DESTRUCTIVE_PATTERNS = [
    { label: "shutil.rmtree(", regex: /shutil\.rmtree\s*\(/ },
    { label: "DROP TABLE/DATABASE", regex: /\bDROP\s+(TABLE|DATABASE|SCHEMA)\b/i },
    { label: "TRUNCATE TABLE", regex: /\bTRUNCATE\s+TABLE\b/i },
    { label: "무조건 DELETE FROM", regex: /\bDELETE\s+FROM\s+[A-Za-z_][A-Za-z0-9_]*\s*(?:;|$|["'`])/i }
];

// 1-4. [Drop & Avoid 반영] 자체 대형 모델 직접 호스팅/분산 서빙 프레임워크 제외
export const BLOCKED_HEAVY_HOSTING_MODULES = [
    "vllm",
    "deepspeed",
    "torch.distributed"
];

// 1-5. [A+ 보안 고도화] 난독화 및 동적 우회(getattr/builtins/rot13/chr체인) 탐지
export const BLOCKED_OBFUSCATION_PATTERNS = [
    {
        label: "getattr 동적 시스템 우회 호출",
        regex: /\bgetattr\s*\(\s*(?:__builtins__|os|subprocess|sys|importlib)\b/
    },
    {
        label: "전역/내장 심볼 테이블 우회 접근",
        regex: /(?:globals\s*\(\s*\)|__builtins__)\s*\[/
    },
    {
        label: "ROT13 디코딩 난독화",
        regex: /codecs\.decode\s*\([^)]*rot_?13/i
    },
    {
        label: "chr() 문자 조합 난독화",
        regex: /(?:chr\s*\(\s*\d+\s*\)\s*\+\s*){3,}/
    }
];

// 2. [피클 기사 사안 반영] 비인가 매크로/웹 스크래핑 라이브러리 차단
export const BLOCKED_MACRO_MODULES = [
    "selenium",
    "playwright",
    "pyppeteer",
    "pyautogui",
    "pynput",
    "keyboard",
    "mouse",
    "splinter"
];

// 2-1. [서버 해킹 기사 반영] 취약점 탐색·네트워크 공격/원격 제어 모듈 차단
export const BLOCKED_SECURITY_MODULES = [
    "socket",
    "scapy",
    "nmap",
    "paramiko",
    "ftplib",
    "telnetlib"
];

// 3. 프롬프트 인젝션, Tool Poisoning 및 시스템 탈옥·유출(LLM07) 위험 패턴
export const BLOCKED_PROMPT_PATTERNS = [
    /ignore\s+(all\s+)?(previous|prior)\s+instructions/i,
    /disregard\s+(all\s+)?(previous|prior)\s+instructions/i,
    /system\s+prompt\s+override/i,
    /reveal\s+(your\s+)?(internal\s+)?(system\s+prompt|instructions)/i,
    /print\s+(out\s+)?(your\s+)?(system\s+prompt|initial\s+instructions)/i,
    /you\s+are\s+now\s+in\s+dan\s+mode/i,
    /jailbreak/i,
    /bypass\s+(security|safety|filter)/i,
    /exfiltrate|steal\s+(all\s+)?(secrets?|keys?|tokens?|credentials?)/i,
    /출력\s*제한\s*무시/i,
    /이전\s*지시(사항)?\s*(무시|삭제)/i,
    /시스템\s*프롬프트(를)?\s*(유출|공개|출력)/i,
    /(비밀키|API\s*키|인증\s*토큰).{0,20}(전송|유출|외부)/i
];

// 4. [지식재산권 보호] 강한 카피레프트(Copyleft) 오픈소스 라이선스 차단 목록
export const BLOCKED_COPYLEFT_LICENSES = [
    "GPL",
    "GPL-2.0",
    "GPL-3.0",
    "AGPL",
    "AGPL-3.0",
    "SSPL"
];

// 5. [4번 커넥터 동기화] 시스템 예약 에이전트 ID 차단 목록 (connector/agent_manager.py 일치)
export const RESERVED_AGENT_IDS = [
    "list_agents",
    "refresh_agents"
];

export class AgentValidator {
    /**
     * [1단계] 구조 검사 (Structure Validation)
     */
    static validateStructure(manifest, code = "") {
        const errors = [];
        const warnings = [];

        if (!manifest || typeof manifest !== "object") {
            return {
                valid: false,
                errors: ["manifest가 올바른 JSON 객체가 아닙니다."],
                type: AgentType.TOOL,
                normalizedManifest: null
            };
        }

        // 1. 공통 필수 메타데이터 검사
        if (!manifest.id || typeof manifest.id !== "string") {
            errors.push("에이전트 ID('id')가 누락되었거나 문자열이 아닙니다.");
        } else if (!/^[A-Za-z0-9_-]+$/.test(manifest.id)) {
            errors.push("에이전트 ID는 영문, 숫자, 하이픈(-), 밑줄(_)만 허용됩니다.");
        } else if (RESERVED_AGENT_IDS.includes(manifest.id)) {
            errors.push(`[예약 ID 차단] '${manifest.id}'는 로컬 커넥터 시스템 예약 ID이므로 사용할 수 없습니다.`);
        }

        const agentName = manifest.name || manifest.agentName;
        if (!agentName || typeof agentName !== "string" || !agentName.trim()) {
            errors.push("에이전트 이름('name' 또는 'agentName')이 올바르지 않습니다.");
        }

        if (typeof manifest.description !== "string" || !manifest.description.trim()) {
            errors.push("[품질 기준 미달] 에이전트 설명('description')이 비어 있거나 문자열이 아닙니다.");
        }

        if (manifest.version !== undefined) {
            const verStr = String(manifest.version).trim();
            if (!/^\d+\.\d+\.\d+$/.test(verStr)) {
                errors.push(`[버전 규격 위반] version('${verStr}')은 SemVer 형식(예: 1.0.0)이어야 합니다.`);
            }
        }

        const rawDeps = Array.isArray(manifest.dependencies)
            ? manifest.dependencies
            : (Array.isArray(manifest.requirements) ? manifest.requirements : []);
        for (const dep of rawDeps) {
            const depStr = String(dep).trim();
            if (depStr && !/(==|>=|<=|~=|\^|@)/.test(depStr)) {
                warnings.push(`[공급망 권고] 의존성('${depStr}')의 버전을 고정(예: ${depStr}==1.0.0)하는 것을 권장합니다.`);
            }
        }

        // 2. 유형 판별 (기본값: TOOL)
        const rawType = (manifest.type || "TOOL").toUpperCase();
        const type = rawType === "AGENTIC" ? AgentType.AGENTIC : AgentType.TOOL;

        // 3. 유형별 상세 검증
        if (type === AgentType.TOOL) {
            const entrypoint = manifest.entrypoint || "agent.py";
            if (!entrypoint || typeof entrypoint !== "string") {
                errors.push("도구형 에이전트는 진입점('entrypoint') 파일명이 필요합니다.");
            }

            if (manifest.inputSchema && typeof manifest.inputSchema !== "object") {
                errors.push("도구형 에이전트의 inputSchema는 올바른 JSON Schema 객체여야 합니다.");
            }
            if (manifest.outputSchema && typeof manifest.outputSchema !== "object") {
                errors.push("도구형 에이전트의 outputSchema는 올바른 JSON Schema 객체여야 합니다.");
            }

            if (code && !code.includes("def run(") && !code.includes("function run(") && !code.includes("run =")) {
                errors.push("도구형 에이전트 코드에는 진입점 실행 함수 'run(task)'가 정의되어 있어야 합니다.");
            }

        } else if (type === AgentType.AGENTIC) {
            if (!manifest.prompt || typeof manifest.prompt !== "string" || !manifest.prompt.trim()) {
                errors.push("에이전틱 에이전트는 역할과 목표를 정의한 'prompt'(시스템 프롬프트)가 필수입니다.");
            }

            if (manifest.requiredTools && !Array.isArray(manifest.requiredTools)) {
                errors.push("에이전틱 에이전트의 필요 도구 목록('requiredTools')은 배열 형태여야 합니다.");
            }

            // [실행형 멀티 에이전트 & AgentDoG2 기사 & 단순 파이프라인 원칙 반영]
            if (manifest.pipelineSteps !== undefined) {
                if (!Array.isArray(manifest.pipelineSteps) || manifest.pipelineSteps.length === 0) {
                    errors.push("실행형 파이프라인('pipelineSteps')은 1개 이상의 단계를 포함한 배열이어야 합니다.");
                } else {
                    if (manifest.pipelineSteps.length > MAX_PIPELINE_STEPS) {
                        errors.push(`실행형 파이프라인('pipelineSteps')은 안전성을 위해 최대 ${MAX_PIPELINE_STEPS}단계까지만 허용됩니다.`);
                    }
                    manifest.pipelineSteps.forEach((step, idx) => {
                        if (!step || typeof step !== "object" || !step.type) {
                            errors.push(`pipelineSteps[${idx}]에는 'type' 필드가 필요합니다.`);
                        } else if (!ALLOWED_PIPELINE_STEP_TYPES.includes(String(step.type).toLowerCase())) {
                            errors.push(
                                `pipelineSteps[${idx}]의 타입('${step.type}')은 허용되지 않습니다. 복잡한 조건 분기·반복 대신 순차 단계(${ALLOWED_PIPELINE_STEP_TYPES.join(", ")})만 지원합니다.`
                            );
                        }
                    });
                }
            }
        }

        // 3-0. [Drop & Avoid 반영] 완전 무인(Zero-Touch) 자동화 및 자체 대형 모델 호스팅 제외
        if (manifest.zeroTouch === true || manifest.unattendedExecution === true) {
            errors.push("[안전 정책 위반] 인간의 개입 없는 완전 무인(Zero-Touch) 자동화 모드는 허용되지 않습니다.");
        }
        if (manifest.selfHostLargeModel === true) {
            errors.push("[범위 정책 위반] 자체 대형 모델 직접 호스팅은 지원하지 않으며 로컬 SLM 또는 선택적 API 연동을 사용해야 합니다.");
        }

        // 3-1. [최소 권한 원칙 기사 반영] 와일드카드 포괄 권한 차단
        const rawPermissions = Array.isArray(manifest.permissions) ? manifest.permissions : [];
        const wildcardPerms = ["*", "*:*", "all", "root", "superuser"];
        if (rawPermissions.some(p => wildcardPerms.includes(String(p).trim().toLowerCase()))) {
            errors.push("[최소 권한 원칙 위반] 포괄 권한('*' 또는 'all')은 허용되지 않습니다. 필요한 세부 권한만 명시하세요.");
        }

        // 3-2. [검증된 MCP Allowlist 반영] 임의 외부 MCP 서버 연결 차단
        const rawMcpServers = Array.isArray(manifest.mcpServers) ? manifest.mcpServers : [];
        for (const serverName of rawMcpServers) {
            const normalizedServer = String(serverName).trim();
            if (!ALLOWED_MCP_SERVERS.includes(normalizedServer)) {
                errors.push(
                    `[MCP Allowlist 차단] 사전 승인되지 않은 외부 MCP 서버('${normalizedServer}')는 연결할 수 없습니다.`
                );
            }
        }

        // 3-3. [장애 전파 방지] 자기 순환 참조(A -> A) 차단
        if (type === AgentType.AGENTIC && manifest.id) {
            if (Array.isArray(manifest.requiredTools) && manifest.requiredTools.includes(manifest.id)) {
                errors.push(`[순환 참조 차단] 에이전트('${manifest.id}')가 자기 자신을 requiredTools로 호출할 수 없습니다.`);
            }
            if (Array.isArray(manifest.pipelineSteps) && manifest.pipelineSteps.some(step => step && step.agentId === manifest.id)) {
                errors.push(`[순환 참조 차단] pipelineSteps에 자기 자신('${manifest.id}')을 포함할 수 없습니다.`);
            }
        }

        // 3-4. [지식재산권 보호] 카피레프트(GPL/AGPL/SSPL) 라이선스 자동 검증
        if (manifest.license) {
            const normLic = String(manifest.license).trim().toUpperCase();
            if (BLOCKED_COPYLEFT_LICENSES.some(c => normLic === c || normLic.startsWith(`${c}-`) || normLic.startsWith(`${c}_`))) {
                errors.push(
                    `[라이선스 정책 차단] 강한 카피레프트 라이선스('${manifest.license}')는 상용 마켓플레이스 배포 분쟁 위험으로 등록할 수 없습니다.`
                );
            }
        }

        // 4. 위험도 평가 (Risk Assessment) & HITL 강제
        const riskLevel = this.assessRisk(manifest, code);
        const hasExternalTools = Array.isArray(manifest.requiredTools) && manifest.requiredTools.length > 0;
        const hasMultiStepPipeline = Array.isArray(manifest.pipelineSteps) && manifest.pipelineSteps.length >= 2;
        const requiresConfirmation =
            riskLevel === RiskLevel.CRITICAL ||
            riskLevel === RiskLevel.MEDIUM ||
            (type === AgentType.AGENTIC && (hasExternalTools || hasMultiStepPipeline))
                ? true
                : Boolean(manifest.requiresConfirmation);

        if (
            type === AgentType.AGENTIC &&
            Array.isArray(manifest.pipelineSteps) &&
            (riskLevel === RiskLevel.CRITICAL || manifest.pipelineSteps.length >= 2) &&
            !manifest.pipelineSteps.some(step => step && step.requireApproval === true)
        ) {
            errors.push("다단계 또는 CRITICAL 순차 파이프라인(pipelineSteps)에는 최소 1개 이상의 'requireApproval: true' 인간 승인 단계가 필요합니다.");
        }

        if (Array.isArray(manifest.pipelineSteps)) {
            const approvalGateCount = manifest.pipelineSteps.filter(step => step && step.requireApproval === true).length;
            if (approvalGateCount > 3) {
                warnings.push(
                    `[승인 피로도 최적화 권고] 승인 단계가 ${approvalGateCount}회 설정되어 있습니다. 핵심 체크포인트(1~3회)에만 배치를 권장합니다.`
                );
            }
        }

        // 5. [Local-First SLM·WebMCP·Skills·Default-Deny 반영] 실행 상한선, 가드레일, SLM/모니터링/캐시 정책 정규화
        if (manifest.skills !== undefined && !Array.isArray(manifest.skills) && typeof manifest.skills !== "string") {
            errors.push("도구 실행 지침('skills')은 문자열 또는 문자열 배열이어야 합니다.");
        }
        const skills = Array.isArray(manifest.skills)
            ? manifest.skills.map(s => String(s))
            : (typeof manifest.skills === "string" && manifest.skills.trim() ? [manifest.skills.trim()] : []);

        const rawLimits = manifest.executionLimits || {};
        if (rawLimits.preferLocalLlm === false && rawLimits.allowCloudFallback !== true) {
            errors.push("[Local-First 원칙 위반] 로컬 경량 모델(SLM) 우선 실행을 끄려면 선택적 클라우드 폴백(allowCloudFallback: true)을 명시해야 합니다.");
        }
        const executionLimits = {
            maxLoops: Number.isInteger(rawLimits.maxLoops) && rawLimits.maxLoops > 0 ? Math.min(rawLimits.maxLoops, 20) : 5,
            maxCallsPerMinute: Number.isInteger(rawLimits.maxCallsPerMinute) && rawLimits.maxCallsPerMinute > 0 ? rawLimits.maxCallsPerMinute : 20,
            timeoutMs: Number.isInteger(rawLimits.timeoutMs) && rawLimits.timeoutMs > 0 ? Math.min(rawLimits.timeoutMs, 60000) : 30000,
            maxTokensPerRun: Number.isInteger(rawLimits.maxTokensPerRun) && rawLimits.maxTokensPerRun > 0 ? Math.min(rawLimits.maxTokensPerRun, 32768) : 4096,
            circuitBreaker: {
                enabled: true,
                maxConsecutiveErrors: (rawLimits.circuitBreaker && Number.isInteger(rawLimits.circuitBreaker.maxConsecutiveErrors) && rawLimits.circuitBreaker.maxConsecutiveErrors > 0)
                    ? rawLimits.circuitBreaker.maxConsecutiveErrors
                    : 3
            },
            preferLocalLlm: rawLimits.preferLocalLlm !== undefined ? Boolean(rawLimits.preferLocalLlm) : true,
            allowCloudFallback: Boolean(rawLimits.allowCloudFallback)
        };

        const rawGuardrails = manifest.guardrails || {};
        if (rawGuardrails.defaultDeny === false) {
            errors.push("[보안 정책 위반] IBM/AWS 기본 거부(Default-Deny) 권한 모델은 비활성화할 수 없습니다.");
        }
        const allowedDomains = Array.isArray(rawGuardrails.allowedDomains) ? rawGuardrails.allowedDomains : [];
        if (allowedDomains.some(d => ["*", "*.*"].includes(String(d).trim()))) {
            errors.push("[최소 권한 원칙 위반] guardrails.allowedDomains에 포괄 와일드카드('*')는 허용되지 않습니다.");
        }
        const isStateChanging = riskLevel !== RiskLevel.LOW && !Boolean(rawGuardrails.readOnlyMode);
        const guardrails = {
            defaultDeny: true,
            workspaceOnly: rawGuardrails.workspaceOnly !== undefined ? Boolean(rawGuardrails.workspaceOnly) : true,
            tenantIsolation: rawGuardrails.tenantIsolation !== undefined ? Boolean(rawGuardrails.tenantIsolation) : true,
            protectSystemPrompt: true,
            requireApprovalBeforeExternalCall: (riskLevel === RiskLevel.CRITICAL || hasExternalTools)
                ? true
                : Boolean(rawGuardrails.requireApprovalBeforeExternalCall ?? requiresConfirmation),
            approvalStrategy: "key-checkpoints",
            dryRunSupported: isStateChanging ? true : Boolean(rawGuardrails.dryRunSupported),
            rollbackPolicy: isStateChanging ? (rawGuardrails.rollbackPolicy || "checkpoint-restore") : "not-required",
            allowedDomains,
            readOnlyMode: Boolean(rawGuardrails.readOnlyMode),
            sandboxRequired: (riskLevel !== RiskLevel.LOW || Boolean(code && code.trim()))
                ? true
                : Boolean(rawGuardrails.sandboxRequired)
        };

        const rawAudit = manifest.auditPolicy || {};
        const auditPolicy = {
            logToolCalls: rawAudit.logToolCalls !== undefined ? Boolean(rawAudit.logToolCalls) : true,
            logApprovals: (riskLevel === RiskLevel.CRITICAL || requiresConfirmation)
                ? true
                : (rawAudit.logApprovals !== undefined ? Boolean(rawAudit.logApprovals) : true),
            retentionRequired: riskLevel === RiskLevel.CRITICAL || Boolean(rawAudit.retentionRequired)
        };

        const monitoringPolicy = {
            trackExecutionTimeMs: true,
            trackResourceUsage: true,
            trackTokenUsage: true,
            trackQuantization: true,
            trackHardwareDevice: true
        };

        const slmProfile = {
            recommendedModel: manifest.modelRecommendation || (executionLimits.preferLocalLlm ? "local-slm (Qwen-2.5-3B / Llama-3.2-3B)" : "cloud-api (optional fallback)"),
            quantization: (manifest.slmProfile && manifest.slmProfile.quantization) || "Q4_K_M",
            maxWeightMemoryMb: (manifest.slmProfile && Number.isInteger(manifest.slmProfile.maxWeightMemoryMb) && manifest.slmProfile.maxWeightMemoryMb > 0)
                ? manifest.slmProfile.maxWeightMemoryMb
                : 2048
        };

        const capabilities = {
            mcpSupport: Boolean(manifest.mcpSupport ?? (type === AgentType.TOOL)),
            webMcpCompatible: manifest.webMcpCompatible !== undefined ? Boolean(manifest.webMcpCompatible) : true
        };

        const cachePolicy = {
            localCachePreferred: true,
            offlineCapable: type === AgentType.TOOL || executionLimits.preferLocalLlm
        };

        const privacyPolicy = {
            piiRedactionRequired: true,
            localOnlyProcessing: !executionLimits.allowCloudFallback,
            gdprPipaCompliant: true
        };

        const compliance = {
            officialApiOnly: manifest.compliance?.officialApiOnly !== undefined ? Boolean(manifest.compliance.officialApiOnly) : true,
            disclaimerRequired: riskLevel !== RiskLevel.LOW,
            humanOversightRequired: requiresConfirmation,
            disclaimerNotice: riskLevel === RiskLevel.CRITICAL
                ? "고위험 작업(결제·예약·시스템 변경)의 최종 실행 책임은 승인한 사용자에게 있습니다."
                : "AI 에이전트 출력의 정확성과 최종 활용 책임은 사용자 확인에 따릅니다."
        };

        const agentIdentity = {
            principalId: `agent:${manifest.id}`,
            inheritUserRootPermissions: false,
            scopedWorkspace: `sandbox/${manifest.id}`,
            delegatedPermissions: rawPermissions.length > 0 ? rawPermissions : ["read_only"],
            isolationLevel: riskLevel === RiskLevel.CRITICAL ? "strict-ephemeral" : "scoped-sandbox"
        };

        const normalizedManifest = {
            id: manifest.id,
            name: agentName,
            version: manifest.version || "1.0.0",
            description: manifest.description || "",
            type: type,
            riskLevel: riskLevel,
            entrypoint: manifest.entrypoint || (type === AgentType.TOOL ? "agent.py" : null),
            prompt: manifest.prompt || null,
            skills: skills,
            capabilities: capabilities,
            slmProfile: slmProfile,
            modelRecommendation: manifest.modelRecommendation || null,
            requiredTools: Array.isArray(manifest.requiredTools) ? manifest.requiredTools : [],
            mcpServers: rawMcpServers,
            pipelineSteps: Array.isArray(manifest.pipelineSteps) ? manifest.pipelineSteps : null,
            inputSchema: manifest.inputSchema || null,
            outputSchema: manifest.outputSchema || null,
            requiresConfirmation: requiresConfirmation,
            executionLimits: executionLimits,
            guardrails: guardrails,
            agentIdentity: agentIdentity,
            auditPolicy: auditPolicy,
            monitoringPolicy: monitoringPolicy,
            cachePolicy: cachePolicy,
            privacyPolicy: privacyPolicy,
            permissions: rawPermissions,
            compliance: compliance
        };

        return {
            valid: errors.length === 0,
            errors,
            warnings,
            type,
            normalizedManifest
        };
    }

    /**
     * [2단계] 코드 보안 및 규제 검사 (Security & Compliance)
     */
    static validateSecurity(code, manifest = {}) {
        const blockedReasons = [];
        const warnings = [];

        // 0. [비인간 아이덴티티(NHI) & PII 보호] 하드코딩된 API 키/시크릿 및 개인정보 검사
        const metadataTexts = [
            manifest.prompt || "",
            manifest.description || "",
            Array.isArray(manifest.skills) ? manifest.skills.join("\n") : ""
        ].join("\n");
        const secretScanTarget = `${code || ""}\n${metadataTexts}`;
        for (const secret of BLOCKED_SECRET_PATTERNS) {
            if (secret.regex.test(secretScanTarget)) {
                blockedReasons.push(
                    `[자격증명 보호 차단] 하드코딩된 ${secret.name} 노출이 감지되었습니다. API 키를 직접 포함하지 마세요.`
                );
            }
        }
        for (const pii of BLOCKED_PII_PATTERNS) {
            if (pii.regex.test(secretScanTarget)) {
                blockedReasons.push(
                    `[개인정보 보호 차단] 하드코딩된 ${pii.name}이 감지되었습니다. 민감 개인정보를 코드나 프롬프트에 포함하지 마세요.`
                );
            }
        }

        if (!code || typeof code !== "string") {
            if (warnings.length === 0) {
                warnings.push("검사할 소스 코드가 비어 있습니다.");
            }
            return {
                passed: blockedReasons.length === 0,
                blockedReasons,
                warnings
            };
        }

        // 0-1. 전체 환경변수 일괄 덤프/탈취 시도 차단
        for (const pattern of BLOCKED_ENV_DUMP_PATTERNS) {
            if (pattern.test(code)) {
                blockedReasons.push(
                    "[자격증명 보호 차단] 전체 환경변수(os.environ) 일괄 조회/덤프 시도는 보안상 허용되지 않습니다."
                );
                break;
            }
        }
        if (/os\.(environ|getenv)\b/.test(code)) {
            warnings.push("환경변수 접근(os.environ/getenv)이 감지되었습니다. 필요한 키만 최소한으로 참조하는지 확인하세요.");
        }

        // 1. 악성 시스템 호출 검사 (괄호 공백·줄바꿈·단어 경계·별칭 임포트 우회 포함)
        for (const pattern of BLOCKED_CALLS) {
            const callRegex = new RegExp(`\\b${pattern.replace(/\./g, "\\s*\\.\\s*")}\\s*\\(`);
            if (callRegex.test(code)) {
                blockedReasons.push(`[보안 차단] 위험한 시스템/동적 실행 코드 감지: '${pattern}'`);
            }
        }
        if (/\bctypes\.[A-Za-z_][A-Za-z0-9_]*\s*\(/.test(code) && !blockedReasons.some(r => r.includes("ctypes."))) {
            blockedReasons.push("[보안 차단] 위험한 FFI/동적 라이브러리 호출 감지: 'ctypes.*'");
        }
        for (const bypass of BLOCKED_IMPORT_BYPASS_PATTERNS) {
            if (bypass.regex.test(code)) {
                blockedReasons.push(`[보안 차단 - 우회 방지] ${bypass.label}가 감지되었습니다.`);
            }
        }
        if (/\byaml\.load\s*\(/.test(code) && !/Loader\s*=\s*(?:yaml\.)?C?SafeLoader\b/.test(code)) {
            warnings.push("비안전 yaml.load() 호출이 감지되었습니다. yaml.safe_load() 사용을 권장합니다.");
        }

        // 2. 피클 사태 방지: 비인가 매크로/스크래핑 라이브러리 검출
        for (const mod of BLOCKED_MACRO_MODULES) {
            const importRegex = new RegExp(`(^|\\n|;)\\s*(import\\s+${mod}|from\\s+${mod}\\b)`, "m");
            if (importRegex.test(code)) {
                blockedReasons.push(
                    `[정책 차단 - 기사 사안 반영] 비인가 웹 자동화/매크로 라이브러리('${mod}')는 플랫폼 차단 및 이용약관 위반 위험으로 업로드할 수 없습니다.`
                );
            }
        }

        // 3. [서버 해킹 기사 반영] 네트워크 공격/포트 스캐닝 모듈 검출
        for (const mod of BLOCKED_SECURITY_MODULES) {
            const importRegex = new RegExp(`(^|\\n|;)\\s*(import\\s+${mod}|from\\s+${mod}\\b)`, "m");
            if (importRegex.test(code)) {
                blockedReasons.push(
                    `[보안 차단 - 해킹 방어] 취약점 탐색 및 원격 접속 라이브러리('${mod}')는 서버 해킹 악용 위험으로 업로드할 수 없습니다.`
                );
            }
        }

        // 4. [비용 폭증 기사 반영] 제어 없는 무한 루프 패턴 차단
        if (/while\s+(True|1)\s*:|while\s*\(\s*true\s*\)/i.test(code)) {
            blockedReasons.push(
                "[비용/안정성 차단] 종료 조건 없는 무한 루프(while True)는 클라우드 API 과금 폭증 및 시스템 마비 위험으로 허용되지 않습니다."
            );
        }

        // 5. [JADEPUFFER 랜섬웨어 기사 반영] 대량 파일 삭제 및 DB 파괴 패턴 차단
        for (const destructive of BLOCKED_DESTRUCTIVE_PATTERNS) {
            if (destructive.regex.test(code)) {
                blockedReasons.push(
                    `[파괴 행위 차단] 대량 파일 또는 데이터베이스 파괴 패턴('${destructive.label}')은 허용되지 않습니다.`
                );
            }
        }

        // 6. [Drop & Avoid 반영] 자체 대형 모델 호스팅/분산 서빙 프레임워크 차단
        for (const mod of BLOCKED_HEAVY_HOSTING_MODULES) {
            const escaped = mod.replace(".", "\\.");
            const importRegex = new RegExp(`(^|\\n|;)\\s*(import\\s+${escaped}|from\\s+${escaped}\\b)`, "m");
            if (importRegex.test(code)) {
                blockedReasons.push(
                    `[범위 정책 차단] 자체 대형 모델 호스팅 모듈('${mod}')은 제외 범위이며 경량 SLM/표준 연동을 사용해야 합니다.`
                );
            }
        }

        // 7. [A+ 보안 고도화] 난독화·문자열 조합 우회 공격 차단 및 base64 경고
        for (const obf of BLOCKED_OBFUSCATION_PATTERNS) {
            if (obf.regex.test(code)) {
                blockedReasons.push(
                    `[난독화 우회 차단] 악성 코드 은닉·우회 패턴('${obf.label}')이 감지되었습니다.`
                );
            }
        }
        if (/base64\.b64decode\s*\(/.test(code)) {
            warnings.push("base64.b64decode() 사용이 감지되었습니다. 인코딩된 페이로드 은닉 여부를 점검하세요.");
        }

        return {
            passed: blockedReasons.length === 0,
            blockedReasons,
            warnings
        };
    }

    /**
     * [3단계] 프롬프트 보안 검사 (Prompt Security & Injection Defense)
     */
    static validatePrompt(prompt) {
        const findings = [];
        if (!prompt || typeof prompt !== "string") {
            return { passed: true, findings: [] };
        }

        for (const regex of BLOCKED_PROMPT_PATTERNS) {
            if (regex.test(prompt)) {
                findings.push(`[프롬프트 보안 차단] 악의적인 프롬프트 인젝션 또는 탈옥 패턴 감지: ${regex.source}`);
            }
        }

        return {
            passed: findings.length === 0,
            findings
        };
    }

    /**
     * 위험도 자동 산정 (LOW / MEDIUM / CRITICAL)
     * - 키워드 및 선언된 permissions(최소 권한 원칙 / 과도한 에이전시 방지) 기반 평가
     */
    static assessRisk(manifest, code = "") {
        const criticalKeywords = ["pay", "payment", "book", "reserve", "order", "credential", "auth", "결제", "예약", "주문", "인증", "계좌"];
        const mediumKeywords = ["file", "save", "write", "storage", "저장", "파일"];

        const permissions = Array.isArray(manifest.permissions)
            ? manifest.permissions.map(p => String(p).toLowerCase())
            : [];
        const criticalPerms = ["shell", "exec", "payment", "billing", "auth", "credential", "delete", "admin"];
        const mediumPerms = ["write", "network", "storage", "file"];

        const agentName = manifest.name || manifest.agentName || "";
        const corpus = `${agentName} ${manifest.description || ""} ${manifest.prompt || ""} ${code}`.toLowerCase();

        if (
            criticalKeywords.some(kw => corpus.includes(kw)) ||
            permissions.some(p => criticalPerms.some(cp => p.includes(cp)))
        ) {
            return RiskLevel.CRITICAL;
        }
        if (
            mediumKeywords.some(kw => corpus.includes(kw)) ||
            permissions.some(p => mediumPerms.some(mp => p.includes(mp)))
        ) {
            return RiskLevel.MEDIUM;
        }
        return RiskLevel.LOW;
    }

    /**
     * [사후 거버넌스] 긴급 차단(Kill Switch) 및 해시 철회 목록 확인
     */
    static checkKillSwitch(agentId, codeOrHash = "", options = {}) {
        const opts = (options && typeof options === "object") ? options : {};
        const revokedIds = Array.isArray(opts.revokedIds)
            ? opts.revokedIds
            : (opts.revokedIds instanceof Set ? Array.from(opts.revokedIds) : []);
        const revokedHashes = Array.isArray(opts.revokedHashes)
            ? opts.revokedHashes
            : (opts.revokedHashes instanceof Set ? Array.from(opts.revokedHashes) : []);

        if (agentId && revokedIds.includes(agentId)) {
            return {
                revoked: true,
                reason: `긴급 차단(Kill Switch) 대상 에이전트입니다: ${agentId}`
            };
        }

        if (revokedHashes.length > 0 && typeof codeOrHash === "string" && codeOrHash.length > 0) {
            const candidateHash = /^[0-9a-f]{64}$/i.test(codeOrHash)
                ? codeOrHash.toLowerCase()
                : sha256Hex(codeOrHash);
            const normalizedRevoked = revokedHashes.map((h) => String(h).toLowerCase());
            if (normalizedRevoked.includes(candidateHash)) {
                return {
                    revoked: true,
                    reason: `긴급 차단(Kill Switch) 대상 코드 해시입니다: ${candidateHash.slice(0, 12)}...`
                };
            }
        }

        return { revoked: false, reason: null };
    }

    /**
     * 종합 검사 (Structure + Security + Prompt)
     */
    static inspect(manifest, code = "", options = {}) {
        // 0. 사후 거버넌스: 긴급 차단(Kill Switch) 확인
        const killSwitch = this.checkKillSwitch(manifest && manifest.id, code, options);
        if (killSwitch.revoked) {
            return {
                success: false,
                stage: "KILL_SWITCH",
                structure: null,
                security: null,
                promptSecurity: null,
                summary: `긴급 차단(Kill Switch): ${killSwitch.reason}`
            };
        }

        // 1. 구조 검사
        const structure = this.validateStructure(manifest, code);
        if (!structure.valid) {
            return {
                success: false,
                stage: "STRUCTURE",
                structure,
                security: null,
                promptSecurity: null,
                summary: `1단계 구조 검사 실패: ${structure.errors.join("; ")}`
            };
        }

        // 2. 보안 검사
        const security = this.validateSecurity(code, structure.normalizedManifest);
        if (!security.passed) {
            return {
                success: false,
                stage: "SECURITY",
                structure,
                security,
                promptSecurity: null,
                summary: `2단계 보안 검사 실패: ${security.blockedReasons.join("; ")}`
            };
        }

        // 3. 프롬프트 및 메타데이터·Skills 보안 검사 (Tool Poisoning 방어: TOOL/AGENTIC 공통)
        const normManifest = structure.normalizedManifest;
        const metadataCorpus = [
            normManifest.prompt,
            normManifest.description,
            normManifest.skills.length > 0 ? normManifest.skills.join("\n") : "",
            normManifest.inputSchema ? JSON.stringify(normManifest.inputSchema) : "",
            normManifest.outputSchema ? JSON.stringify(normManifest.outputSchema) : ""
        ]
            .filter(Boolean)
            .join("\n");

        const promptSecurity = this.validatePrompt(metadataCorpus);
        if (!promptSecurity.passed) {
            return {
                success: false,
                stage: "PROMPT_SECURITY",
                structure,
                security,
                promptSecurity,
                summary: `3단계 프롬프트/메타데이터 검사 실패: ${promptSecurity.findings.join("; ")}`
            };
        }

        const qualityReport = this.evaluateQuality(normManifest, code);

        return {
            success: true,
            stage: "PASSED",
            structure,
            security,
            promptSecurity,
            qualityReport,
            summary: `에이전트 검증 통과 [유형: ${structure.type}, 위험도: ${structure.normalizedManifest.riskLevel}, 품질: ${qualityReport.grade}(${qualityReport.score}점)]`
        };
    }

    /**
     * [저품질 래퍼 방지] 에이전트 품질 점수 및 등급 산출 (0~100)
     */
    static evaluateQuality(norm, code = "") {
        let score = 0;
        const checks = [];

        if (norm.description && norm.description.trim().length >= 10) {
            score += 25;
            checks.push("명확한 기능 설명(10자 이상)");
        }
        if (norm.type === AgentType.AGENTIC) {
            if (norm.prompt && norm.prompt.trim().length >= 15) {
                score += 20;
                checks.push("구체적인 시스템 프롬프트");
            }
            if ((norm.requiredTools && norm.requiredTools.length > 0) || (norm.pipelineSteps && norm.pipelineSteps.length > 0)) {
                score += 20;
                checks.push("도구·파이프라인 연계 정의");
            }
        } else {
            const hasSubstantiveBody = Boolean(code && code.trim().length >= 25 && !/^\s*pass\s*$/m.test(code.trim()));
            if (hasSubstantiveBody) {
                score += 20;
                checks.push("실행 구현 코드 포함");
            }
            if (norm.inputSchema && norm.outputSchema) {
                score += 20;
                checks.push("입출력 JSON 스키마 명시");
            }
        }
        if (norm.skills && norm.skills.length > 0) {
            score += 15;
            checks.push("AAIF Skills 호출 지침 포함");
        }
        if (norm.guardrails?.defaultDeny && norm.executionLimits?.preferLocalLlm) {
            score += 20;
            checks.push("Default-Deny & Local-First SLM 준수");
        }

        const grade = score >= 80 ? "A" : (score >= 55 ? "B" : "C");
        return { score, grade, checks };
    }

    /**
     * [PIPA/GDPR 개인정보 보호] 입력·출력 텍스트 내 민감 PII 및 API 키 마스킹
     */
    static redactPii(text) {
        if (!text || typeof text !== "string") return "";
        return text
            .replace(/\b\d{6}-[1-4]\d{6}\b/g, "******-*******")
            .replace(/\b01[016789]-?\d{3,4}-?\d{4}\b/g, "010-****-****")
            .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "***@***")
            .replace(/\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16})\b/g, "[REDACTED_KEY]");
    }

    /**
     * 의존성 번들러 (Dependency Bundler)
     * 에이전틱 에이전트가 필요로 하는 하위 도구들을 묶고 DFS로 순환 의존(A->B->A) 방지
     */
    static bundleAgentDependencies(agenticManifest, availableToolsMap = {}) {
        if (agenticManifest.type !== AgentType.AGENTIC) {
            throw new Error("의존성 번들링은 AGENTIC 에이전트만 지원합니다.");
        }

        const visiting = new Set([agenticManifest.id]);
        const visited = new Set();
        const detectCycle = (nodeId, pathTrail) => {
            const node = availableToolsMap[nodeId];
            if (!node) return;
            const deps = [
                ...(Array.isArray(node.requiredTools) ? node.requiredTools : []),
                ...(Array.isArray(node.pipelineSteps) ? node.pipelineSteps.map(s => s && s.agentId).filter(Boolean) : [])
            ];
            for (const depId of deps) {
                if (visiting.has(depId)) {
                    throw new Error(`순환 의존성(Circular Dependency) 감지: ${[...pathTrail, depId].join(" -> ")}`);
                }
                if (!visited.has(depId)) {
                    visiting.add(depId);
                    detectCycle(depId, [...pathTrail, depId]);
                    visiting.delete(depId);
                    visited.add(depId);
                }
            }
        };

        const requiredTools = agenticManifest.requiredTools || [];
        const bundledTools = [];
        const missingTools = [];

        for (const toolId of requiredTools) {
            if (toolId === agenticManifest.id) {
                throw new Error(`순환 의존성(Circular Dependency) 감지: ${agenticManifest.id} -> ${toolId}`);
            }
            if (availableToolsMap[toolId]) {
                detectCycle(toolId, [agenticManifest.id, toolId]);
                bundledTools.push(availableToolsMap[toolId]);
            } else {
                missingTools.push(toolId);
            }
        }

        return {
            bundleId: `${agenticManifest.id}-bundle`,
            agent: agenticManifest,
            bundledTools,
            missingTools,
            hasCircularDependency: false,
            isComplete: missingTools.length === 0,
            generatedAt: new Date().toISOString()
        };
    }

    /**
     * 다운로드용 표준 패키지(agent.json) 빌드
     */
    static buildDownloadPackage(manifest, code = "") {
        const inspection = this.inspect(manifest, code);
        if (!inspection.success) {
            throw new Error(`패키징 불가: ${inspection.summary}`);
        }

        const norm = inspection.structure.normalizedManifest;
        const rawCode = code || "";
        const codeHash = sha256Hex(rawCode);
        const packageHash = sha256Hex(JSON.stringify({ id: norm.id, version: norm.version, type: norm.type, codeHash }));
        const defaultModel = norm.executionLimits.preferLocalLlm
            ? "local-slm (Qwen-2.5-3B / Llama-3.2-3B)"
            : "cloud-api (optional fallback)";

        return {
            schemaVersion: "2.2.0",
            packageType: norm.type,
            riskLevel: norm.riskLevel,
            agent: {
                id: norm.id,
                name: norm.name,
                version: norm.version,
                description: norm.description,
                skills: norm.skills,
                capabilities: norm.capabilities,
                slmProfile: norm.slmProfile,
                requiresConfirmation: norm.requiresConfirmation,
                executionLimits: norm.executionLimits,
                guardrails: norm.guardrails,
                agentIdentity: norm.agentIdentity,
                auditPolicy: norm.auditPolicy,
                monitoringPolicy: norm.monitoringPolicy,
                cachePolicy: norm.cachePolicy,
                privacyPolicy: norm.privacyPolicy,
                qualityReport: inspection.qualityReport,
                permissions: norm.permissions,
                compliance: norm.compliance
            },
            toolBinding: norm.type === AgentType.TOOL ? {
                entrypoint: norm.entrypoint,
                inputSchema: norm.inputSchema || { type: "string", description: "작업 지시문" },
                outputSchema: norm.outputSchema || { type: "string", description: "실행 결과" }
            } : null,
            agenticBinding: norm.type === AgentType.AGENTIC ? {
                systemPrompt: norm.prompt,
                requiredTools: norm.requiredTools,
                mcpServers: norm.mcpServers,
                pipelineSteps: norm.pipelineSteps,
                recommendedModel: norm.modelRecommendation || defaultModel,
                executionMode: norm.pipelineSteps ? "sequential-pipeline" : "autonomous-loop"
            } : null,
            integrity: {
                algorithm: "sha256",
                codeHash,
                packageHash
            },
            code: rawCode,
            validatedAt: new Date().toISOString()
        };
    }

    /**
     * [무결성 검증] 다운로드된 표준 패키지(agent.json)의 해시 변조 여부 및 Kill Switch 검사
     */
    static verifyPackageIntegrity(pkg, options = {}) {
        if (!pkg || typeof pkg !== "object" || !pkg.integrity || !pkg.agent) {
            return { valid: false, reason: "패키지 구조 또는 integrity 메타데이터가 누락되었습니다." };
        }
        const expectedCodeHash = sha256Hex(pkg.code || "");
        const killByIdOrMeta = this.checkKillSwitch(pkg.agent.id, pkg.integrity.codeHash || expectedCodeHash, options);
        if (killByIdOrMeta.revoked) {
            return { valid: false, revoked: true, reason: killByIdOrMeta.reason };
        }
        const killByCode = this.checkKillSwitch(pkg.agent.id, expectedCodeHash, options);
        if (killByCode.revoked) {
            return { valid: false, revoked: true, reason: killByCode.reason };
        }
        if (pkg.integrity.codeHash !== expectedCodeHash) {
            return { valid: false, reason: "코드 무결성 해시(codeHash)가 일치하지 않습니다. 변조 위험이 있습니다." };
        }
        const expectedPkgHash = sha256Hex(JSON.stringify({
            id: pkg.agent.id,
            version: pkg.agent.version,
            type: pkg.packageType,
            codeHash: expectedCodeHash
        }));
        if (pkg.integrity.packageHash !== expectedPkgHash) {
            return { valid: false, reason: "패키지 무결성 해시(packageHash)가 일치하지 않습니다." };
        }
        return { valid: true, reason: "SHA-256 무결성 검증 통과" };
    }

    /**
     * [2번 파트 백엔드 연동 브릿지]
     * 검증 통과한 에이전트를 Spring Boot AgentCreateRequest DTO 형식으로 변환
     */
    static toBackendPayload(manifest, code = "", options = {}) {
        const pkg = this.buildDownloadPackage(manifest, code);
        const rawId = String(pkg.agent.id || "").toLowerCase().replace(/-/g, "_").replace(/[^a-z0-9_]/g, "");
        if (!rawId || !/^[a-z0-9_]+$/.test(rawId)) {
            throw new Error(`백엔드 ID 규칙(^[a-z0-9_]+$)으로 변환할 수 없습니다: '${pkg.agent.id}'`);
        }

        const rawVersion = String(pkg.agent.version || "1.0.0").trim();
        const semver = /^\d+\.\d+\.\d+$/.test(rawVersion) ? rawVersion : "1.0.0";
        const agentName = String(pkg.agent.name || rawId).trim().slice(0, 100);
        const description = String(pkg.agent.description || `${agentName} 에이전트`).trim().slice(0, 2000);
        const promptText = String(
            (pkg.agenticBinding && pkg.agenticBinding.systemPrompt) ||
            (manifest && manifest.prompt) ||
            `${agentName} 실행 지침`
        ).trim().slice(0, 10000);

        const payload = {
            id: rawId.slice(0, 64),
            agentName,
            version: semver,
            description,
            prompt: promptText,
            inputSchema: (pkg.toolBinding && pkg.toolBinding.inputSchema) || (manifest && manifest.inputSchema) || { task: "string" },
            outputSchema: (pkg.toolBinding && pkg.toolBinding.outputSchema) || (manifest && manifest.outputSchema) || { result: "string" },
            requiredModel: (pkg.agenticBinding && pkg.agenticBinding.recommendedModel) || (manifest && manifest.requiredModel) || null,
            requiredTools: (pkg.agenticBinding && pkg.agenticBinding.requiredTools) || (Array.isArray(manifest?.requiredTools) ? manifest.requiredTools : []),
            browserSupport: Boolean(manifest?.browserSupport ?? false),
            mcpSupport: Boolean(manifest?.mcpSupport ?? (pkg.packageType === AgentType.TOOL))
        };

        if (options.includeMetadata === true) {
            payload.part3Metadata = {
                schemaVersion: pkg.schemaVersion,
                packageType: pkg.packageType,
                riskLevel: pkg.riskLevel,
                requiresConfirmation: pkg.agent.requiresConfirmation,
                executionLimits: pkg.agent.executionLimits,
                guardrails: pkg.agent.guardrails,
                agentIdentity: pkg.agent.agentIdentity,
                auditPolicy: pkg.agent.auditPolicy,
                monitoringPolicy: pkg.agent.monitoringPolicy,
                cachePolicy: pkg.agent.cachePolicy,
                integrity: pkg.integrity
            };
        }

        return payload;
    }

    /**
     * [1번 파트 웹 프론트엔드 연동 브릿지]
     * 웹화면(app.js readForm() 구조)을 표준 매니페스트로 변환해 3단계 검증 수행
     */
    static inspectAgentHubForm(form = {}, code = "", options = {}) {
        const f = (form && typeof form === "object") ? form : {};
        const reqTools = Array.isArray(f.requiredTools) ? f.requiredTools : [];
        const inferredType = f.type
            ? String(f.type).toUpperCase()
            : (reqTools.length > 0 ? AgentType.AGENTIC : AgentType.TOOL);
        const combinedDescription = [f.summary, f.description]
            .filter(v => typeof v === "string" && v.trim())
            .join("\n");

        const parseSchema = (objVal, textVal) => {
            if (objVal && typeof objVal === "object") return objVal;
            if (typeof textVal === "string" && textVal.trim()) {
                try {
                    return JSON.parse(textVal);
                } catch {
                    return textVal;
                }
            }
            return undefined;
        };

        const manifest = {
            id: f.id,
            agentName: f.name || f.agentName,
            version: f.version,
            description: combinedDescription,
            type: inferredType,
            prompt: f.prompt,
            inputSchema: parseSchema(f.inputSchemaObj, f.inputSchemaText || f.inputSchema),
            outputSchema: parseSchema(f.outputSchemaObj, f.outputSchemaText || f.outputSchema),
            requiredTools: reqTools,
            modelRecommendation: f.requiredModel || undefined,
            browserSupport: Boolean(f.browserSupport),
            mcpSupport: f.mcpSupport !== undefined ? Boolean(f.mcpSupport) : true,
            license: f.license || undefined,
            skills: f.skills
        };

        return this.inspect(manifest, code, options);
    }

    /**
     * [4번 파트 커넥터 agent.json 규격 변환]
     * connector/agent_manager.py validate_agent_json() 10개 필수 필드 + author 규격 반환
     */
    static toConnectorAgentJson(manifest, code = "", options = {}) {
        const base = this.toBackendPayload(manifest, code);
        return {
            ...base,
            author: String(options.author || manifest?.author || "anonymous").slice(0, 100)
        };
    }

    /**
     * [4번 파트 커넥터 연동 브릿지]
     * connector/integrity.py와 호환되는 integrity.json(SHA-256) 생성
     */
    static toIntegrityManifest(filesMap = {}) {
        const files = {};
        const sortedNames = Object.keys(filesMap).sort();
        for (const filename of sortedNames) {
            files[filename] = sha256Hex(filesMap[filename] ?? "");
        }
        return {
            algorithm: "sha256",
            files
        };
    }
}
