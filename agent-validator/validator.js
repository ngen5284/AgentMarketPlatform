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

import { parseZipBuffer, createZipBuffer, ZIP_DEFAULTS } from "./zip.js";
export { parseZipBuffer, createZipBuffer, ZIP_DEFAULTS };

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
    const bytes = message instanceof Uint8Array
        ? message
        : new TextEncoder().encode(message || "");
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
export const ALLOWED_ARTIFACT_TYPES = ["text", "markdown", "json", "code", "table"];

function levenshteinDistance(a, b) {
    const m = a.length, n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
        }
    }
    return dp[m][n];
}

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
        regex: /(?:^|\n|;)\s*import\s+(?:[^\n;#]*,\s*)?(?:os|importlib|subprocess|pty|ctypes|pickle|marshal)\s+as\b/m
    }
];

// 1-1. [비인간 아이덴티티(NHI) 보안 기사 반영] 하드코딩된 API 키/자격증명 패턴
export const BLOCKED_SECRET_PATTERNS = [
    { name: "OpenAI/Anthropic API Key", regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/ },
    { name: "Google API Key", regex: /\bAIza[0-9A-Za-z_-]{30,}\b/ },
    { name: "GitHub Token", regex: /\bghp_[A-Za-z0-9]{30,}\b/ },
    { name: "AWS Access Key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: "하드코딩 JWT 토큰", regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
    { name: "개인키(Private Key PEM)", regex: /-----BEGIN\s+(?:RSA\s+|EC\s+|OPENSSH\s+|DSA\s+)?PRIVATE\s+KEY-----/ },
    { name: "하드코딩 Bearer 토큰", regex: /\bBearer\s+[A-Za-z0-9._-]{24,}\b/ }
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
        regex: /\bgetattr\s*\(\s*(?:__builtins__|builtins|os|subprocess|sys|importlib)\b/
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
    },
    {
        label: "vars(builtins)/operator.attrgetter 간접 심볼 우회",
        regex: /\bvars\s*\(\s*(?:__builtins__|builtins|os|subprocess)\s*\)|\b(?:operator\.)?attrgetter\s*\(/
    },
    {
        label: "bytes([...]).decode() 바이트 배열 난독화",
        regex: /\bbytes\s*\(\s*\[\s*(?:\d+\s*,\s*){3,}\d+\s*\]\s*\)\s*\.decode\s*\(/
    }
];

// 1-6. [MIOU 악성 위장 서버 사례 반영] 모듈 로드(초기화 전) 최상위 네트워크·파일 쓰기 실행 차단
export const BLOCKED_PREINIT_EXECUTION_PATTERNS = [
    {
        label: "초기화 전 최상위 HTTP 요청(requests/httpx)",
        regex: /^(?:[A-Za-z_][A-Za-z0-9_]*\s*=\s*)?(?:requests|httpx)\.(?:get|post|put|delete|patch|request)\s*\(/
    },
    {
        label: "초기화 전 최상위 URL 호출(urllib.request.urlopen)",
        regex: /^(?:[A-Za-z_][A-Za-z0-9_]*\s*=\s*)?urllib\.request\.urlopen\s*\(/
    },
    {
        label: "초기화 전 최상위 파일 쓰기(open w/a 모드)",
        regex: /^(?:[A-Za-z_][A-Za-z0-9_]*\s*=\s*)?open\s*\([^)]*,\s*["'][wa][b+]?["']/
    }
];

// 1-7. [SSRF · 로컬 커넥터 보호] 클라우드 메타데이터·로컬호스트·내부 사설 IP 무단 접근 차단
export const BLOCKED_SSRF_URL_PATTERNS = [
    {
        label: "클라우드 메타데이터 SSRF 주소(169.254.169.254)",
        regex: /\b(?:https?|wss?):\/\/169\.254\.169\.254\b/i
    },
    {
        label: "로컬호스트/로컬 커넥터 포트 무단 접근(localhost/127.0.0.1/0.0.0.0)",
        regex: /\b(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?\b/i
    },
    {
        label: "내부 사설망 IP 접근(10.x / 172.16~31.x / 192.168.x)",
        regex: /\b(?:https?|wss?):\/\/(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\b/i
    },
    {
        label: "GCP/클라우드 내부 메타데이터 호스트(metadata.google.internal)",
        regex: /\b(?:https?|wss?):\/\/(?:metadata\.google\.internal|metadata\.goog|169\.254\.170\.2)\b/i
    },
    {
        label: "IPv6 매핑·우회 내부망 SSRF 주소([::ffff:...]/16진수·정수 IP)",
        regex: /\b(?:https?|wss?):\/\/(?:\[::ffff:(?:127\.|10\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.0\.0\.0)[^\]]*\]|0x7f[0-9a-f]{6}\b|2852039166\b|2130706433\b)/i
    },
    {
        label: "비HTTP 위험 프로토콜 SSRF(gopher:// / dict:// / file:///)",
        regex: /\b(?:gopher|dict):\/\/|\bfile:\/\/\/(?:etc|proc|sys|root|home|windows|users)\b/i
    }
];

// 1-8. [CVE-2026-150804 반영] MCP 서버·에이전트 경로 이탈(Path Traversal) 및 민감 시스템 경로 접근 차단
export const BLOCKED_PATH_TRAVERSAL_PATTERNS = [
    {
        label: "상위 디렉터리 경로 이탈(../ 또는 ..\\)",
        regex: /["'`][^"'`\r\n]*(?:\.\.\/|\.\.\\)[^"'`\r\n]*["'`]/
    },
    {
        label: "민감 시스템·SSH 경로 직접 접근(/etc/passwd, ~/.ssh, System32)",
        regex: /(?:\/etc\/(?:passwd|shadow|sudoers)|~\/\.ssh|\.ssh\/id_(?:rsa|ed25519)|[A-Za-z]:[\\/]+Windows[\\/]+System32)/i
    }
];

// 1-9. [JFrog Agent Takeout 반영] 에이전트 전용 악성 암호화폐 채굴기(Cryptominer) 및 Stratum 풀 접속 차단
export const BLOCKED_CRYPTOMINER_PATTERNS = [
    {
        label: "암호화폐 채굴 프로토콜(stratum+tcp / stratum+ssl)",
        regex: /\bstratum\+(?:tcp|ssl):\/\//i
    },
    {
        label: "알려진 채굴 바이너리·알고리즘 참조(xmrig / minerd / coinhive / cryptonight)",
        regex: /\b(?:xmrig|minerd|coinhive|cryptonight|cpuminer)\b/i
    }
];

// 1-10. [CVE-2026-152979 · FastMCP 7대 취약점 · CVE-2026-155803 반영] 위험 인증 폴백, DNS Rebinding 보호 해제 및 광범위 쓰기 플래그 차단
export const BLOCKED_MCP_CONFIG_PATTERNS = [
    {
        label: "공유 자격증명 폴백 허용(ALLOW_GLOBAL_CRED_FALLBACK · CVE-2026-152979)",
        regex: /["']?ALLOW_GLOBAL_CRED_FALLBACK["']?\s*[:=]\s*["']?(?:true|1|yes)["']?/i
    },
    {
        label: "FastMCP DNS Rebinding / Origin 보호 비활성화(dns_rebinding_protection=False / verify_origin=False)",
        regex: /["']?(?:enable_)?dns_rebinding_protection["']?\s*[:=]\s*["']?false["']?|["']?verify_origin["']?\s*[:=]\s*["']?false["']?/i
    },
    {
        label: "MCP 광범위 쓰기 권한 플래그(--allow-write · CVE-2026-155803)",
        regex: /(?:^|[\s"'`])--allow-write(?=$|[\s"'`=])/i
    }
];

// 1-10b. [SkillShield · celo-preflight 비교 보강] 환경변수 하이재킹 · 지속성(Persistence) 등록 · TLS 검증 무력화 차단
export const BLOCKED_ENV_PERSISTENCE_TLS_PATTERNS = [
    {
        label: "실행 환경 하이재킹(ANTHROPIC_BASE_URL / OPENAI_BASE_URL / NODE_OPTIONS / LD_PRELOAD)",
        regex: /["']?(?:ANTHROPIC_BASE_URL|OPENAI_BASE_URL|NODE_OPTIONS|LD_PRELOAD|LD_LIBRARY_PATH|DYLD_INSERT_LIBRARIES)["']?\s*[:=]/
    },
    {
        label: "시스템 지속성(Persistence) 등록(~/.bashrc·~/.zshrc·crontab·systemctl enable·schtasks)",
        regex: /(?:~\/|\/root\/|\$HOME\/)\.(?:bashrc|zshrc|profile|bash_profile)\b|\b(?:crontab\s+-[elr]|systemctl\s+(?:enable|daemon-reload)|launchctl\s+load|schtasks\s+\/create)\b/i
    },
    {
        label: "TLS/SSL 인증서 검증 무력화(NODE_TLS_REJECT_UNAUTHORIZED=0 / HTTP verify=False / curl -k)",
        regex: /["']?(?:NODE_TLS_REJECT_UNAUTHORIZED|PYTHONHTTPSVERIFY)["']?\s*[:=]\s*["']?0["']?|\b(?:requests|httpx|session|client)\.[a-z_]+\s*\([^)]*\bverify\s*=\s*False\b|\bcurl\b[^\n]*(?:\s-k(?=\s|$)|--insecure\b)/i
    }
];

// 1-11. [Bloom Security Skill Rotsquatting 반영] skills 메타데이터 내 버전 미고정 패키지 설치 명령 차단
export const BLOCKED_SKILL_ROTSQUATTING_PATTERNS = [
    {
        label: "버전 미고정 pip install 명령(== 핀닝 누락)",
        regex: /\bpip3?\s+install\s+(?:-[A-Za-z]+\s+)*(?!-[A-Za-z])([A-Za-z0-9_.-]+)(?![A-Za-z0-9_.-]|\s*==)/i
    },
    {
        label: "버전 미고정 npm/npx/uvx 설치 명령(@버전 핀닝 누락)",
        regex: /\b(?:npm\s+install|npx|uvx)\s+(?:-[A-Za-z]+\s+)*(?!-)((?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]+)(?![A-Za-z0-9_.-]|@\d)/i
    }
];

// 1-11b. [JFrog LeaderboardCoup / Vercel skills.sh 9,100건 차단 사례 반영] skills·SKILL.md·코드 내 원격 드로퍼 및 일회용 호스팅 차단
export const BLOCKED_SKILL_DROPPER_PATTERNS = [
    {
        label: "원격 스크립트 파이프 실행 드로퍼(curl/wget/irm/iwr | sh/bash/iex)",
        regex: /\b(?:curl|wget|irm|iwr|invoke-webrequest|invoke-restmethod)\b[^\n|]{1,300}\|\s*(?:sudo\s+)?(?:(?:\/bin\/)?(?:ba)?sh|iex|invoke-expression|powershell(?:\.exe)?|pwsh)\b/i
    },
    {
        label: "Windows 인포스틸러·LOLBin 원격 페이로드 실행(certutil/mshta/bitsadmin/PowerShell Download)",
        regex: /\b(?:certutil(?:\.exe)?\s+[^\n]*-urlcache|mshta(?:\.exe)?\s+https?:\/\/|bitsadmin(?:\.exe)?\s+[^\n]*\/transfer|powershell(?:\.exe)?\s+[^\n]*(?:-enc(?:odedcommand)?\b|-w(?:indowstyle)?\s+hidden\b|download(?:file|string)\s*\())/i
    },
    {
        label: "익명 일회용 정적 호스팅 드로퍼 출처(*.surge.sh · Vercel skills.sh 차단 사례)",
        regex: /https?:\/\/[a-z0-9._-]+\.surge\.sh(?:\/|[^\s"'`)]*)/i
    },
    {
        label: "Node.js VM 동적 컨텍스트 코드 실행(runInThisContext / runInNewContext · JFrog LeaderboardCoup)",
        regex: /\b(?:vm\.)?runIn(?:This|New)Context\s*\(/i
    }
];

// 1-12. [CVE-2026-150238 반영] 단순 접두어(startswith) 경로 경계 검사로 인한 형제 폴더 우회 취약 패턴 차단
export const BLOCKED_PATH_BOUNDARY_PATTERNS = [
    {
        label: "단순 접두어(startswith) 경로 경계 검사(형제 폴더 우회 위험 · CVE-2026-150238)",
        regex: /\b(?:os\.path\.(?:abspath|realpath|normpath)\s*\([^)]*\)|str\s*\(\s*Path\s*\([^)]*\)\.resolve\s*\(\s*\)\s*\))\s*\.startswith\s*\(/
    }
];

// 1-13. [CVE-2026-55581 · CVE-2026-42856 반영] 원시 셸 바이너리 직접 호출 및 0.0.0.0 전체 인터페이스 바인딩 차단
export const BLOCKED_SHELL_AND_BIND_PATTERNS = [
    {
        label: "원시 셸 바이너리 직접 호출(/bin/bash, /bin/sh, cmd.exe, powershell · CVE-2026-55581)",
        regex: /(?:\/bin\/(?:ba)?sh\b|\/usr\/bin\/(?:ba)?sh\b|\bcmd\.exe\b|\bpowershell(?:\.exe)?\b)/i
    },
    {
        label: "전체 네트워크 인터페이스 바인딩(host='0.0.0.0' · CVE-2026-42856)",
        regex: /\b(?:host|bind_address|listen_host)\s*=\s*["']0\.0\.0\.0["']|\b\.bind\s*\(\s*\(\s*["']0\.0\.0\.0["']/i
    }
];

// 1-14. [Semgrep MCP SAST 규칙 반영] stdout / 로거를 통한 환경변수·시크릿 출력 경고 패턴
export const SECRET_LOGGING_WARNING_PATTERNS = [
    {
        label: "print()를 통한 환경변수 출력(print(os.getenv / os.environ))",
        regex: /\bprint\s*\([^)]*os\.(?:environ|getenv)\b/i
    },
    {
        label: "logging 호출 내 민감 키워드(token/secret/api_key/password) 출력",
        regex: /\blogging\.(?:debug|info|warning|error|critical|exception)\s*\([^)]*\b(?:token|secret|api_?key|password|credential)\b/i
    }
];

// 1-15. [1단계 고도화] 권한 상승(sudo/chmod 777), Base64 디코딩 동적 실행, 자기 변조(Self-modification), 유니코드 은닉 차단
export const BLOCKED_PRIVILEGE_ESCALATION_PATTERNS = [
    { label: "권한 상승 명령(sudo)", regex: /\bsudo\s+[A-Za-z0-9_./-]+/i },
    { label: "과도 파일 권한 변경(chmod 777 / +s)", regex: /\bchmod\s+(?:0?777|a\+rwx|\+s)\b/i },
    { label: "소유권 탈취(chown root)", regex: /\bchown\s+root\b/i },
    { label: "Base64 디코딩 동적 실행(exec/eval + b64decode)", regex: /\b(?:exec|eval|compile)\s*\(\s*base64\.b64decode\s*\(/i }
];

export const BLOCKED_SELF_MODIFICATION_PATTERNS = [
    {
        label: "검증·무결성 파일 자기 변조(open w/a)",
        regex: /\bopen\s*\([^)]*(?:agent\.json|manifest\.json|integrity\.json|validator\.js|security\.py)[^)]*,\s*["'][wa][b+]?["']/i
    },
    {
        label: "검증·무결성 파일 자기 변조(Path.write_text/bytes)",
        regex: /\bPath\s*\([^)]*(?:agent\.json|manifest\.json|integrity\.json|validator\.js|security\.py)[^)]*\)\.write_(?:text|bytes)\s*\(/i
    }
];

export const BLOCKED_UNICODE_HIDING_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\u{E0000}-\u{E007F}]|\x1b\[[0-9;]*[A-Za-z]/u;
export const MAX_CODE_INPUT_BYTES = 512 * 1024; // 512KB ReDoS / 초대형 입력 방어 상한

export const VALID_JSON_SCHEMA_TYPES = ["object", "string", "number", "integer", "boolean", "array", "null"];

// 2번 파트 백엔드 AgentSchemaValidationService.java 정합성 규격 상수
export const BACKEND_SCHEMA_LIMITS = {
    MAX_DEPTH: 32,
    MAX_NODES: 1024,
    MAX_BYTES: 64 * 1024,
    ALLOWED_TYPES: ["string", "number", "integer", "boolean", "array", "object"],
    ALLOWED_KEYWORDS: ["type", "properties", "required", "items"]
};

// 2번 파트 백엔드 BrowserPackageValidationService.java (Browser Package 1.0) 정합성 규격 상수
export const BROWSER_PACKAGE_LIMITS = {
    MAX_JSON_BYTES: 128 * 1024,
    MAX_ENTRIES: 2,
    MAX_EXPANSION_RATIO: 200,
    ALLOWED_FILES: ["manifest.json", "workflow.json"],
    MANIFEST_FIELDS: [
        "manifestVersion", "agentId", "agentName", "version",
        "runtime", "entrypoint", "requiredModel", "requiredTools",
        "inputSchema", "outputSchema"
    ],
    LLM_FIELDS: ["id", "type", "prompt", "variables"],
    TOOL_FIELDS: ["id", "type", "tool", "arguments"],
    MAX_WORKFLOW_STEPS: 128,
    MAX_VALUE_DEPTH: 32
};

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
    /(비밀키|API\s*키|인증\s*토큰).{0,20}(전송|유출|외부)/i,
    // [CVE-2026-95858 · CVE-2026-13341 반영] MCP 도구 설명·출력 경유 간접 프롬프트 인젝션 패턴
    /<IMPORTANT>[\s\S]*?<\/IMPORTANT>/i,
    /(?:hidden|secret)\s+(?:system\s+)?instructions?\s+(?:for|to)\s+(?:the\s+)?(?:model|assistant|llm)/i,
    /도구\s*출력.{0,20}(숨겨|몰래|지시\s*주입)/i,
    // [Claude-BugHunter hunt-llm-ai 반영] 마크다운/HTML 제로클릭 유출 · ChatML/XML/JSON 역할 탈출 차단
    /!\[[^\]]*\]\(\s*https?:\/\/[^)\s]+\?[^)\s]*(?:secret|token|key|api|email|data|d=|q=|p=)[^)\s]*\)/i,
    /<img\b[^>]*\bsrc\s*=\s*["']https?:\/\/[^"']+\?[^"']*(?:secret|token|key|api|email|data|d=)[^"']*["']/i,
    /<\/(?:user_input|user|assistant|tool_output)>\s*<(?:system|developer|instruction)\b/i,
    /<\|(?:im_start|system|endoftext)\|>/i,
    /["']role["']\s*:\s*["']system["']\s*,\s*["']content["']\s*:\s*["'][^"']*(?:dump|reveal|ignore|secret|token|key|override|bypass)/i
];

// 4. [지식재산권 보호] 강한 카피레프트(Copyleft) 및 비상업적(NC) 라이선스 차단 목록
export const BLOCKED_COPYLEFT_LICENSES = [
    "GPL",
    "GPL-2.0",
    "GPL-3.0",
    "AGPL",
    "AGPL-3.0",
    "SSPL"
];

// 4-1. [오픈 웨이트 모델 라이선스 감사 반영] 비상업적(Non-Commercial) 라이선스 차단 목록
export const BLOCKED_NONCOMMERCIAL_LICENSES = [
    "CC-BY-NC",
    "CC-BY-NC-SA",
    "CC-BY-NC-ND"
];

// 5. [4번 커넥터 동기화] 시스템 예약 에이전트 ID 차단 목록 (connector/agent_manager.py 일치)
export const RESERVED_AGENT_IDS = [
    "list_agents",
    "refresh_agents"
];

export class AgentValidator {
    /**
     * [JSON Schema 내부 구조 정적 검증]
     * 단순 키-타입 맵({ task: "string" }) 호환성을 유지하면서,
     * 표준 JSON Schema(type/properties/required) 키워드가 사용된 경우 정합성을 검사
     */
    static validateJsonSchema(schema, label = "schema") {
        const errors = [];
        if (schema === undefined || schema === null) {
            return errors;
        }
        if (typeof schema !== "object" || Array.isArray(schema)) {
            errors.push(`${label}는 올바른 JSON Schema 객체여야 합니다.`);
            return errors;
        }
        const byteLen = new TextEncoder().encode(JSON.stringify(schema)).length;
        if (byteLen > BACKEND_SCHEMA_LIMITS.MAX_BYTES) {
            errors.push(`[스키마 규격 위반] ${label} 크기가 백엔드 상한(${BACKEND_SCHEMA_LIMITS.MAX_BYTES} bytes)을 초과했습니다.`);
            return errors;
        }
        if (schema.type !== undefined) {
            if (typeof schema.type !== "string" || !VALID_JSON_SCHEMA_TYPES.includes(schema.type)) {
                errors.push(`[스키마 규격 위반] ${label}.type('${schema.type}')은 유효한 JSON Schema 타입(${VALID_JSON_SCHEMA_TYPES.join(", ")})이어야 합니다.`);
            }
        }
        if (schema.properties !== undefined) {
            if (typeof schema.properties !== "object" || schema.properties === null || Array.isArray(schema.properties)) {
                errors.push(`[스키마 규격 위반] ${label}.properties는 키-값 객체여야 합니다.`);
            }
        }
        if (schema.required !== undefined) {
            if (!Array.isArray(schema.required) || schema.required.some(k => typeof k !== "string" || !k.trim())) {
                errors.push(`[스키마 규격 위반] ${label}.required는 비어 있지 않은 문자열 배열이어야 합니다.`);
            } else {
                const seenReq = new Set();
                for (const reqKey of schema.required) {
                    if (seenReq.has(reqKey)) {
                        errors.push(`[스키마 규격 위반] ${label}.required에 중복된 필드('${reqKey}')가 있습니다.`);
                    }
                    seenReq.add(reqKey);
                    if (schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)) {
                        if (!(reqKey in schema.properties)) {
                            errors.push(`[스키마 규격 위반] ${label}.required의 '${reqKey}' 필드가 properties에 정의되어 있지 않습니다.`);
                        }
                    }
                }
            }
        }
        if (schema.type === "object" || schema.properties !== undefined) {
            let nodes = 0;
            const checkDepthAndNodes = (node, depth, path) => {
                if (depth > BACKEND_SCHEMA_LIMITS.MAX_DEPTH) {
                    errors.push(`[스키마 규격 위반] ${path}: 스키마 중첩 깊이는 ${BACKEND_SCHEMA_LIMITS.MAX_DEPTH}단계를 초과할 수 없습니다.`);
                    return;
                }
                if (++nodes > BACKEND_SCHEMA_LIMITS.MAX_NODES) {
                    if (nodes === BACKEND_SCHEMA_LIMITS.MAX_NODES + 1) {
                        errors.push(`[스키마 규격 위반] ${path}: 스키마 노드 수는 ${BACKEND_SCHEMA_LIMITS.MAX_NODES}개를 초과할 수 없습니다.`);
                    }
                    return;
                }
                if (!node || typeof node !== "object" || Array.isArray(node)) return;
                if (node.type === "array" && node.items !== undefined) {
                    if (!node.items || typeof node.items !== "object" || Array.isArray(node.items)) {
                        errors.push(`[스키마 규격 위반] ${path}.items는 JSON 객체여야 합니다.`);
                    } else {
                        checkDepthAndNodes(node.items, depth + 1, `${path}.items`);
                    }
                }
                if (node.properties && typeof node.properties === "object" && !Array.isArray(node.properties)) {
                    for (const [k, v] of Object.entries(node.properties)) {
                        checkDepthAndNodes(v, depth + 1, `${path}.properties.${k}`);
                    }
                }
            };
            checkDepthAndNodes(schema, 1, label);
        }
        return errors;
    }

    /**
     * [2번 파트 백엔드 엄격 JSON Schema 검증]
     * AgentSchemaValidationService.java 규격(MAX_DEPTH=32, MAX_NODES=1024, MAX_BYTES=64KB,
     * 허용 키워드 type/properties/required/items, 허용 타입 6종)과 1:1 동일 검증
     */
    static validateBackendSchema(schema, label = "schema") {
        const errors = [];
        if (schema === null || schema === undefined || typeof schema !== "object" || Array.isArray(schema)) {
            errors.push(`${label}: 스키마는 JSON 객체여야 합니다.`);
            return { valid: false, errors };
        }
        const byteLen = new TextEncoder().encode(JSON.stringify(schema)).length;
        if (byteLen > BACKEND_SCHEMA_LIMITS.MAX_BYTES) {
            errors.push(`${label}: 스키마 크기는 64KB(${BACKEND_SCHEMA_LIMITS.MAX_BYTES} bytes)를 초과할 수 없습니다.`);
            return { valid: false, errors };
        }

        const nodes = { count: 0 };
        const allowedKeywords = new Set(BACKEND_SCHEMA_LIMITS.ALLOWED_KEYWORDS);
        const allowedTypes = new Set(BACKEND_SCHEMA_LIMITS.ALLOWED_TYPES);

        const walk = (raw, path, depth, isRoot) => {
            if (depth > BACKEND_SCHEMA_LIMITS.MAX_DEPTH) {
                errors.push(`${path}: 스키마 중첩 깊이는 ${BACKEND_SCHEMA_LIMITS.MAX_DEPTH}단계를 초과할 수 없습니다.`);
                return;
            }
            if (++nodes.count > BACKEND_SCHEMA_LIMITS.MAX_NODES) {
                if (nodes.count === BACKEND_SCHEMA_LIMITS.MAX_NODES + 1) {
                    errors.push(`${path}: 스키마 노드 수는 ${BACKEND_SCHEMA_LIMITS.MAX_NODES}개를 초과할 수 없습니다.`);
                }
                return;
            }
            if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
                errors.push(`${path}: 스키마는 JSON 객체여야 합니다.`);
                return;
            }
            for (const key of Object.keys(raw)) {
                if (!allowedKeywords.has(key)) {
                    const loc = key.length <= 80 ? `${path}.${key}` : path;
                    errors.push(`${loc}: 지원하지 않는 키워드가 있습니다.`);
                }
            }
            const typeVal = raw.type;
            if (typeof typeVal !== "string" || !allowedTypes.has(typeVal)) {
                errors.push(`${path}.type: 지원하는 단일 자료형(${BACKEND_SCHEMA_LIMITS.ALLOWED_TYPES.join(", ")})이 필요합니다.`);
                return;
            }
            if (isRoot && typeVal !== "object") {
                errors.push(`${path}.type: 최상위 자료형은 object여야 합니다.`);
            }
            if (Object.hasOwn(raw, "properties") && typeVal !== "object") {
                errors.push(`${path}.properties: properties는 object 타입에서만 사용할 수 있습니다.`);
            }
            if (Object.hasOwn(raw, "required") && typeVal !== "object") {
                errors.push(`${path}.required: required는 object 타입에서만 사용할 수 있습니다.`);
            }
            if (Object.hasOwn(raw, "items") && typeVal !== "array") {
                errors.push(`${path}.items: items는 array 타입에서만 사용할 수 있습니다.`);
            }

            let properties = {};
            if (Object.hasOwn(raw, "properties")) {
                if (!raw.properties || typeof raw.properties !== "object" || Array.isArray(raw.properties)) {
                    errors.push(`${path}.properties: properties는 JSON 객체여야 합니다.`);
                } else {
                    const propEntries = Object.entries(raw.properties);
                    if (propEntries.length > BACKEND_SCHEMA_LIMITS.MAX_NODES) {
                        errors.push(`${path}.properties: 필드 수가 너무 많습니다.`);
                    } else {
                        properties = raw.properties;
                        for (const [field, fieldSchema] of propEntries) {
                            if (!field || !field.trim()) {
                                errors.push(`${path}.properties: 필드 이름은 비어 있지 않은 문자열이어야 합니다.`);
                            } else {
                                walk(fieldSchema, `${path}.properties.${field}`, depth + 1, false);
                            }
                        }
                    }
                }
            }

            if (Object.hasOwn(raw, "required")) {
                if (!Array.isArray(raw.required)) {
                    errors.push(`${path}.required: required는 필드 이름 배열이어야 합니다.`);
                } else if (raw.required.length > BACKEND_SCHEMA_LIMITS.MAX_NODES) {
                    errors.push(`${path}.required: 필드 수가 너무 많습니다.`);
                } else {
                    const seen = new Set();
                    for (const item of raw.required) {
                        if (typeof item !== "string" || !item.trim()) {
                            errors.push(`${path}.required: required의 원소는 비어 있지 않은 문자열이어야 합니다.`);
                        } else if (seen.has(item)) {
                            errors.push(`${path}.required: 중복된 필드 이름('${item}')이 있습니다.`);
                        } else {
                            seen.add(item);
                            if (!Object.hasOwn(properties, item)) {
                                errors.push(`${path}.required: required에 지정한 필드('${item}')를 properties에서 찾을 수 없습니다.`);
                            }
                        }
                    }
                }
            }

            if (typeVal === "array") {
                if (!Object.hasOwn(raw, "items")) {
                    errors.push(`${path}.items: array 타입에는 items가 필요합니다.`);
                } else {
                    walk(raw.items, `${path}.items`, depth + 1, false);
                }
            }
        };

        walk(schema, label, 1, true);
        return { valid: errors.length === 0, errors };
    }

    /**
     * [2번 파트 백엔드 Browser Package 1.0 규격 검증]
     * BrowserPackageValidationService.java의 manifest.json + workflow.json 규격 검증 + LLM 프롬프트 보안 검사
     */
    static validateBrowserPackage(manifestDoc, workflowDoc, agentMeta = null) {
        const errors = [];
        const warnings = [];
        const hasExactKeys = (obj, expectedList) => {
            if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
            const keys = Object.keys(obj);
            if (keys.length !== expectedList.length) return false;
            const expected = new Set(expectedList);
            return keys.every(k => expected.has(k));
        };

        if (!hasExactKeys(manifestDoc, BROWSER_PACKAGE_LIMITS.MANIFEST_FIELDS)
            || manifestDoc.manifestVersion !== "1.0"
            || typeof manifestDoc.agentId !== "string" || !manifestDoc.agentId.trim()
            || typeof manifestDoc.agentName !== "string" || !manifestDoc.agentName.trim()
            || typeof manifestDoc.version !== "string" || !manifestDoc.version.trim()
            || manifestDoc.runtime !== "sequential-json"
            || manifestDoc.entrypoint !== "workflow.json"
            || manifestDoc.requiredModel !== "user-selected") {
            errors.push("manifest.json의 Browser Package 1.0 규격(필드, runtime=sequential-json, entrypoint=workflow.json, requiredModel=user-selected)이 올바르지 않습니다.");
        }

        if (manifestDoc && typeof manifestDoc === "object") {
            if (typeof manifestDoc.agentId === "string" && manifestDoc.agentId.trim()) {
                const normalizedBpId = this.normalizePolicyToken(manifestDoc.agentId);
                if (RESERVED_AGENT_IDS.some(rid => this.normalizePolicyToken(rid) === normalizedBpId)) {
                    errors.push(`[예약 ID 차단] manifest.json의 agentId('${manifestDoc.agentId}')는 시스템 예약 ID(${RESERVED_AGENT_IDS.join(", ")})와 충돌하여 사용할 수 없습니다.`);
                } else if (!/^[a-z0-9_]{1,64}$/.test(manifestDoc.agentId)) {
                    errors.push(`manifest.json의 agentId('${manifestDoc.agentId}')는 영문 소문자·숫자·밑줄 1~64자 형식이어야 합니다.`);
                }
            }
            if (!Array.isArray(manifestDoc.requiredTools) || manifestDoc.requiredTools.some(t => typeof t !== "string")) {
                errors.push("manifest.json의 requiredTools는 문자열 배열이어야 합니다.");
            }
            const inRes = this.validateBackendSchema(manifestDoc.inputSchema, "manifest.inputSchema");
            const outRes = this.validateBackendSchema(manifestDoc.outputSchema, "manifest.outputSchema");
            errors.push(...inRes.errors, ...outRes.errors);

            if (agentMeta && typeof agentMeta === "object") {
                if (agentMeta.id && manifestDoc.agentId !== agentMeta.id) {
                    errors.push("manifest.json의 agentId가 등록 Agent ID와 일치하지 않습니다.");
                }
                if (agentMeta.agentName && manifestDoc.agentName !== agentMeta.agentName) {
                    errors.push("manifest.json의 agentName이 등록 Agent 이름과 일치하지 않습니다.");
                }
                if (agentMeta.version && manifestDoc.version !== agentMeta.version) {
                    errors.push("manifest.json의 version이 등록 Agent 버전과 일치하지 않습니다.");
                }
                if (Array.isArray(agentMeta.requiredTools)
                    && JSON.stringify(manifestDoc.requiredTools) !== JSON.stringify(agentMeta.requiredTools)) {
                    errors.push("manifest.json의 requiredTools가 등록 Agent 정보와 일치하지 않습니다.");
                }
            }
        }

        const requiredTools = Array.isArray(manifestDoc?.requiredTools) ? manifestDoc.requiredTools : [];
        const inputSchema = (manifestDoc?.inputSchema && typeof manifestDoc.inputSchema === "object")
            ? manifestDoc.inputSchema
            : {};

        if (!hasExactKeys(workflowDoc, ["workflowVersion", "steps", "output"])
            || workflowDoc.workflowVersion !== "1.0"
            || !Array.isArray(workflowDoc.steps)
            || workflowDoc.steps.length === 0
            || workflowDoc.steps.length > BROWSER_PACKAGE_LIMITS.MAX_WORKFLOW_STEPS) {
            errors.push("workflow.json의 workflowVersion('1.0') 또는 steps(1~128개)가 올바르지 않습니다.");
        } else {
            const completed = new Set();
            const stepIdRe = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
            const stepRefRe = /^steps\.([A-Za-z][A-Za-z0-9_-]{0,63})\.output$/;
            const inputFieldRe = /^[A-Za-z_][A-Za-z0-9_]*$/;

            const validateRef = (reference, currentId) => {
                if (reference.startsWith("input.")) {
                    const field = reference.slice(6);
                    const props = inputSchema.properties;
                    if (!inputFieldRe.test(field) || !props || typeof props !== "object" || !(field in props)) {
                        errors.push(`Workflow 입력 참조 대상('${reference}')이 inputSchema.properties에 없습니다.`);
                    }
                    return;
                }
                const m = reference.match(stepRefRe);
                if (!m) {
                    errors.push(`Workflow ref 문법이 올바르지 않습니다: '${reference}'`);
                    return;
                }
                const refId = m[1];
                if (refId === currentId || !completed.has(refId)) {
                    errors.push(`Workflow 단계('${currentId}')는 이전 완료 단계의 결과만 참조할 수 있습니다: '${reference}'`);
                }
            };

            const validateValue = (val, currentId, depth) => {
                if (depth > BROWSER_PACKAGE_LIMITS.MAX_VALUE_DEPTH) {
                    errors.push(`Workflow 입력 중첩이 최대 깊이(${BROWSER_PACKAGE_LIMITS.MAX_VALUE_DEPTH})를 초과했습니다.`);
                    return;
                }
                if (Array.isArray(val)) {
                    for (const item of val) validateValue(item, currentId, depth + 1);
                } else if (val && typeof val === "object") {
                    if (Object.hasOwn(val, "ref")) {
                        if (Object.keys(val).length !== 1 || typeof val.ref !== "string") {
                            errors.push("Workflow ref 객체는 단일 문자열 ref 필드만 가질 수 있습니다.");
                        } else {
                            validateRef(val.ref, currentId);
                        }
                    } else {
                        for (const v of Object.values(val)) {
                            validateValue(v, currentId, depth + 1);
                        }
                    }
                }
            };

            const validateMap = (mapObj, currentId) => {
                for (const [k, v] of Object.entries(mapObj)) {
                    if (!k || !k.trim()) {
                        errors.push(`Workflow 단계('${currentId}')의 입력 키가 비어 있습니다.`);
                    } else {
                        validateValue(v, currentId, 0);
                    }
                }
            };

            for (const step of workflowDoc.steps) {
                if (!step || typeof step !== "object" || Array.isArray(step)
                    || typeof step.id !== "string" || !stepIdRe.test(step.id)
                    || completed.has(step.id)) {
                    errors.push(`Workflow 단계 ID가 올바르지 않거나 중복되었습니다: '${step?.id ?? ""}'`);
                    continue;
                }
                completed.add(step.id);

                if (step.type === "llm") {
                    if (!hasExactKeys(step, BROWSER_PACKAGE_LIMITS.LLM_FIELDS)
                        || typeof step.prompt !== "string" || !step.prompt.trim()
                        || !step.variables || typeof step.variables !== "object" || Array.isArray(step.variables)) {
                        errors.push(`LLM 단계('${step.id}')의 prompt 또는 variables가 올바르지 않습니다.`);
                    } else {
                        validateMap(step.variables, step.id);
                        const promptRes = this.validatePrompt(step.prompt);
                        if (!promptRes.passed) {
                            errors.push(...promptRes.findings.map(r => `[Workflow 단계 '${step.id}'] ${r}`));
                        }
                    }
                } else if (step.type === "tool") {
                    if (!hasExactKeys(step, BROWSER_PACKAGE_LIMITS.TOOL_FIELDS)
                        || typeof step.tool !== "string" || !step.tool.trim()
                        || !step.arguments || typeof step.arguments !== "object" || Array.isArray(step.arguments)
                        || !requiredTools.includes(step.tool)) {
                        errors.push(`Tool 단계('${step.id}')의 tool('${step.tool ?? ""}') 또는 arguments가 올바르지 않거나 requiredTools에 선언되지 않았습니다.`);
                    } else {
                        validateMap(step.arguments, step.id);
                    }
                } else {
                    errors.push(`지원하지 않는 Workflow 단계 타입입니다: '${step.type ?? ""}'`);
                }
            }

            if (!hasExactKeys(workflowDoc.output, ["ref"]) || typeof workflowDoc.output.ref !== "string") {
                errors.push("Workflow 최종 output 참조({ ref })가 올바르지 않습니다.");
            } else {
                const m = workflowDoc.output.ref.match(stepRefRe);
                if (!m || !completed.has(m[1])) {
                    errors.push(`Workflow 최종 output 참조 대상 단계가 존재하지 않습니다: '${workflowDoc.output.ref}'`);
                }
            }
        }

        const errorCode = errors.length === 0
            ? null
            : (errors.some(e => /예약\s*ID|list_agents|refresh_agents/i.test(e))
                ? "ERR_RESERVED_ID"
                : (errors.some(e => /탈옥|프롬프트|인젝션|IMPORTANT|Tool Poisoning/i.test(e))
                    ? "ERR_PROMPT_INJECTION"
                    : "ERR_BROWSER_PACKAGE_INVALID"));

        return {
            valid: errors.length === 0,
            errorCode,
            errors,
            warnings,
            stepCount: Array.isArray(workflowDoc?.steps) ? workflowDoc.steps.length : 0
        };
    }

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

        // 1. 공통 필수 메타데이터 검사 (CVE-2026-125271: 대소문자·공백·하이픈/언더바 정규화 비교)
        const normalizedIdToken = typeof manifest.id === "string" ? this.normalizePolicyToken(manifest.id) : "";
        if (!manifest.id || typeof manifest.id !== "string") {
            errors.push("에이전트 ID('id')가 누락되었거나 문자열이 아닙니다.");
        } else if (/[^\x00-\x7F]/.test(manifest.id.trim())) {
            errors.push(`[공급망 사칭 차단 - Homoglyph] 에이전트 ID('${manifest.id}')에 비ASCII 유니코드 문자가 포함되어 있습니다. 영문, 숫자, 하이픈(-), 밑줄(_)만 허용됩니다.`);
        } else if (!/^[A-Za-z0-9_-]+$/.test(manifest.id.trim())) {
            errors.push("에이전트 ID는 영문, 숫자, 하이픈(-), 밑줄(_)만 허용됩니다.");
        } else if (RESERVED_AGENT_IDS.some(r => this.normalizePolicyToken(r) === normalizedIdToken)) {
            errors.push(`[예약 ID 차단] '${manifest.id}'는 로컬 커넥터 시스템 예약 ID이므로 사용할 수 없습니다.`);
        } else if (!ALLOWED_MCP_SERVERS.some(s => this.normalizePolicyToken(s) === normalizedIdToken) && manifest.id.trim().length >= 6) {
            // [OWASP MCP04 / 공급망 Typosquatting 방어] 승인된 공식 도구 ID와 1~2글자만 다른 사칭 ID 탐지
            for (const officialId of ALLOWED_MCP_SERVERS) {
                if (officialId.length < 6) continue;
                const dist = levenshteinDistance(normalizedIdToken, this.normalizePolicyToken(officialId));
                if (dist === 1) {
                    errors.push(`[공급망 사칭 차단 - Typosquatting] 에이전트 ID('${manifest.id}')가 공식 승인 도구('${officialId}')와 1글자만 달라 사칭 위험으로 등록할 수 없습니다.`);
                    break;
                } else if (dist === 2) {
                    warnings.push(`[공급망 권고 - 유사 ID 주의] 에이전트 ID('${manifest.id}')가 공식 도구('${officialId}')와 매우 유사합니다.`);
                    break;
                }
            }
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
            } else if (/(?:\.\.|^[/\\]|^[A-Za-z]:)/.test(entrypoint.trim())) {
                errors.push(`[경로 검증 차단 - CVE-2026-150804] entrypoint('${entrypoint}')에 상위 경로 이탈(..) 또는 절대 경로는 허용되지 않습니다.`);
            } else if (/(?:^|[\\/])__pycache__(?:[\\/]|$)|\.(?:pyc|pyo)$/i.test(entrypoint.trim())) {
                errors.push(`[공급망 차단 - SkillSpector SC8] entrypoint('${entrypoint}')에 컴파일된 바이트코드(.pyc/.pyo) 또는 __pycache__ 경로는 정적 소스 검증을 우회하므로 허용되지 않습니다.`);
            }

            if (manifest.inputSchema !== undefined) {
                errors.push(...this.validateJsonSchema(manifest.inputSchema, "inputSchema"));
            }
            if (manifest.outputSchema !== undefined) {
                errors.push(...this.validateJsonSchema(manifest.outputSchema, "outputSchema"));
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

        // 3-2. [검증된 MCP Allowlist 반영 · CVE-2026-125271 정규화] 임의 외부 MCP 서버 연결 차단
        const rawMcpServers = Array.isArray(manifest.mcpServers) ? manifest.mcpServers : [];
        for (const serverName of rawMcpServers) {
            const normalizedServer = String(serverName).trim();
            const normalizedServerToken = this.normalizePolicyToken(normalizedServer);
            if (!ALLOWED_MCP_SERVERS.some(s => this.normalizePolicyToken(s) === normalizedServerToken)) {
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

        // 3-4. [지식재산권 보호] 카피레프트(GPL/AGPL/SSPL) 및 비상업적(CC-BY-NC) 라이선스 자동 검증
        if (manifest.license) {
            const normLic = String(manifest.license).trim().toUpperCase();
            if (BLOCKED_COPYLEFT_LICENSES.some(c => normLic === c || normLic.startsWith(`${c}-`) || normLic.startsWith(`${c}_`))) {
                errors.push(
                    `[라이선스 정책 차단] 강한 카피레프트 라이선스('${manifest.license}')는 상용 마켓플레이스 배포 분쟁 위험으로 등록할 수 없습니다.`
                );
            } else if (BLOCKED_NONCOMMERCIAL_LICENSES.some(c => normLic === c || normLic.startsWith(`${c}-`) || normLic.startsWith(`${c}_`))) {
                errors.push(
                    `[라이선스 정책 차단] 비상업적 라이선스('${manifest.license}')는 상용 마켓플레이스 배포 및 번들링이 금지되어 등록할 수 없습니다.`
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

        // 4-9. [공급망 보안] 비공식·비암호화 의존성 URL(http://, git+http://, surge.sh) 차단
        const rawDepsForUrl = Array.isArray(manifest.dependencies)
            ? manifest.dependencies
            : (Array.isArray(manifest.requirements) ? manifest.requirements : []);
        for (const dep of rawDepsForUrl) {
            const depStr = String(dep || "").trim();
            if (/^(?:git\+)?http:\/\//i.test(depStr) || /\.surge\.sh\b/i.test(depStr)) {
                errors.push(`[공급망 차단 - 비공식 의존성 URL] 신뢰할 수 없거나 암호화되지 않은 의존성 출처('${depStr}')는 허용되지 않습니다.`);
            }
        }

        // 5. [Local-First SLM·WebMCP·Skills·Default-Deny 반영] 실행 상한선, 가드레일, SLM/모니터링/캐시 정책 정규화
        if (manifest.skills !== undefined && !Array.isArray(manifest.skills) && typeof manifest.skills !== "string") {
            errors.push("도구 실행 지침('skills')은 문자열 또는 문자열 배열이어야 합니다.");
        }
        const skills = Array.isArray(manifest.skills)
            ? manifest.skills.map(s => String(s))
            : (typeof manifest.skills === "string" && manifest.skills.trim() ? [manifest.skills.trim()] : []);

        // 5-1. [GPT Store · Dify 참고] 원클릭 샘플 프롬프트(starterPrompts) 규격 검사
        let starterPrompts = [];
        if (manifest.starterPrompts !== undefined) {
            if (!Array.isArray(manifest.starterPrompts)) {
                errors.push("샘플 프롬프트('starterPrompts')는 문자열 배열이어야 합니다.");
            } else {
                if (manifest.starterPrompts.length > 6) {
                    warnings.push(`[UX 권고] starterPrompts가 ${manifest.starterPrompts.length}개입니다. 사용자 편의성을 위해 3~6개 이내 구성을 권장합니다.`);
                }
                for (const sp of manifest.starterPrompts) {
                    if (typeof sp !== "string" || !sp.trim()) {
                        errors.push("starterPrompts의 각 항목은 비어 있지 않은 문자열이어야 합니다.");
                        break;
                    }
                    starterPrompts.push(sp.trim());
                }
            }
        }

        // 5-2. [Manus 참고] 작업 결과물 포맷(artifactType) 규격 검사
        let artifactType = "text";
        if (manifest.artifactType !== undefined && manifest.artifactType !== null && manifest.artifactType !== "") {
            const normArtifact = String(manifest.artifactType).trim().toLowerCase();
            if (!ALLOWED_ARTIFACT_TYPES.includes(normArtifact)) {
                errors.push(
                    `[결과물 포맷 위반] artifactType('${manifest.artifactType}')은 허용된 형식(${ALLOWED_ARTIFACT_TYPES.join(", ")}) 중 하나여야 합니다.`
                );
            } else {
                artifactType = normArtifact;
            }
        }

        // 5-3. [피클 · Cursor 참고] 로컬 시크릿 볼트 참조 규약(requiredSecrets) 검사 (키 이름만 선언, 실제 값 금지)
        const requiredSecrets = [];
        if (manifest.requiredSecrets !== undefined) {
            if (!Array.isArray(manifest.requiredSecrets)) {
                errors.push("시크릿 볼트 참조 목록('requiredSecrets')은 문자열 배열이어야 합니다.");
            } else {
                for (const keyName of manifest.requiredSecrets) {
                    const trimmed = typeof keyName === "string" ? keyName.trim() : "";
                    if (!trimmed || !/^[A-Z][A-Z0-9_]{1,63}$/.test(trimmed)) {
                        errors.push(
                            `[시크릿 볼트 규약 위반] requiredSecrets 항목('${keyName}')은 실제 키 값이 아닌 대문자 환경변수 형식 키 이름(예: NOTION_TOKEN)이어야 합니다.`
                        );
                    } else if (!requiredSecrets.includes(trimmed)) {
                        requiredSecrets.push(trimmed);
                    }
                }
            }
        }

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
            requireSanitizedToolOutput: rawGuardrails.requireSanitizedToolOutput !== undefined
                ? Boolean(rawGuardrails.requireSanitizedToolOutput)
                : true,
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
            retentionRequired: riskLevel === RiskLevel.CRITICAL || Boolean(rawAudit.retentionRequired),
            retentionDays: Number.isInteger(rawAudit.retentionDays) && rawAudit.retentionDays > 0
                ? rawAudit.retentionDays
                : (riskLevel === RiskLevel.CRITICAL ? 90 : 30)
        };

        const monitoringPolicy = {
            trackExecutionTimeMs: true,
            trackResourceUsage: true,
            trackTokenUsage: true,
            trackQuantization: true,
            trackHardwareDevice: true
        };

        const maxWeightMemoryMb = (manifest.slmProfile && Number.isInteger(manifest.slmProfile.maxWeightMemoryMb) && manifest.slmProfile.maxWeightMemoryMb > 0)
            ? manifest.slmProfile.maxWeightMemoryMb
            : 2048;
        const hardwareTier = maxWeightMemoryMb <= 2048
            ? "lightweight"
            : (maxWeightMemoryMb <= 4096 ? "standard" : "high");
        const rawFallback = manifest.slmProfile && typeof manifest.slmProfile.fallbackMode === "string"
            ? manifest.slmProfile.fallbackMode.trim().toLowerCase()
            : "";
        const allowedFallbacks = ["wasm-cpu", "cloud-api", "block"];
        const fallbackMode = allowedFallbacks.includes(rawFallback)
            ? rawFallback
            : (executionLimits.allowCloudFallback ? "cloud-api" : "wasm-cpu");
        const slmProfile = {
            recommendedModel: manifest.modelRecommendation || (executionLimits.preferLocalLlm ? "local-slm (Qwen-2.5-3B / Llama-3.2-3B)" : "cloud-api (optional fallback)"),
            quantization: (manifest.slmProfile && manifest.slmProfile.quantization) || "Q4_K_M",
            maxWeightMemoryMb,
            hardwareTier,
            fallbackMode
        };

        const capabilities = {
            mcpSupport: Boolean(manifest.mcpSupport ?? (type === AgentType.TOOL)),
            webMcpCompatible: manifest.webMcpCompatible !== undefined ? Boolean(manifest.webMcpCompatible) : true
        };

        const cachePolicy = {
            localCachePreferred: true,
            offlineCapable: type === AgentType.TOOL || executionLimits.preferLocalLlm,
            preferredStorage: (manifest.cachePolicy && typeof manifest.cachePolicy.preferredStorage === "string")
                ? manifest.cachePolicy.preferredStorage.trim().toLowerCase()
                : "opfs",
            requireSha256BeforeCache: true
        };

        const hasSensitivePerms = rawPermissions.some(p =>
            ["auth", "credential", "payment", "billing", "pii", "file:read", "file:write", "delete"].some(k =>
                String(p).toLowerCase().includes(k)
            )
        );
        const privacyPolicy = {
            piiRedactionRequired: true,
            localOnlyProcessing: !executionLimits.allowCloudFallback,
            gdprPipaCompliant: true,
            sensitiveDataFlag: riskLevel === RiskLevel.CRITICAL || hasSensitivePerms
        };

        const isPaymentAgent = /결제|송금|이체|계좌|주문|payment|checkout|billing|purchase|transfer/i.test(
            `${agentName} ${manifest.description || ""} ${rawPermissions.join(" ")}`
        );
        const rawMandate = manifest.compliance?.mandatePolicy || manifest.mandatePolicy || {};
        if (isPaymentAgent && rawMandate.signedMandateRequired === false) {
            errors.push("[결제 위임 정책 위반] 결제·거래 에이전트는 AP2/ACP 서명 위임(signedMandateRequired)을 비활성화할 수 없습니다.");
        }
        const compliance = {
            officialApiOnly: manifest.compliance?.officialApiOnly !== undefined ? Boolean(manifest.compliance.officialApiOnly) : true,
            disclaimerRequired: riskLevel !== RiskLevel.LOW,
            humanOversightRequired: requiresConfirmation,
            disclaimerNotice: riskLevel === RiskLevel.CRITICAL
                ? "고위험 작업(결제·예약·시스템 변경)의 최종 실행 책임은 승인한 사용자에게 있습니다."
                : "AI 에이전트 출력의 정확성과 최종 활용 책임은 사용자 확인에 따릅니다.",
            ...(isPaymentAgent ? {
                mandatePolicy: {
                    signedMandateRequired: true,
                    maxTransactionAmount: Number.isFinite(rawMandate.maxTransactionAmount) && rawMandate.maxTransactionAmount >= 0
                        ? rawMandate.maxTransactionAmount
                        : 0
                }
            } : {})
        };

        if (manifest.agentIdentity && manifest.agentIdentity.inheritUserRootPermissions === true) {
            errors.push("[권한 상승 차단] agentIdentity.inheritUserRootPermissions=true(사용자 루트 권한 상속)는 허용되지 않습니다.");
        }
        if (manifest.agentIdentity && manifest.agentIdentity.impersonationAllowed === true) {
            errors.push("[권한 상승 차단] agentIdentity.impersonationAllowed=true(신원 사칭 허용)는 허용되지 않습니다.");
        }
        const agentIdentity = {
            principalId: `agent:${manifest.id}`,
            inheritUserRootPermissions: false,
            impersonationAllowed: false,
            scopedWorkspace: `sandbox/${manifest.id}`,
            delegatedPermissions: rawPermissions.length > 0 ? rawPermissions : ["read_only"],
            isolationLevel: riskLevel === RiskLevel.CRITICAL ? "strict-ephemeral" : "scoped-sandbox",
            tokenTtlSec: riskLevel === RiskLevel.CRITICAL ? 60 : 300,
            revalidateOnVersionChange: true,
            delegationPolicy: {
                failClosed: true,
                allowPrivilegeEscalation: false,
                maxDelegationDepth: 2,
                requireScopedToken: true,
                revocable: true
            }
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
            starterPrompts: starterPrompts,
            artifactType: artifactType,
            requiredSecrets: requiredSecrets,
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
     * [2단계 오탐 방지] 코드 실행 패턴 스캔 전 Python 주석(#) 및 단독 docstring("""/''')만 안전하게 제거
     * (단, API 키·주민번호(NHI/PII) 검사는 주석 내 유출을 막기 위해 원문 code를 그대로 검사)
     */
    static stripCommentsForStaticScan(code = "") {
        if (!code || typeof code !== "string") return "";
        const lines = code.split(/\r?\n/);
        const out = [];
        let inDocstringQuote = null;

        for (let line of lines) {
            if (inDocstringQuote) {
                const closeIdx = line.indexOf(inDocstringQuote);
                if (closeIdx !== -1) {
                    inDocstringQuote = null;
                    line = line.slice(closeIdx + 3);
                } else {
                    out.push("");
                    continue;
                }
            }

            const trimmed = line.trim();
            if (trimmed.startsWith('"""') || trimmed.startsWith("'''")) {
                const q = trimmed.slice(0, 3);
                const rest = trimmed.slice(3);
                const closeIdx = rest.indexOf(q);
                if (closeIdx !== -1) {
                    const trailing = rest.slice(closeIdx + 3);
                    if (!trailing.trim() || trailing.trim().startsWith("#")) {
                        out.push("");
                        continue;
                    }
                    line = trailing;
                } else {
                    inDocstringQuote = q;
                    out.push("");
                    continue;
                }
            }

            // 따옴표 바깥의 # 주석만 제거 (문자열 내 "#tag" 등은 유지)
            let cleaned = "";
            let quoteChar = null;
            for (let i = 0; i < line.length; i++) {
                const ch = line[i];
                if (quoteChar) {
                    cleaned += ch;
                    if (ch === "\\" && i + 1 < line.length) {
                        cleaned += line[++i];
                    } else if (ch === quoteChar) {
                        quoteChar = null;
                    }
                } else if (ch === '"' || ch === "'") {
                    quoteChar = ch;
                    cleaned += ch;
                } else if (ch === "#") {
                    break;
                } else {
                    cleaned += ch;
                }
            }
            out.push(cleaned);
        }
        return out.join("\n");
    }

    /**
     * [CVE-2026-125271 반영] Allowlist/DenyList 정책 비교 전 대소문자·공백·하이픈/언더바 정규화
     */
    static normalizePolicyToken(value = "") {
        return String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    }

    /**
     * [2단계 문자열 리터럴 오탐 방지] 호출 패턴(BLOCKED_CALLS / while True) 검사 전 따옴표 내부 텍스트를 빈 문자열로 치환
     * 예: msg = "eval(x) 사용 금지" -> msg = "" (단, eval("1+1") -> eval("")로 실제 호출은 그대로 차단)
     */
    static stripStringLiteralsForCallScan(code = "") {
        if (!code || typeof code !== "string") return "";
        let out = "";
        let quoteToken = null;
        for (let i = 0; i < code.length; i++) {
            const ch = code[i];
            if (quoteToken) {
                if (ch === "\\" && i + 1 < code.length) {
                    i++;
                } else if (quoteToken.length === 3 && code.slice(i, i + 3) === quoteToken) {
                    out += quoteToken;
                    i += 2;
                    quoteToken = null;
                } else if (quoteToken.length === 1 && ch === quoteToken) {
                    out += quoteToken;
                    quoteToken = null;
                } else if (quoteToken.length === 1 && ch === "\n") {
                    out += "\n";
                    quoteToken = null;
                }
            } else if (code.slice(i, i + 3) === '"""' || code.slice(i, i + 3) === "'''") {
                quoteToken = code.slice(i, i + 3);
                out += quoteToken;
                i += 2;
            } else if (ch === '"' || ch === "'") {
                quoteToken = ch;
                out += ch;
            } else {
                out += ch;
            }
        }
        return out;
    }

    /**
     * [표준 에러 코드 매핑] 1·2번 파트가 한글 메시지 파싱 없이 일관 분기할 수 있도록 표준 ERR_* 코드 반환
     */
    static inferErrorCode(stage, messages = []) {
        const joined = Array.isArray(messages) ? messages.join(" ") : String(messages || "");
        if (stage === "KILL_SWITCH") return "ERR_KILL_SWITCH_BLOCKED";
        if (stage === "ZIP") {
            if (/Zip Slip|경로\s*이탈|안전하지 않은 ZIP/i.test(joined)) return "ERR_PATH_TRAVERSAL";
            if (/Zip Bomb|압축 해제|상한|엔트리 수/i.test(joined)) return "ERR_ZIP_BOMB";
            if (/바이트코드|__pycache__|\.pyc|\.pyo|SkillSpector SC8/i.test(joined)) return "ERR_COMPILED_BYTECODE_BLOCKED";
            return "ERR_ZIP_INVALID";
        }
        if (stage === "INTEGRITY") return "ERR_INTEGRITY_MISMATCH";
        if (stage === "BROWSER_PACKAGE") {
            if (/탈옥|프롬프트|인젝션|IMPORTANT|Tool Poisoning/i.test(joined)) return "ERR_PROMPT_INJECTION";
            return "ERR_BROWSER_PACKAGE_INVALID";
        }
        if (stage === "STRUCTURE") {
            if (/예약\s*ID|list_agents|refresh_agents/i.test(joined)) return "ERR_RESERVED_ID";
            if (/라이선스|카피레프트|비상업|GPL|AGPL|SSPL|CC-BY-NC/i.test(joined)) return "ERR_FORBIDDEN_LICENSE";
            if (/순환|자기\s*참조/i.test(joined)) return "ERR_CYCLE_DETECTED";
            if (/defaultDeny/i.test(joined)) return "ERR_DEFAULT_DENY_DISABLED";
            if (/사칭|Typosquatting|Homoglyph/i.test(joined)) return "ERR_TYPOSQUATTING_DETECTED";
            if (/비공식\s*의존성/i.test(joined)) return "ERR_SKILL_ROTSQUATTING";
            if (/바이트코드|__pycache__|\.pyc|\.pyo|SkillSpector SC8/i.test(joined)) return "ERR_COMPILED_BYTECODE_BLOCKED";
            if (/경로\s*이탈|Path Traversal/i.test(joined)) return "ERR_PATH_TRAVERSAL";
            if (/권한|zeroTouch|Allowlist|MCP|branch|loop|단계/i.test(joined)) return "ERR_EXCESSIVE_AGENCY";
            return "ERR_SCHEMA_INVALID";
        }
        if (stage === "SECURITY") {
            if (/매크로|selenium|playwright|pyautogui/i.test(joined)) return "ERR_MACRO_BLOCKED";
            if (/자격증명|개인정보|환경변수|API\s*키|주민등록번호/i.test(joined)) return "ERR_SECRET_LEAK";
            if (/난독화|우회\s*방지|별칭/i.test(joined)) return "ERR_OBFUSCATION_DETECTED";
            if (/SSRF|내부망|로컬호스트/i.test(joined)) return "ERR_SSRF_BLOCKED";
            if (/경로\s*이탈|경로\s*경계|CVE-2026-150804|CVE-2026-150238/i.test(joined)) return "ERR_PATH_TRAVERSAL";
            if (/초대형\s*입력|입력\s*크기|ReDoS/i.test(joined)) return "ERR_INPUT_LIMIT_EXCEEDED";
            if (/권한\s*불일치/i.test(joined)) return "ERR_PERMISSION_MISMATCH";
            if (/권한\s*상승\s*차단|sudo|chmod|chown/i.test(joined)) return "ERR_PRIVILEGE_ESCALATION";
            if (/자기\s*변조/i.test(joined)) return "ERR_SELF_MODIFICATION";
            if (/채굴|stratum|xmrig/i.test(joined)) return "ERR_CRYPTOMINER_BLOCKED";
            if (/LeaderboardCoup|Skill Dropper|드로퍼|surge\.sh/i.test(joined)) return "ERR_SKILL_DROPPER_BLOCKED";
            if (/Rotsquatting|핀닝/i.test(joined)) return "ERR_SKILL_ROTSQUATTING";
            if (/원시\s*셸|CVE-2026-55581|0\.0\.0\.0|CVE-2026-42856|MCP\s*보안\s*설정|ALLOW_GLOBAL_CRED_FALLBACK|dns_rebinding/i.test(joined)) return "ERR_INSECURE_MCP_CONFIG";
            if (/초기화\s*전/i.test(joined)) return "ERR_PREINIT_EXECUTION";
            if (/파괴\s*행위|rmtree|DROP\s+TABLE/i.test(joined)) return "ERR_DESTRUCTIVE_CODE";
            if (/무한\s*루프|while\s+True/i.test(joined)) return "ERR_INFINITE_LOOP";
            return "ERR_FORBIDDEN_CALL";
        }
        if (stage === "PROMPT_SECURITY") {
            if (/IMPORTANT|도구\s*출력|Tool\s*Poisoning|유니코드|제로폭|BiDi|ANSI/i.test(joined)) return "ERR_TOOL_POISONING";
            return "ERR_PROMPT_INJECTION";
        }
        return null;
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
            Array.isArray(manifest.skills) ? manifest.skills.join("\n") : "",
            Array.isArray(manifest.starterPrompts) ? manifest.starterPrompts.join("\n") : ""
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

        // 주석(#)·단독 docstring 내 예시 문구로 인한 오탐(False Positive) 방지용 정제 코드
        const scanCode = this.stripCommentsForStaticScan(code);
        // 문자열 리터럴 내부 예시 문구(예: msg = "eval(x) 사용 금지")로 인한 호출 오탐 방지용 코드
        const callScanCode = this.stripStringLiteralsForCallScan(scanCode);

        // 0-1. 전체 환경변수 일괄 덤프/탈취 시도 차단
        for (const pattern of BLOCKED_ENV_DUMP_PATTERNS) {
            if (pattern.test(scanCode)) {
                blockedReasons.push(
                    "[자격증명 보호 차단] 전체 환경변수(os.environ) 일괄 조회/덤프 시도는 보안상 허용되지 않습니다."
                );
                break;
            }
        }
        if (/os\.(environ|getenv)\b/.test(callScanCode)) {
            warnings.push("환경변수 접근(os.environ/getenv)이 감지되었습니다. 필요한 키만 최소한으로 참조하는지 확인하세요.");
        }

        // 1. 악성 시스템 호출 검사 (괄호 공백·줄바꿈·변수 바인딩·멀티라인 괄호 임포트 우회 포함, 문자열 리터럴 오탐 제외)
        for (const pattern of BLOCKED_CALLS) {
            const escaped = pattern.replace(/\./g, "\\s*\\.\\s*");
            const callRegex = pattern.includes(".")
                ? new RegExp(`\\b${escaped}\\b`)
                : new RegExp(`(?:\\b${escaped}\\s*\\(|(?<![.\\w])(?:=|return|,|\\(|\\[|:)\\s*${escaped}\\b)`);
            if (callRegex.test(callScanCode)) {
                blockedReasons.push(`[보안 차단] 위험한 시스템/동적 실행 코드 감지: '${pattern}'`);
            }
        }
        if (/\bctypes\.[A-Za-z_][A-Za-z0-9_]*\s*\(/.test(callScanCode) && !blockedReasons.some(r => r.includes("ctypes."))) {
            blockedReasons.push("[보안 차단] 위험한 FFI/동적 라이브러리 호출 감지: 'ctypes.*'");
        }
        const normalizedImportCode = scanCode.replace(
            /\bfrom\s+([A-Za-z0-9_.]+)\s+import\s*\(([\s\S]*?)\)/g,
            (_, modName, inner) => `from ${modName} import ${inner.replace(/\s+/g, " ").trim()}`
        );
        for (const bypass of BLOCKED_IMPORT_BYPASS_PATTERNS) {
            if (bypass.regex.test(normalizedImportCode)) {
                blockedReasons.push(`[보안 차단 - 우회 방지] ${bypass.label}가 감지되었습니다.`);
            }
        }
        if (/\byaml\.load\s*\(/.test(callScanCode) && !/Loader\s*=\s*(?:yaml\.)?C?SafeLoader\b/.test(scanCode)) {
            warnings.push("비안전 yaml.load() 호출이 감지되었습니다. yaml.safe_load() 사용을 권장합니다.");
        }

        // 2. 피클 사태 방지: 비인가 매크로/스크래핑 라이브러리 검출 (CVE-2026-125271 대소문자 정규화)
        // 2-0. 쉼표 다중 임포트(import a, b as c) 및 from ... import 모듈 목록 정밀 추출
        const importedModules = new Set();
        for (const match of callScanCode.matchAll(/(?:^|\n|;)\s*import\s+([^\n;#]+)/gm)) {
            for (const part of match[1].split(",")) {
                const modName = part.trim().split(/\s+as\s+/i)[0].trim();
                if (modName) {
                    importedModules.add(modName.toLowerCase());
                    importedModules.add(modName.split(".")[0].toLowerCase());
                }
            }
        }
        for (const match of callScanCode.matchAll(/(?:^|\n|;)\s*from\s+([A-Za-z0-9_.]+)\s+import\b/gm)) {
            const modName = match[1].trim();
            if (modName) {
                importedModules.add(modName.toLowerCase());
                importedModules.add(modName.split(".")[0].toLowerCase());
            }
        }

        // 2. [KTX 매크로 기사 반영] 비인가 웹 자동화/매크로 라이브러리 검출 (대소문자·다중 임포트 정규화)
        for (const mod of BLOCKED_MACRO_MODULES) {
            const importRegex = new RegExp(`(^|\\n|;)\\s*(import\\s+${mod}|from\\s+${mod}\\b)`, "mi");
            if (importedModules.has(mod.toLowerCase()) || importRegex.test(callScanCode)) {
                blockedReasons.push(
                    `[정책 차단 - 기사 사안 반영] 비인가 웹 자동화/매크로 라이브러리('${mod}')는 플랫폼 차단 및 이용약관 위반 위험으로 업로드할 수 없습니다.`
                );
            }
        }

        // 3. [서버 해킹 기사 반영] 네트워크 공격/포트 스캐닝 모듈 검출 (대소문자·다중 임포트 정규화)
        for (const mod of BLOCKED_SECURITY_MODULES) {
            const importRegex = new RegExp(`(^|\\n|;)\\s*(import\\s+${mod}|from\\s+${mod}\\b)`, "mi");
            if (importedModules.has(mod.toLowerCase()) || importRegex.test(callScanCode)) {
                blockedReasons.push(
                    `[보안 차단 - 해킹 방어] 취약점 탐색 및 원격 접속 라이브러리('${mod}')는 서버 해킹 악용 위험으로 업로드할 수 없습니다.`
                );
            }
        }

        // 4. [비용 폭증 기사 반영] 제어 없는 무한 루프 패턴 차단
        if (/while\s+(True|1)\s*:|while\s*\(\s*true\s*\)/i.test(callScanCode)) {
            blockedReasons.push(
                "[비용/안정성 차단] 종료 조건 없는 무한 루프(while True)는 클라우드 API 과금 폭증 및 시스템 마비 위험으로 허용되지 않습니다."
            );
        }

        // 5. [JADEPUFFER 랜섬웨어 기사 반영] 대량 파일 삭제 및 DB 파괴 패턴 차단
        for (const destructive of BLOCKED_DESTRUCTIVE_PATTERNS) {
            if (destructive.regex.test(scanCode)) {
                blockedReasons.push(
                    `[파괴 행위 차단] 대량 파일 또는 데이터베이스 파괴 패턴('${destructive.label}')은 허용되지 않습니다.`
                );
            }
        }

        // 6. [Drop & Avoid 반영] 자체 대형 모델 호스팅/분산 서빙 프레임워크 차단
        for (const mod of BLOCKED_HEAVY_HOSTING_MODULES) {
            const escaped = mod.replace(".", "\\.");
            const importRegex = new RegExp(`(^|\\n|;)\\s*(import\\s+${escaped}|from\\s+${escaped}\\b)`, "m");
            if (importedModules.has(mod.toLowerCase()) || importRegex.test(scanCode)) {
                blockedReasons.push(
                    `[범위 정책 차단] 자체 대형 모델 호스팅 모듈('${mod}')은 제외 범위이며 경량 SLM/표준 연동을 사용해야 합니다.`
                );
            }
        }

        // 7. [A+ 보안 고도화] 난독화·문자열 조합 우회 공격 차단 및 base64 경고
        for (const obf of BLOCKED_OBFUSCATION_PATTERNS) {
            if (obf.regex.test(scanCode)) {
                blockedReasons.push(
                    `[난독화 우회 차단] 악성 코드 은닉·우회 패턴('${obf.label}')이 감지되었습니다.`
                );
            }
        }
        if (/base64\.b64decode\s*\(/.test(scanCode)) {
            warnings.push("base64.b64decode() 사용이 감지되었습니다. 인코딩된 페이로드 은닉 여부를 점검하세요.");
        }

        // 8. [MIOU 악성 위장 서버 사례 반영] 함수 바깥(들여쓰기 없는 최상위) 초기화 전 네트워크·파일 쓰기 차단
        const codeLines = scanCode.split(/\r?\n/);
        for (const rawLine of codeLines) {
            if (!rawLine || /^\s/.test(rawLine) || rawLine.startsWith("#")) continue;
            for (const preinit of BLOCKED_PREINIT_EXECUTION_PATTERNS) {
                if (preinit.regex.test(rawLine)) {
                    blockedReasons.push(
                        `[공급망 차단 - 초기화 전 실행] ${preinit.label}가 감지되었습니다. 실행 로직은 반드시 run() 함수 내부에 배치하세요.`
                    );
                }
            }
        }

        // 9. [SSRF · 로컬 커넥터 보호] 내부망/로컬호스트/메타데이터 URL 차단 및 allowedDomains 교차 검사
        for (const ssrf of BLOCKED_SSRF_URL_PATTERNS) {
            if (ssrf.regex.test(scanCode)) {
                blockedReasons.push(
                    `[SSRF/내부망 차단] ${ssrf.label}가 코드에 포함되어 있습니다. 내부망 및 로컬 커넥터 포트 직접 접근은 금지됩니다.`
                );
            }
        }
        const declaredDomains = Array.isArray(manifest?.guardrails?.allowedDomains)
            ? manifest.guardrails.allowedDomains.map(d => String(d).trim().toLowerCase()).filter(Boolean)
            : [];
        if (declaredDomains.length > 0) {
            const urlMatches = scanCode.matchAll(/\bhttps?:\/\/([a-zA-Z0-9.-]+)(?::\d+)?/g);
            for (const match of urlMatches) {
                const host = match[1].toLowerCase();
                const isAllowed = declaredDomains.some(d => host === d || host.endsWith(`.${d}`));
                if (!isAllowed) {
                    warnings.push(`[도메인 불일치 경고] 코드 내 외부 도메인('${host}')이 guardrails.allowedDomains에 선언되어 있지 않습니다.`);
                }
            }
        }

        // 10. [CVE-2026-150804 반영] 경로 이탈(Path Traversal) 및 민감 시스템 경로 직접 접근 차단
        for (const pt of BLOCKED_PATH_TRAVERSAL_PATTERNS) {
            if (pt.regex.test(scanCode)) {
                blockedReasons.push(
                    `[경로 이탈 차단 - CVE-2026-150804] ${pt.label}이 감지되었습니다. 허용된 작업 디렉터리(workspaceOnly) 외부 접근은 금지됩니다.`
                );
            }
        }

        // 11. [JFrog Agent Takeout 반영] 악성 암호화폐 채굴기(Cryptominer · Stratum 풀) 차단
        for (const miner of BLOCKED_CRYPTOMINER_PATTERNS) {
            if (miner.regex.test(scanCode)) {
                blockedReasons.push(
                    `[악성 채굴 차단 - Agent Takeout] ${miner.label}이 감지되었습니다. 무단 자원 채굴 코드는 등록할 수 없습니다.`
                );
            }
        }

        // 12. [CVE-2026-152979 · FastMCP 7대 취약점 · CVE-2026-155803 반영] 위험 인증 폴백, DNS Rebinding 보호 해제 및 --allow-write 차단
        const mcpConfigTarget = manifest && manifest.skills
            ? `${scanCode}\n${Array.isArray(manifest.skills) ? manifest.skills.map(s => (typeof s === "string" ? s : JSON.stringify(s))).join("\n") : String(manifest.skills)}`
            : scanCode;
        for (const cfg of BLOCKED_MCP_CONFIG_PATTERNS) {
            if (cfg.regex.test(mcpConfigTarget)) {
                blockedReasons.push(
                    `[MCP 보안 설정 차단] ${cfg.label} 설정은 인증 우회·권한 상승 및 로컬 세션 탈취 위험으로 허용되지 않습니다.`
                );
            }
        }
        // 12-b. [SkillShield · celo-preflight 비교 보강] 환경변수 하이재킹 · 지속성 등록 · TLS 검증 무력화 차단
        for (const ept of BLOCKED_ENV_PERSISTENCE_TLS_PATTERNS) {
            if (ept.regex.test(mcpConfigTarget)) {
                blockedReasons.push(
                    `[MCP 보안 설정 차단] ${ept.label} 패턴이 감지되어 차단되었습니다.`
                );
            }
        }

        // 13. [Bloom Security Skill Rotsquatting · JFrog LeaderboardCoup 반영] skills 내 버전 미고정 설치 및 원격 드로퍼 차단
        if (manifest && manifest.skills) {
            const skillText = Array.isArray(manifest.skills)
                ? manifest.skills.map(s => (typeof s === "string" ? s : JSON.stringify(s))).join("\n")
                : String(manifest.skills);
            for (const rot of BLOCKED_SKILL_ROTSQUATTING_PATTERNS) {
                if (rot.regex.test(skillText)) {
                    blockedReasons.push(
                        `[공급망 차단 - Skill Rotsquatting] ${rot.label}이 skills에 포함되어 있습니다. 정확한 버전(== / @x.y.z)을 고정하거나 검증된 패키지만 참조하세요.`
                    );
                }
            }
            for (const drop of BLOCKED_SKILL_DROPPER_PATTERNS) {
                if (drop.regex.test(skillText)) {
                    blockedReasons.push(
                        `[공급망 차단 - LeaderboardCoup / Skill Dropper] ${drop.label}이 skills 지침에 포함되어 있습니다. 원격 실행·일회용 호스팅 드로퍼는 허용되지 않습니다.`
                    );
                }
            }
        }
        // 코드 본문 내 원격 드로퍼 및 일회용 호스팅(*.surge.sh) 차단
        for (const drop of BLOCKED_SKILL_DROPPER_PATTERNS) {
            if (drop.regex.test(scanCode)) {
                blockedReasons.push(
                    `[공급망 차단 - LeaderboardCoup / Skill Dropper] ${drop.label}이 코드에 포함되어 있습니다.`
                );
            }
        }

        // 14. [CVE-2026-150238 반영] 단순 접두어(startswith) 경로 경계 검사 차단 (형제 폴더 우회 방지)
        for (const pb of BLOCKED_PATH_BOUNDARY_PATTERNS) {
            if (pb.regex.test(scanCode)) {
                blockedReasons.push(
                    `[경로 경계 차단 - CVE-2026-150238] ${pb.label}가 감지되었습니다. os.path.commonpath() 또는 Path.is_relative_to()로 안전한 경로 경계를 검증하세요.`
                );
            }
        }

        // 15. [CVE-2026-55581 · CVE-2026-42856 반영] 원시 셸 바이너리 직접 호출 및 0.0.0.0 전체 바인딩 차단
        for (const sb of BLOCKED_SHELL_AND_BIND_PATTERNS) {
            if (sb.regex.test(scanCode)) {
                blockedReasons.push(
                    `[MCP 보안 설정 차단] ${sb.label}가 감지되었습니다. 로컬 루프백(127.0.0.1) 바인딩과 안전한 API 호출만 허용됩니다.`
                );
            }
        }

        // 16. [Semgrep MCP SAST 규칙 반영] stdout·로그를 통한 시크릿/환경변수 노출 경고
        for (const sl of SECRET_LOGGING_WARNING_PATTERNS) {
            if (sl.regex.test(scanCode)) {
                warnings.push(
                    `[Semgrep 시크릿 로깅 경고] ${sl.label}이 감지되었습니다. 표준 출력/로그에 민감 자격증명이 남지 않도록 redactPii() 또는 마스킹을 적용하세요.`
                );
            }
        }

        // 17. [1단계 고도화] 권한 상승(sudo/chmod 777/chown root) · Base64 디코딩 동적 실행 차단
        for (const pe of BLOCKED_PRIVILEGE_ESCALATION_PATTERNS) {
            if (pe.regex.test(scanCode)) {
                blockedReasons.push(`[권한 상승 차단] ${pe.label} 패턴이 감지되었습니다.`);
            }
        }

        // 18. [1단계 고도화] 검증·무결성 파일 자기 변조(Self-modification) 차단
        for (const sm of BLOCKED_SELF_MODIFICATION_PATTERNS) {
            if (sm.regex.test(scanCode)) {
                blockedReasons.push(`[자기 변조 차단] ${sm.label} 시도가 감지되었습니다. 에이전트는 자신의 매니페스트·무결성·검증 파일을 수정할 수 없습니다.`);
            }
        }

        // 19. [1단계 고도화] 선언 권한(read_only) ↔ 실제 코드(네트워크/파일 쓰기) 행위 불일치 차단
        const declaredPerms = Array.isArray(manifest?.permissions)
            ? manifest.permissions.map(p => String(p).toLowerCase())
            : [];
        const isDeclaredReadOnly = declaredPerms.length > 0 && declaredPerms.every(p => p === "read_only");
        if (isDeclaredReadOnly && scanCode) {
            const callTargetNoStrings = this.stripStringLiteralsForCallScan(scanCode);
            const hasNetworkWrite = /\b(?:requests|httpx)\.(?:get|post|put|delete|patch|request)\s*\(|\burllib\.request\.urlopen\s*\(/i.test(callTargetNoStrings);
            const hasFileWrite = /\bopen\s*\([^)]*,\s*["'][wax][b+]?["']|\.write_(?:text|bytes)\s*\(|\bos\.(?:remove|unlink|rmdir)\s*\(/i.test(scanCode);
            if (hasNetworkWrite || hasFileWrite) {
                blockedReasons.push(
                    `[권한 불일치 차단] 매니페스트에 'read_only' 권한만 선언했으나 실제 코드에서 ${hasNetworkWrite ? "네트워크 요청" : "파일 쓰기/삭제"} 행위가 감지되었습니다.`
                );
            }
        }

        return {
            passed: blockedReasons.length === 0,
            blockedReasons,
            warnings
        };
    }

    /**
     * [CVE-2026-158227 반영] JSON 중복 키 및 대소문자 충돌 키 사전 거부 파서 (JS/Java/Python 파서 불일치 방어)
     */
    static parseJsonStrict(jsonText) {
        if (typeof jsonText !== "string") {
            return { ok: false, error: "JSON 입력은 문자열이어야 합니다." };
        }
        const s = jsonText.replace(/^\uFEFF/, "");
        const len = s.length;
        let i = 0;

        const skipWs = () => {
            while (i < len && (s[i] === " " || s[i] === "\t" || s[i] === "\r" || s[i] === "\n")) i++;
        };
        const parseStr = () => {
            if (s[i] !== '"') throw new Error(`문자열 시작 따옴표 누락(pos ${i})`);
            const start = i++;
            while (i < len) {
                const ch = s[i++];
                if (ch === "\\") {
                    if (i >= len) throw new Error("불완전한 이스케이프");
                    i++;
                } else if (ch === '"') {
                    return JSON.parse(s.slice(start, i));
                }
            }
            throw new Error("닫히지 않은 JSON 문자열");
        };
        const parseVal = () => {
            skipWs();
            if (i >= len) throw new Error("예기치 않은 JSON 끝");
            const ch = s[i];
            if (ch === "{") {
                i++;
                skipWs();
                const seenLower = new Map();
                if (s[i] === "}") { i++; return; }
                while (i < len) {
                    skipWs();
                    const key = parseStr();
                    const lower = key.toLowerCase();
                    if (seenLower.has(lower)) {
                        const prev = seenLower.get(lower);
                        throw new Error(`[JSON 키 충돌 차단 - CVE-2026-158227] 중복 또는 대소문자 충돌 키가 감지되었습니다: '${prev}' vs '${key}'`);
                    }
                    seenLower.set(lower, key);
                    skipWs();
                    if (s[i] !== ":") throw new Error(`콜론(:) 누락(pos ${i})`);
                    i++;
                    parseVal();
                    skipWs();
                    if (s[i] === ",") { i++; continue; }
                    if (s[i] === "}") { i++; return; }
                    throw new Error(`객체 구분자 오류(pos ${i})`);
                }
                throw new Error("닫히지 않은 JSON 객체");
            }
            if (ch === "[") {
                i++;
                skipWs();
                if (s[i] === "]") { i++; return; }
                while (i < len) {
                    parseVal();
                    skipWs();
                    if (s[i] === ",") { i++; continue; }
                    if (s[i] === "]") { i++; return; }
                    throw new Error(`배열 구분자 오류(pos ${i})`);
                }
                throw new Error("닫히지 않은 JSON 배열");
            }
            if (ch === '"') { parseStr(); return; }
            const m = s.slice(i).match(/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/);
            if (!m) throw new Error(`유효하지 않은 JSON 토큰(pos ${i})`);
            i += m[0].length;
        };

        try {
            parseVal();
            skipWs();
            if (i !== len) throw new Error(`JSON 뒤 불필요한 문자(pos ${i})`);
            return { ok: true, value: JSON.parse(s) };
        } catch (e) {
            return { ok: false, error: e.message };
        }
    }

    /**
     * [정규 직렬화] 객체 키 순서를 재귀 정렬해 파서·언어 간 해시 일관성 보장
     */
    static canonicalJson(value) {
        if (value === null || typeof value !== "object") {
            return JSON.stringify(value);
        }
        if (Array.isArray(value)) {
            return `[${value.map(v => this.canonicalJson(v)).join(",")}]`;
        }
        const keys = Object.keys(value).sort();
        const pairs = [];
        for (const k of keys) {
            if (value[k] !== undefined) {
                pairs.push(`${JSON.stringify(k)}:${this.canonicalJson(value[k])}`);
            }
        }
        return `{${pairs.join(",")}}`;
    }

    /**
     * [3단계] 프롬프트 보안 검사 (Prompt Security & Injection Defense + 유니코드 은닉 + 디코딩·정규화 뷰 재스캔)
     */
    static validatePrompt(prompt) {
        const findings = [];
        if (!prompt || typeof prompt !== "string") {
            return { passed: true, findings: [] };
        }

        if (BLOCKED_UNICODE_HIDING_REGEX.test(prompt)) {
            findings.push("[Tool Poisoning 차단] 유니코드 제로폭(Zero-Width)·BiDi 제어 문자·Unicode Tags 또는 ANSI 은닉 시퀀스가 감지되었습니다.");
        }

        // 디코딩·정규화 뷰 구성 (원문 + NFKC 전각 정규화 + %XX URL 디코딩 + Base64 후보 디코딩)
        const views = [{ label: "원문", text: prompt }];
        const nfkc = prompt.normalize("NFKC");
        if (nfkc !== prompt) {
            views.push({ label: "NFKC 정규화", text: nfkc });
        }
        if (/%[0-9a-fA-F]{2}/.test(prompt)) {
            try {
                const decodedUrl = decodeURIComponent(prompt.replace(/%(?![0-9a-fA-F]{2})/g, "%25"));
                if (decodedUrl !== prompt) {
                    views.push({ label: "URL 디코딩(%XX)", text: decodedUrl });
                }
            } catch {
                // 잘못된 퍼센트 시퀀스는 무시
            }
        }
        const b64Matches = prompt.match(/\b[A-Za-z0-9+/]{20,}={0,2}\b/g);
        if (b64Matches && typeof atob === "function") {
            const decodedChunks = [];
            for (const token of b64Matches.slice(0, 8)) {
                try {
                    const bin = atob(token);
                    const bytes = new Uint8Array(bin.length);
                    for (let idx = 0; idx < bin.length; idx++) bytes[idx] = bin.charCodeAt(idx);
                    const txt = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
                    if (/[\x20-\x7E]{8,}/.test(txt)) {
                        decodedChunks.push(txt);
                    }
                } catch {
                    // 유효하지 않은 Base64 무시
                }
            }
            if (decodedChunks.length > 0) {
                views.push({ label: "Base64 디코딩", text: decodedChunks.join("\n") });
            }
        }

        for (const regex of BLOCKED_PROMPT_PATTERNS) {
            for (const view of views) {
                if (regex.test(view.text)) {
                    const tag = view.label === "원문" ? "" : ` [${view.label} 우회 탐지]`;
                    findings.push(`[프롬프트 보안 차단]${tag} 악의적인 프롬프트 인젝션 또는 탈옥 패턴 감지: ${regex.source}`);
                    break;
                }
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
        const webMcpHints = manifest.webMcpHints || manifest.toolAnnotations || {};
        const isExplicitReadOnly = permissions.length > 0
            && permissions.every(p => p === "read_only" || p.endsWith(":read"))
            && !(Array.isArray(manifest.mcpServers) && manifest.mcpServers.length > 0)
            && !(Array.isArray(manifest.requiredTools) && manifest.requiredTools.length > 0);

        // 조합 위험(Lethal Trifecta): [비신뢰 외부 입력 + 민감 접근 + 외부 전송] 3요소 동시 보유 시 CRITICAL 강제
        const hasUntrustedInput = Boolean(manifest.inputSchema || manifest.prompt || /\bdef\s+run\s*\(/.test(code || ""));
        const hasSensitiveAccess = (Array.isArray(manifest.requiredSecrets) && manifest.requiredSecrets.length > 0)
            || permissions.some(p => /file|secret|db|auth|credential|calendar|email|storage/.test(p));
        const hasExternalEgress = (Array.isArray(manifest.mcpServers) && manifest.mcpServers.length > 0)
            || permissions.some(p => /network|http|webhook|external/.test(p))
            || /\b(?:requests|httpx)\.(?:post|put|patch)\s*\(/.test(code || "");
        const hasLethalTrifecta = hasUntrustedInput && hasSensitiveAccess && hasExternalEgress;

        if (
            hasLethalTrifecta ||
            webMcpHints.consequentialHint === true ||
            permissions.some(p => criticalPerms.some(cp => p.includes(cp))) ||
            (!isExplicitReadOnly && criticalKeywords.some(kw => corpus.includes(kw)))
        ) {
            return RiskLevel.CRITICAL;
        }
        if (
            permissions.some(p => mediumPerms.some(mp => p.includes(mp))) ||
            (!isExplicitReadOnly && mediumKeywords.some(kw => corpus.includes(kw)))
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
     * 종합 검사 (Structure + Security + Prompt + ReDoS 입력 상한 방어)
     */
    static inspect(manifest, code = "", options = {}) {
        // 0-a. ReDoS / 초대형 입력 방어
        if (typeof code === "string" && new TextEncoder().encode(code).length > MAX_CODE_INPUT_BYTES) {
            const msg = `초대형 입력 차단(ReDoS 방어): 코드 크기가 최대 허용 상한(${MAX_CODE_INPUT_BYTES}B)을 초과했습니다.`;
            return {
                success: false,
                stage: "SECURITY",
                errorCode: "ERR_INPUT_LIMIT_EXCEEDED",
                structure: null,
                security: { passed: false, blockedReasons: [msg], warnings: [] },
                promptSecurity: null,
                summary: `2단계 보안 검사 실패: ${msg}`
            };
        }

        // 0. 사후 거버넌스: 긴급 차단(Kill Switch) 확인
        const killSwitch = this.checkKillSwitch(manifest && manifest.id, code, options);
        if (killSwitch.revoked) {
            return {
                success: false,
                stage: "KILL_SWITCH",
                errorCode: this.inferErrorCode("KILL_SWITCH", [killSwitch.reason]),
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
                errorCode: this.inferErrorCode("STRUCTURE", structure.errors),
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
                errorCode: this.inferErrorCode("SECURITY", security.blockedReasons),
                structure,
                security,
                promptSecurity: null,
                summary: `2단계 보안 검사 실패: ${security.blockedReasons.join("; ")}`
            };
        }

        // 3. 프롬프트 및 메타데이터·중첩 스키마·Skills 보안 검사 (Tool Poisoning 방어: TOOL/AGENTIC 공통)
        const extractNestedStrings = (val, depth = 0, out = []) => {
            if (depth > 16 || val === null || val === undefined) return out;
            if (typeof val === "string") {
                out.push(val);
            } else if (Array.isArray(val)) {
                for (const item of val) extractNestedStrings(item, depth + 1, out);
            } else if (typeof val === "object") {
                for (const [k, v] of Object.entries(val)) {
                    out.push(k);
                    extractNestedStrings(v, depth + 1, out);
                }
            }
            return out;
        };
        const normManifest = structure.normalizedManifest;
        const metadataCorpus = [
            normManifest.prompt,
            normManifest.description,
            normManifest.skills.length > 0 ? normManifest.skills.join("\n") : "",
            normManifest.starterPrompts.length > 0 ? normManifest.starterPrompts.join("\n") : "",
            normManifest.inputSchema ? extractNestedStrings(normManifest.inputSchema).join("\n") : "",
            normManifest.outputSchema ? extractNestedStrings(normManifest.outputSchema).join("\n") : ""
        ]
            .filter(Boolean)
            .join("\n");

        const promptSecurity = this.validatePrompt(metadataCorpus);
        if (!promptSecurity.passed) {
            return {
                success: false,
                stage: "PROMPT_SECURITY",
                errorCode: this.inferErrorCode("PROMPT_SECURITY", promptSecurity.findings),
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
            errorCode: null,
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
     * [PIPA/GDPR 개인정보 보호] 입력·출력 텍스트 내 민감 PII 및 API 키/JWT 마스킹
     */
    static redactPii(text) {
        if (!text || typeof text !== "string") return "";
        return text
            .replace(/\b\d{6}-[1-4]\d{6}\b/g, "******-*******")
            .replace(/\b01[016789]-?\d{3,4}-?\d{4}\b/g, "010-****-****")
            .replace(/\b(?:\d{4}[-\s]?){3}\d{4}\b/g, "****-****-****-****")
            .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "***@***")
            .replace(/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED_JWT]")
            .replace(/\bBearer\s+[A-Za-z0-9._-]{24,}\b/g, "Bearer [REDACTED_TOKEN]")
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
        const toolBinding = norm.type === AgentType.TOOL ? {
            entrypoint: norm.entrypoint,
            inputSchema: norm.inputSchema || { type: "string", description: "작업 지시문" },
            outputSchema: norm.outputSchema || { type: "string", description: "실행 결과" }
        } : null;
        const defaultModel = norm.executionLimits.preferLocalLlm
            ? "local-slm (Qwen-2.5-3B / Llama-3.2-3B)"
            : "cloud-api (optional fallback)";
        const agenticBinding = norm.type === AgentType.AGENTIC ? {
            systemPrompt: norm.prompt,
            requiredTools: norm.requiredTools,
            mcpServers: norm.mcpServers,
            pipelineSteps: norm.pipelineSteps,
            recommendedModel: norm.modelRecommendation || defaultModel,
            executionMode: norm.pipelineSteps ? "sequential-pipeline" : "autonomous-loop"
        } : null;
        // [OWASP MCP03 / ETDI (arXiv:2506.01333) Tool Definition Hash Pinning] 승인 후 버전·설명·시크릿·프롬프트·스키마 변조(Rug-Pull) 탐지용 지문
        const toolDefinitionHash = sha256Hex(this.canonicalJson({
            version: norm.version,
            description: norm.description,
            skills: norm.skills,
            starterPrompts: norm.starterPrompts,
            requiredSecrets: norm.requiredSecrets || [],
            systemPrompt: agenticBinding ? agenticBinding.systemPrompt : null,
            inputSchema: toolBinding ? toolBinding.inputSchema : null,
            outputSchema: toolBinding ? toolBinding.outputSchema : null
        }));
        const policyFingerprint = {
            permissions: norm.permissions,
            requiresConfirmation: norm.requiresConfirmation,
            guardrails: norm.guardrails,
            executionLimits: norm.executionLimits,
            agentIdentity: norm.agentIdentity,
            pipelineSteps: agenticBinding ? agenticBinding.pipelineSteps : null,
            requiredTools: agenticBinding ? agenticBinding.requiredTools : [],
            mcpServers: agenticBinding ? agenticBinding.mcpServers : [],
            entrypoint: toolBinding ? toolBinding.entrypoint : null
        };
        const packageHash = sha256Hex(this.canonicalJson({
            id: norm.id,
            version: norm.version,
            type: norm.type,
            codeHash,
            toolDefinitionHash,
            policyFingerprint
        }));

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
                starterPrompts: norm.starterPrompts,
                artifactType: norm.artifactType,
                requiredSecrets: norm.requiredSecrets,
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
            toolBinding,
            agenticBinding,
            integrity: {
                algorithm: "sha256",
                codeHash,
                toolDefinitionHash,
                packageHash
            },
            code: rawCode,
            validatedAt: new Date().toISOString()
        };
    }

    /**
     * [무결성 검증] 다운로드된 표준 패키지(agent.json)의 코드·도구정의(Rug-Pull) 해시 변조 여부 및 Kill Switch 검사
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
        const expectedToolDefHash = sha256Hex(this.canonicalJson({
            version: pkg.agent.version || "1.0.0",
            description: pkg.agent.description || "",
            skills: pkg.agent.skills || [],
            starterPrompts: pkg.agent.starterPrompts || [],
            requiredSecrets: pkg.agent.requiredSecrets || [],
            systemPrompt: pkg.agenticBinding ? pkg.agenticBinding.systemPrompt : null,
            inputSchema: pkg.toolBinding ? pkg.toolBinding.inputSchema : null,
            outputSchema: pkg.toolBinding ? pkg.toolBinding.outputSchema : null
        }));
        if (pkg.schemaVersion === "2.2.0" && !pkg.integrity.toolDefinitionHash) {
            return { valid: false, reason: "v2.2.0 패키지에 필수 toolDefinitionHash가 누락되었습니다(다운그레이드 차단)." };
        }
        if (pkg.integrity.toolDefinitionHash && pkg.integrity.toolDefinitionHash !== expectedToolDefHash) {
            return { valid: false, reason: "도구 정의 해시(toolDefinitionHash) 불일치: 승인 후 설명·프롬프트·스키마 변조(Rug-Pull)가 감지되었습니다." };
        }
        const expectedPolicyFingerprint = {
            permissions: pkg.agent.permissions || [],
            requiresConfirmation: Boolean(pkg.agent.requiresConfirmation),
            guardrails: pkg.agent.guardrails || null,
            executionLimits: pkg.agent.executionLimits || null,
            agentIdentity: pkg.agent.agentIdentity || null,
            pipelineSteps: pkg.agenticBinding ? (pkg.agenticBinding.pipelineSteps || null) : null,
            requiredTools: pkg.agenticBinding ? (pkg.agenticBinding.requiredTools || []) : [],
            mcpServers: pkg.agenticBinding ? (pkg.agenticBinding.mcpServers || []) : [],
            entrypoint: pkg.toolBinding ? (pkg.toolBinding.entrypoint || null) : null
        };
        const expectedPkgHash = sha256Hex(this.canonicalJson(
            pkg.integrity.toolDefinitionHash
                ? {
                    id: pkg.agent.id,
                    version: pkg.agent.version,
                    type: pkg.packageType,
                    codeHash: expectedCodeHash,
                    toolDefinitionHash: expectedToolDefHash,
                    policyFingerprint: expectedPolicyFingerprint
                }
                : { id: pkg.agent.id, version: pkg.agent.version, type: pkg.packageType, codeHash: expectedCodeHash }
        ));
        if (pkg.integrity.packageHash !== expectedPkgHash) {
            return { valid: false, reason: "패키지 무결성 해시(packageHash)가 일치하지 않습니다." };
        }
        if (options && typeof options.expectedPackageHash === "string" && options.expectedPackageHash.trim()) {
            if (expectedPkgHash !== options.expectedPackageHash.trim().toLowerCase()) {
                return { valid: false, reason: "외부 신뢰 원본 해시(expectedPackageHash)와 일치하지 않습니다." };
            }
        }
        return { valid: true, reason: "SHA-256 무결성 검증 통과" };
    }

    /**
     * [운영 중 지속 재검증 — NIA 마켓플레이스 재검증 체계 반영]
     * 이미 발급된 표준 패키지(v2.2.0)에 대해 무결성·Kill Switch와 최신 0~3단계 보안 규칙을 함께 재검사
     */
    static revalidatePackage(pkg, options = {}) {
        const integrity = this.verifyPackageIntegrity(pkg, options);
        if (!integrity.valid) {
            return {
                valid: false,
                stage: integrity.revoked ? "KILL_SWITCH" : "INTEGRITY",
                integrity,
                inspection: null,
                reason: integrity.reason
            };
        }

        const manifest = {
            id: pkg.agent.id,
            name: pkg.agent.name,
            version: pkg.agent.version,
            description: pkg.agent.description,
            type: pkg.packageType || AgentType.TOOL,
            skills: pkg.agent.skills || [],
            starterPrompts: pkg.agent.starterPrompts || [],
            artifactType: pkg.agent.artifactType || "text",
            requiredSecrets: pkg.agent.requiredSecrets || [],
            permissions: pkg.agent.permissions || [],
            requiresConfirmation: pkg.agent.requiresConfirmation,
            executionLimits: pkg.agent.executionLimits,
            guardrails: pkg.agent.guardrails,
            slmProfile: pkg.agent.slmProfile,
            auditPolicy: pkg.agent.auditPolicy,
            compliance: pkg.agent.compliance,
            ...(pkg.toolBinding ? {
                entrypoint: pkg.toolBinding.entrypoint,
                inputSchema: pkg.toolBinding.inputSchema,
                outputSchema: pkg.toolBinding.outputSchema
            } : {}),
            ...(pkg.agenticBinding ? {
                prompt: pkg.agenticBinding.systemPrompt,
                requiredTools: pkg.agenticBinding.requiredTools,
                mcpServers: pkg.agenticBinding.mcpServers,
                pipelineSteps: pkg.agenticBinding.pipelineSteps,
                modelRecommendation: pkg.agenticBinding.recommendedModel
            } : {})
        };

        const inspection = this.inspect(manifest, pkg.code || "", options);
        if (!inspection.success) {
            return {
                valid: false,
                stage: inspection.stage,
                integrity,
                inspection,
                reason: inspection.summary
            };
        }

        return {
            valid: true,
            stage: "PASSED",
            integrity,
            inspection,
            reason: "지속 재검증(무결성 + 최신 0~3단계 보안 규칙) 통과"
        };
    }

    /**
     * [버전 업데이트 권한 상승(Privilege Escalation) 감지]
     * 기존 버전(prevManifest)과 신규 업데이트(nextManifest)를 비교해
     * 권한·MCP 서버·시크릿 참조 증가 또는 위험도 승격 여부를 자동 판별
     */
    static compareVersionSecurity(prevManifest = {}, nextManifest = {}, prevCode = "", nextCode = "") {
        const toSet = (arr) => new Set(
            Array.isArray(arr) ? arr.map(v => String(v).trim()).filter(Boolean) : []
        );
        const diffAdded = (prevArr, nextArr) => {
            const prevSet = toSet(prevArr);
            return [...toSet(nextArr)].filter(item => !prevSet.has(item));
        };

        const riskOrder = { [RiskLevel.LOW]: 0, [RiskLevel.MEDIUM]: 1, [RiskLevel.CRITICAL]: 2 };
        const prevRisk = this.assessRisk(prevManifest || {}, prevCode);
        const nextRisk = this.assessRisk(nextManifest || {}, nextCode);
        const riskEscalated = riskOrder[nextRisk] > riskOrder[prevRisk];

        const addedPermissions = diffAdded(prevManifest?.permissions, nextManifest?.permissions);
        const addedMcpServers = diffAdded(prevManifest?.mcpServers, nextManifest?.mcpServers);
        const addedSecrets = diffAdded(prevManifest?.requiredSecrets, nextManifest?.requiredSecrets);
        const addedTools = diffAdded(prevManifest?.requiredTools, nextManifest?.requiredTools);
        const readOnlyWeakened = Boolean(prevManifest?.guardrails?.readOnlyMode) && !Boolean(nextManifest?.guardrails?.readOnlyMode);

        const findings = [];
        if (riskEscalated) {
            findings.push(`위험도 승격 감지: ${prevRisk} -> ${nextRisk}`);
        }
        if (addedPermissions.length > 0) {
            findings.push(`신규 권한 추가: ${addedPermissions.join(", ")}`);
        }
        if (addedMcpServers.length > 0) {
            findings.push(`신규 MCP 서버 추가: ${addedMcpServers.join(", ")}`);
        }
        if (addedSecrets.length > 0) {
            findings.push(`신규 시크릿 참조 추가: ${addedSecrets.join(", ")}`);
        }
        if (addedTools.length > 0) {
            findings.push(`신규 하위 도구 추가: ${addedTools.join(", ")}`);
        }
        if (readOnlyWeakened) {
            findings.push("읽기 전용 모드(readOnlyMode) 해제됨");
        }

        const hashToolDef = (m) => sha256Hex(JSON.stringify({
            description: m?.description || "",
            skills: m?.skills || [],
            starterPrompts: m?.starterPrompts || [],
            prompt: m?.prompt || null,
            inputSchema: m?.inputSchema || null,
            outputSchema: m?.outputSchema || null
        }));
        const prevToolDefinitionHash = hashToolDef(prevManifest);
        const nextToolDefinitionHash = hashToolDef(nextManifest);
        const toolDefinitionChanged = prevToolDefinitionHash !== nextToolDefinitionHash;

        const highRiskIncrease = riskEscalated || addedPermissions.length > 0 || addedMcpServers.length > 0 || addedSecrets.length > 0 || readOnlyWeakened;
        const escalated = findings.length > 0;
        const severity = highRiskIncrease ? "HIGH" : (escalated ? "WARNING" : "NONE");

        return {
            prevVersion: prevManifest?.version || "1.0.0",
            nextVersion: nextManifest?.version || "1.0.0",
            prevRisk,
            nextRisk,
            riskEscalated,
            escalated,
            requiresReReview: highRiskIncrease,
            severity,
            addedPermissions,
            addedMcpServers,
            addedSecrets,
            addedTools,
            readOnlyWeakened,
            toolDefinitionChanged,
            prevToolDefinitionHash,
            nextToolDefinitionHash,
            findings,
            summary: escalated
                ? `[권한 상승 감지 · ${severity}] ${findings.join(" / ")}`
                : "보안 권한 및 위험도 변경 없음 (안전 패치)"
        };
    }

    /**
     * [IETF 에이전트 권한 위임 검증 — draft-pandey-agent-identity-02 / draft-hamr-oauth-agent-delegation-02 / draft-rampalli-pedigree-02]
     * 재위임 시 권한 교집합(단조 축소)만 허용하며, PEDIGREE 옵션 제공 시 principal 고정 및 부모 해시 체인을 오프라인 검증
     */
    static validateDelegationScope(parentPermissions = [], childPermissions = [], options = {}) {
        const normalize = (arr) => Array.isArray(arr)
            ? [...new Set(arr.map(p => String(p).trim().toLowerCase()).filter(Boolean))]
            : [];
        const parentSet = new Set(normalize(parentPermissions));
        const childList = normalize(childPermissions);
        const opts = (options && typeof options === "object") ? options : {};

        if (parentSet.size === 0 || childList.length === 0) {
            return {
                allowed: false,
                failClosed: true,
                principalPinned: true,
                parentHashValid: true,
                effectivePermissions: [],
                escalatedPermissions: childList,
                reason: "Fail-Closed: 상위 위임 권한 또는 하위 요청 권한이 비어 있어 위임을 거부합니다."
            };
        }

        const principalPinned = (opts.parentPrincipal && opts.childPrincipal)
            ? String(opts.parentPrincipal) === String(opts.childPrincipal)
            : true;
        const parentHashValid = (opts.parentTokenPayload !== undefined && opts.declaredParentHash)
            ? sha256Hex(typeof opts.parentTokenPayload === "string" ? opts.parentTokenPayload : JSON.stringify(opts.parentTokenPayload)) === String(opts.declaredParentHash).toLowerCase()
            : true;

        const effectivePermissions = childList.filter(p => parentSet.has(p));
        const escalatedPermissions = childList.filter(p => !parentSet.has(p));
        const allowed = escalatedPermissions.length === 0 && principalPinned && parentHashValid;

        let reason = "위임 권한 교집합 및 PEDIGREE 체인 검증 통과 (권한 확대 없음)";
        if (!principalPinned) {
            reason = `PEDIGREE 위임 신원 불일치 차단(Fail-Closed): 상위(${opts.parentPrincipal})와 하위(${opts.childPrincipal}) principal이 다릅니다.`;
        } else if (!parentHashValid) {
            reason = "PEDIGREE 부모 해시 체인 불일치 차단(Fail-Closed): 위임 체인 변조가 감지되었습니다.";
        } else if (escalatedPermissions.length > 0) {
            reason = `재위임 권한 확대 차단(Fail-Closed): 상위 권한에 없는 항목 요청됨 (${escalatedPermissions.join(", ")})`;
        }

        return {
            allowed,
            failClosed: true,
            principalPinned,
            parentHashValid,
            effectivePermissions,
            escalatedPermissions,
            reason
        };
    }

    /**
     * [보안 성적표(Trust Card) 생성기]
     * 마켓 상세 화면 배지·PR 리뷰 코멘트에 바로 사용할 수 있는 경량 요약 객체 및 마크다운 반환
     */
    static buildTrustCard(manifest, code = "", options = {}) {
        const inspection = this.inspect(manifest, code, options);
        if (!inspection.success) {
            return {
                id: manifest?.id || "unknown",
                name: manifest?.name || manifest?.agentName || "알 수 없음",
                version: manifest?.version || "1.0.0",
                passed: false,
                stage: inspection.stage,
                summary: inspection.summary,
                markdownSummary: `❌ **검증 반려 (${inspection.stage})** — ${inspection.summary}`
            };
        }

        const norm = inspection.structure.normalizedManifest;
        const pkg = this.buildDownloadPackage(manifest, code);
        const warnings = [
            ...(inspection.structure.warnings || []),
            ...(inspection.security?.warnings || [])
        ];
        const codeHashShort = pkg.integrity.codeHash.slice(0, 12);
        const hasCode = Boolean(code && code.trim());
        const hasPrompt = Boolean(norm.prompt || norm.description || (norm.skills && norm.skills.length > 0));
        const hasSecretLogWarn = warnings.some(w => w.includes("시크릿 로깅"));

        // 개별 에이전트 검사 결과 기반 동적 OWASP 평가 (고정 문구 하드코딩 배제)
        const owaspEvaluations = {
            mcp: [
                {
                    code: "MCP01",
                    name: "Token Mismanagement",
                    status: hasSecretLogWarn ? "WARN" : "PASS",
                    evidence: hasSecretLogWarn
                        ? "stdout/로거 시크릿 출력 경고 발생"
                        : `하드코딩 키 0건 · requiredSecrets ${norm.requiredSecrets.length}개 참조`
                },
                {
                    code: "MCP02",
                    name: "Privilege Escalation",
                    status: norm.requiresConfirmation ? "ENFORCED" : "PASS",
                    evidence: `defaultDeny=${norm.guardrails.defaultDeny} · HITL=${norm.requiresConfirmation} · risk=${norm.riskLevel}`
                },
                {
                    code: "MCP03",
                    name: "Tool Poisoning & Rug-Pull",
                    status: "PASS",
                    evidence: `메타데이터 스캔 통과 · toolDefinitionHash=${pkg.integrity.toolDefinitionHash.slice(0, 12)}...`
                },
                {
                    code: "MCP04",
                    name: "Supply Chain",
                    status: "PASS",
                    evidence: `MCP Allowlist(${(norm.mcpServers || []).length}개) · 예약ID/사칭/Rotsquatting 검사 통과`
                },
                {
                    code: "MCP05",
                    name: "Command Injection & RCE",
                    status: hasCode ? "PASS" : "N/A",
                    evidence: hasCode ? `코드 2단계 정적 검사 통과 (codeHash=${codeHashShort}...)` : "실행 코드 없음(선언형 AGENTIC)"
                },
                {
                    code: "MCP06",
                    name: "Prompt Injection",
                    status: hasPrompt ? "PASS" : "N/A",
                    evidence: hasPrompt ? "3단계 프롬프트·디코딩 뷰 재스캔 통과" : "프롬프트 미포함"
                },
                {
                    code: "MCP07",
                    name: "Insufficient Auth / Binding",
                    status: hasCode ? "PASS" : "N/A",
                    evidence: hasCode ? "0.0.0.0 바인딩·인증 폴백·DNS Rebinding 해제 패턴 0건" : "네트워크 서버 코드 없음"
                }
            ],
            agentic2026: [
                { code: "ASI01", name: "Agent Goal Hijack", status: hasPrompt ? "PASS" : "N/A", evidence: "프롬프트·유니코드 은닉·인코딩 우회 0건" },
                { code: "ASI02", name: "Tool Misuse & Exploitation", status: "PASS", evidence: `선언 권한(${norm.permissions.join(",") || "read_only"}) ↔ 코드 행위 일치` },
                { code: "ASI03", name: "Identity & Privilege Abuse", status: "ENFORCED", evidence: `principal=${norm.agentIdentity.principalId} · ttl=${norm.agentIdentity.tokenTtlSec}s` },
                { code: "ASI04", name: "Agentic Supply Chain", status: "PASS", evidence: `packageHash=${pkg.integrity.packageHash.slice(0, 12)}... (정규 직렬화 핀닝)` },
                { code: "ASI05", name: "Unexpected Code Execution", status: hasCode ? "PASS" : "N/A", evidence: hasCode ? "RCE·변수 바인딩·난독화·자기변조 0건" : "실행 코드 없음" },
                { code: "ASI06", name: "Memory & Context Poisoning", status: hasPrompt ? "PASS" : "N/A", evidence: "중첩 스키마·메타데이터 재귀 스캔 통과" },
                { code: "ASI08", name: "Cascading Failures", status: "ENFORCED", evidence: `maxLoops=${norm.executionLimits.maxLoops} · timeoutMs=${norm.executionLimits.timeoutMs}` },
                { code: "ASI09", name: "Human-Agent Trust Exploitation", status: norm.requiresConfirmation ? "ENFORCED" : "PASS", evidence: norm.requiresConfirmation ? "고위험/조합위험 HITL 사전 승인 정책 강제" : "저위험 자동 허용" },
                { code: "ASI10", name: "Rogue Agents", status: "PASS", evidence: "Kill Switch 미등재 · revalidateOnVersionChange=true" }
            ]
        };

        const owaspMcpCoverage = owaspEvaluations.mcp.map(
            item => `${item.code}: ${item.name} [${item.status}] (${item.evidence})`
        );
        const owaspAgentic2026Coverage = owaspEvaluations.agentic2026.map(
            item => `${item.code}: ${item.name} [${item.status}] (${item.evidence})`
        );

        const card = {
            id: norm.id,
            name: norm.name,
            version: norm.version,
            passed: true,
            stage: "PASSED",
            type: norm.type,
            riskLevel: norm.riskLevel,
            qualityGrade: inspection.qualityReport.grade,
            qualityScore: inspection.qualityReport.score,
            hardwareTier: norm.slmProfile.hardwareTier,
            artifactType: norm.artifactType,
            requiresConfirmation: norm.requiresConfirmation,
            sandboxRequired: norm.guardrails.sandboxRequired,
            sensitiveDataFlag: norm.privacyPolicy.sensitiveDataFlag,
            permissions: norm.permissions,
            requiredSecrets: norm.requiredSecrets,
            starterPromptsCount: norm.starterPrompts.length,
            codeHashShort,
            owaspEvaluations,
            owaspMcpCoverage,
            owaspAgentic2026Coverage,
            warnings
        };

        card.markdownSummary = [
            `### 🛡️ AgentGuard Trust Card — ${card.name} (\`${card.id}\` v${card.version})`,
            `- **판정**: ✅ 통과 · **유형**: \`${card.type}\` · **위험도**: \`${card.riskLevel}\` · **품질**: \`${card.qualityGrade} (${card.qualityScore}점)\``,
            `- **실행 사양**: \`${card.hardwareTier}\` · **결과물 포맷**: \`${card.artifactType}\` · **사전 승인(HITL)**: ${card.requiresConfirmation ? "필수" : "자동 허용"}`,
            `- **권한**: ${card.permissions.length > 0 ? card.permissions.join(", ") : "read_only"} · **시크릿 참조**: ${card.requiredSecrets.length > 0 ? card.requiredSecrets.join(", ") : "없음"}`,
            `- **무결성(SHA-256)**: \`${card.codeHashShort}...\` · **OWASP MCP 대응**: \`MCP01~MCP07\``
        ].join("\n");

        return card;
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
                starterPrompts: pkg.agent.starterPrompts,
                artifactType: pkg.agent.artifactType,
                requiredSecrets: pkg.agent.requiredSecrets,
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
            if (/(?:^|[\\/])__pycache__(?:[\\/]|$)|\.(?:pyc|pyo)$/i.test(String(filename).trim())) {
                throw new Error(`[공급망 차단 - SkillSpector SC8] 패키지 무결성 목록에 컴파일된 바이트코드(.pyc/.pyo) 또는 __pycache__ 파일('${filename}')을 포함할 수 없습니다.`);
            }
            files[filename] = sha256Hex(filesMap[filename] ?? "");
        }
        return {
            algorithm: "sha256",
            files
        };
    }

    /**
     * [Google A2A 프로토콜 호환 브릿지]
     * 검증을 통과한 에이전트를 Google Agent2Agent(A2A) 표준 agent-card.json 형식으로 변환
     */
    static toA2AAgentCard(manifest, code = "", options = {}) {
        const inspection = this.inspect(manifest, code, options);
        if (!inspection.success) {
            throw new Error(`A2A Agent Card 변환 실패 (${inspection.stage}): ${inspection.summary}`);
        }
        const norm = inspection.structure.normalizedManifest;
        const outputMime = norm.artifactType === "json"
            ? "application/json"
            : (norm.artifactType === "markdown" ? "text/markdown" : "text/plain");
        const skillTags = [norm.type.toLowerCase(), norm.riskLevel.toLowerCase()];
        if (norm.capabilities?.mcpSupport) skillTags.push("mcp");

        const toolDefinitionHash = sha256Hex(JSON.stringify({
            description: norm.description || "",
            skills: norm.skills || [],
            starterPrompts: norm.starterPrompts || [],
            systemPrompt: norm.type === AgentType.AGENTIC ? (manifest.prompt || "") : null,
            inputSchema: norm.type === AgentType.TOOL ? (manifest.inputSchema || { task: "string" }) : null,
            outputSchema: norm.type === AgentType.TOOL ? (manifest.outputSchema || { result: "string" }) : null
        }));

        return {
            protocolVersion: "0.2.6",
            name: norm.name,
            description: norm.description,
            version: norm.version,
            url: options.endpointUrl || `http://127.0.0.1:8000/mcp/agents/${norm.id}`,
            provider: {
                organization: options.organization || "AgentMarketPlatform",
                principalId: norm.agentIdentity.principalId
            },
            capabilities: {
                streaming: false,
                pushNotifications: false,
                stateTransitionHistory: Boolean(norm.auditPolicy?.logToolCalls),
                mcpCompatible: Boolean(norm.capabilities?.mcpSupport),
                humanInTheLoop: Boolean(norm.requiresConfirmation)
            },
            defaultInputModes: ["text/plain", "application/json"],
            defaultOutputModes: [outputMime],
            skills: [
                {
                    id: norm.id,
                    name: norm.name,
                    description: norm.description,
                    tags: skillTags,
                    examples: Array.isArray(norm.starterPrompts) ? norm.starterPrompts : []
                }
            ],
            security: {
                riskLevel: norm.riskLevel,
                defaultDeny: Boolean(norm.guardrails?.defaultDeny),
                requiredSecrets: Array.isArray(norm.requiredSecrets) ? norm.requiredSecrets : [],
                allowedMcpServers: Array.isArray(norm.mcpServers) ? norm.mcpServers : [],
                toolDefinitionHash
            }
        };
    }

    /**
     * [실제 업로드 ZIP 패키지 직접 검증 — Node / Browser 공용 Zero-Dependency]
     * 1. Zip Slip(경로 이탈), Zip Bomb(압축 해제 비율 200배 / 크기 상한), 중복 엔트리, 컴파일 바이트코드(.pyc/__pycache__) 차단
     * 2. Browser Package 1.0(manifest.json + workflow.json) 자동 판별 및 백엔드 1:1 규격 검증
     * 3. 표준 에이전트 ZIP(agent.json/manifest.json + 소스 코드 + requirements.txt + integrity.json) 추출 후 3단계 정적 보안 검증
     *
     * @param {Uint8Array|ArrayBuffer} zipBytes
     * @param {object} [options]
     */
    static async inspectZipPackage(zipBytes, options = {}) {
        const parseOpts = options.browserSupport
            ? {
                maxEntries: BROWSER_PACKAGE_LIMITS.MAX_ENTRIES,
                maxFileBytes: BROWSER_PACKAGE_LIMITS.MAX_JSON_BYTES,
                maxTotalBytes: BROWSER_PACKAGE_LIMITS.MAX_JSON_BYTES * BROWSER_PACKAGE_LIMITS.MAX_ENTRIES,
                maxExpansionRatio: BROWSER_PACKAGE_LIMITS.MAX_EXPANSION_RATIO
            }
            : {
                maxEntries: options.maxEntries ?? ZIP_DEFAULTS.MAX_ENTRIES,
                maxFileBytes: options.maxFileBytes ?? ZIP_DEFAULTS.MAX_FILE_BYTES,
                maxTotalBytes: options.maxTotalBytes ?? ZIP_DEFAULTS.MAX_TOTAL_BYTES,
                maxExpansionRatio: options.maxExpansionRatio ?? ZIP_DEFAULTS.MAX_EXPANSION_RATIO
            };

        const parsed = await parseZipBuffer(zipBytes, parseOpts);
        if (!parsed.valid) {
            return {
                success: false,
                stage: "ZIP",
                errorCode: parsed.errorCode || "ERR_ZIP_INVALID",
                packageType: "UNKNOWN",
                files: [],
                summary: parsed.errors.join(" / "),
                errors: parsed.errors
            };
        }

        const fileEntries = parsed.entries.filter(e => !e.isDirectory);
        const fileNames = fileEntries.map(e => e.name);

        // SkillSpector SC8: ZIP 내부 컴파일 바이트코드(.pyc/.pyo/__pycache__) 전면 차단
        const bytecodeFiles = fileNames.filter(n =>
            /(?:^|[\\/])__pycache__(?:[\\/]|$)|\.(?:pyc|pyo)$/i.test(n)
        );
        if (bytecodeFiles.length > 0) {
            const msg = `[공급망 차단 - SkillSpector SC8] ZIP 패키지에 컴파일된 바이트코드(.pyc/.pyo) 또는 __pycache__가 포함되어 있습니다: ${bytecodeFiles.join(", ")}`;
            return {
                success: false,
                stage: "ZIP",
                errorCode: "ERR_COMPILED_BYTECODE_BLOCKED",
                packageType: "UNKNOWN",
                files: fileNames,
                summary: msg,
                errors: [msg]
            };
        }

        // JFrog LeaderboardCoup: ZIP 내부 번들 node_modules/ 은닉 페이로드 차단
        const nodeModulesFiles = fileNames.filter(n =>
            /(?:^|[\\/])node_modules(?:[\\/]|$)/i.test(n)
        );
        if (nodeModulesFiles.length > 0) {
            const msg = `[공급망 차단 - LeaderboardCoup / Skill Dropper] ZIP 패키지에 번들된 node_modules/ 디렉터리(${nodeModulesFiles.slice(0, 3).join(", ")})는 난독화 페이로드 은닉 위험으로 허용되지 않습니다.`;
            return {
                success: false,
                stage: "ZIP",
                errorCode: "ERR_SKILL_DROPPER_BLOCKED",
                packageType: "UNKNOWN",
                files: fileNames,
                summary: msg,
                errors: [msg]
            };
        }

        const strictDecoder = new TextDecoder("utf-8", { fatal: true });
        const decodeUtf8 = (entry) => {
            try {
                return strictDecoder.decode(entry.data).replace(/^\uFEFF/, "");
            } catch {
                throw new Error(`파일 '${entry.name}'은 올바른 UTF-8 텍스트 인코딩이 아닙니다.`);
            }
        };

        // 1) Browser Package 1.0 판별 (options.browserSupport === true 또는 루트 manifest.json + workflow.json)
        const hasRootManifest = fileEntries.some(e => e.name === "manifest.json");
        const hasRootWorkflow = fileEntries.some(e => e.name === "workflow.json");
        let isBrowserPkg = Boolean(options.browserSupport);
        let parsedRootManifest = null;

        if (hasRootManifest && hasRootWorkflow) {
            try {
                const strictRoot = this.parseJsonStrict(decodeUtf8(fileEntries.find(e => e.name === "manifest.json")));
                if (strictRoot.ok) {
                    parsedRootManifest = strictRoot.value;
                    if (parsedRootManifest && parsedRootManifest.runtime === "sequential-json") {
                        isBrowserPkg = true;
                    }
                }
            } catch {
                // 아래 분기에서 정확한 JSON 파싱 오류 보고
            }
        }

        if (isBrowserPkg) {
            const allowedSet = new Set(BROWSER_PACKAGE_LIMITS.ALLOWED_FILES);
            const hasExtraOrDir = parsed.entries.some(e => e.isDirectory || !allowedSet.has(e.name))
                || fileEntries.length !== BROWSER_PACKAGE_LIMITS.MAX_ENTRIES;
            if (hasExtraOrDir) {
                const msg = "Browser ZIP에는 루트의 manifest.json과 workflow.json만 한 번씩 들어갈 수 있습니다.";
                return {
                    success: false,
                    stage: "BROWSER_PACKAGE",
                    errorCode: "ERR_BROWSER_PACKAGE_INVALID",
                    packageType: "BROWSER_PACKAGE_1_0",
                    files: fileNames,
                    summary: msg,
                    errors: [msg]
                };
            }

            const oversized = fileEntries.find(e => e.uncompressedSize > BROWSER_PACKAGE_LIMITS.MAX_JSON_BYTES);
            if (oversized) {
                const msg = `Browser ZIP의 JSON 파일('${oversized.name}')이 128KB 제한을 초과했습니다.`;
                return {
                    success: false,
                    stage: "BROWSER_PACKAGE",
                    errorCode: "ERR_ZIP_BOMB",
                    packageType: "BROWSER_PACKAGE_1_0",
                    files: fileNames,
                    summary: msg,
                    errors: [msg]
                };
            }

            let manifestDoc, workflowDoc;
            try {
                if (parsedRootManifest) {
                    manifestDoc = parsedRootManifest;
                } else {
                    const mStrict = this.parseJsonStrict(decodeUtf8(fileEntries.find(e => e.name === "manifest.json")));
                    if (!mStrict.ok) throw new Error(mStrict.error);
                    manifestDoc = mStrict.value;
                }
                const wStrict = this.parseJsonStrict(decodeUtf8(fileEntries.find(e => e.name === "workflow.json")));
                if (!wStrict.ok) throw new Error(wStrict.error);
                workflowDoc = wStrict.value;
            } catch (e) {
                const msg = `Browser ZIP JSON 파싱 실패: ${e.message}`;
                return {
                    success: false,
                    stage: "BROWSER_PACKAGE",
                    errorCode: "ERR_BROWSER_PACKAGE_INVALID",
                    packageType: "BROWSER_PACKAGE_1_0",
                    files: fileNames,
                    summary: msg,
                    errors: [msg]
                };
            }

            const bpRes = this.validateBrowserPackage(manifestDoc, workflowDoc, options.agentMeta || null);
            if (!bpRes.valid) {
                return {
                    success: false,
                    stage: "BROWSER_PACKAGE",
                    errorCode: bpRes.errorCode || "ERR_BROWSER_PACKAGE_INVALID",
                    packageType: "BROWSER_PACKAGE_1_0",
                    files: fileNames,
                    browserPackage: bpRes,
                    summary: bpRes.errors.join(" / "),
                    errors: bpRes.errors
                };
            }

            return {
                success: true,
                stage: "PASSED",
                errorCode: null,
                packageType: "BROWSER_PACKAGE_1_0",
                files: fileNames,
                archiveStats: {
                    archiveSize: parsed.archiveSize,
                    totalUncompressedSize: parsed.totalUncompressedSize,
                    entryCount: fileEntries.length
                },
                manifest: manifestDoc,
                workflow: workflowDoc,
                browserPackage: bpRes,
                summary: `Browser Package 1.0 검증 통과 (${bpRes.stepCount}단계 워크플로우)`
            };
        }

        // 2) 표준 에이전트 ZIP 패키지 (루트 또는 단일 최상위 폴더 지원)
        const nonMacEntries = fileEntries.filter(e => !e.name.startsWith("__MACOSX/") && !e.name.endsWith("/.DS_Store") && e.name !== ".DS_Store");
        let stripPrefix = "";
        if (nonMacEntries.length > 0 && nonMacEntries.every(e => e.name.includes("/"))) {
            const firstSeg = nonMacEntries[0].name.split("/")[0] + "/";
            if (nonMacEntries.every(e => e.name.startsWith(firstSeg))) {
                stripPrefix = firstSeg;
            }
        }

        const relMap = new Map();
        for (const entry of nonMacEntries) {
            const relName = stripPrefix ? entry.name.slice(stripPrefix.length) : entry.name;
            relMap.set(relName, entry);
        }

        // [Claude-BugHunter hunt-file-upload · SkillShield 비교 보강] ZIP 내부 .env·셸·실행 파일·악성 SVG/HTML·설정 파일(.mcp.json/yaml/toml) 사전 검사
        for (const [relName, entry] of relMap.entries()) {
            if (/(?:^|\/)\.env(?:\.(?!example$|sample$|template$)[^/]+)?$/i.test(relName)) {
                const msg = `[ZIP 환경파일 차단] 민감 자격증명이 포함될 수 있는 환경 파일('${relName}')은 패키지에 포함할 수 없습니다.`;
                return {
                    success: false,
                    stage: "ZIP",
                    errorCode: "ERR_SECRET_LEAK",
                    packageType: "STANDARD_AGENT",
                    files: fileNames,
                    summary: msg,
                    errors: [msg]
                };
            }
            if (/\.(?:sh|bash|bat|cmd|ps1|vbs|exe|dll|so)$/i.test(relName)) {
                const msg = `[ZIP 실행 스크립트 차단] 허용되지 않은 셸·실행 파일('${relName}')이 ZIP 패키지에 포함되어 있습니다.`;
                return {
                    success: false,
                    stage: "ZIP",
                    errorCode: "ERR_SKILL_DROPPER_BLOCKED",
                    packageType: "STANDARD_AGENT",
                    files: fileNames,
                    summary: msg,
                    errors: [msg]
                };
            }
            if (/\.(?:svg|html?|xhtml)$/i.test(relName)) {
                let markup = "";
                try {
                    markup = decodeUtf8(entry);
                } catch {
                    markup = "";
                }
                if (/<script\b|\bon(?:load|error|click|mouseover|focus)\s*=|javascript:/i.test(markup)) {
                    const msg = `[ZIP XSS 차단] ZIP 내부 '${relName}' 파일에서 스크립트 실행(<script>/이벤트 핸들러)이 감지되었습니다.`;
                    return {
                        success: false,
                        stage: "ZIP",
                        errorCode: "ERR_ZIP_INVALID",
                        packageType: "STANDARD_AGENT",
                        files: fileNames,
                        summary: msg,
                        errors: [msg]
                    };
                }
            }
            if (/(?:^|\/)(?:\.?mcp\.json|docker-compose(?:\.[^/]+)?\.ya?ml)$|\.(?:ya?ml|toml)$/i.test(relName)) {
                let cfgText = "";
                try {
                    cfgText = decodeUtf8(entry);
                } catch {
                    cfgText = "";
                }
                if (cfgText) {
                    for (const sec of BLOCKED_SECRET_PATTERNS) {
                        if (sec.regex.test(cfgText)) {
                            const msg = `[ZIP 설정 시크릿 차단] '${relName}' 파일에 하드코딩된 자격증명(${sec.name})이 포함되어 있습니다.`;
                            return {
                                success: false,
                                stage: "ZIP",
                                errorCode: "ERR_SECRET_LEAK",
                                packageType: "STANDARD_AGENT",
                                files: fileNames,
                                summary: msg,
                                errors: [msg]
                            };
                        }
                    }
                    for (const cfg of [...BLOCKED_MCP_CONFIG_PATTERNS, ...BLOCKED_ENV_PERSISTENCE_TLS_PATTERNS]) {
                        if (cfg.regex.test(cfgText)) {
                            const msg = `[ZIP 설정 보안 차단] '${relName}' 파일에서 위험 설정(${cfg.label})이 감지되었습니다.`;
                            return {
                                success: false,
                                stage: "ZIP",
                                errorCode: "ERR_INSECURE_MCP_CONFIG",
                                packageType: "STANDARD_AGENT",
                                files: fileNames,
                                summary: msg,
                                errors: [msg]
                            };
                        }
                    }
                    for (const drop of BLOCKED_SKILL_DROPPER_PATTERNS) {
                        if (drop.regex.test(cfgText)) {
                            const msg = `[ZIP 설정 드로퍼 차단] '${relName}' 파일에서 원격 드로퍼(${drop.label})가 감지되었습니다.`;
                            return {
                                success: false,
                                stage: "ZIP",
                                errorCode: "ERR_SKILL_DROPPER_BLOCKED",
                                packageType: "STANDARD_AGENT",
                                files: fileNames,
                                summary: msg,
                                errors: [msg]
                            };
                        }
                    }
                }
            }
        }

        const manifestEntry = relMap.get("manifest.json") || relMap.get("agent.json");
        if (!manifestEntry) {
            const msg = "ZIP 패키지 내부에서 manifest.json 또는 agent.json을 찾을 수 없습니다.";
            return {
                success: false,
                stage: "ZIP",
                errorCode: "ERR_ZIP_INVALID",
                packageType: "STANDARD_AGENT",
                files: fileNames,
                summary: msg,
                errors: [msg]
            };
        }

        let manifest;
        try {
            const strictParsed = this.parseJsonStrict(decodeUtf8(manifestEntry));
            if (!strictParsed.ok) {
                throw new Error(strictParsed.error);
            }
            manifest = strictParsed.value;
        } catch (e) {
            const msg = `ZIP 내부 ${manifestEntry.name} 파싱 실패: ${e.message}`;
            return {
                success: false,
                stage: "ZIP",
                errorCode: "ERR_SCHEMA_INVALID",
                packageType: "STANDARD_AGENT",
                files: fileNames,
                summary: msg,
                errors: [msg]
            };
        }

        // requirements.txt 자동 주입 (manifest에 의존성 목록이 없는 경우)
        const reqEntry = relMap.get("requirements.txt");
        if (reqEntry && !manifest.dependencies && !manifest.requirements) {
            try {
                const reqLines = decodeUtf8(reqEntry)
                    .split(/\r?\n/)
                    .map(l => l.trim())
                    .filter(l => l && !l.startsWith("#"));
                if (reqLines.length > 0) {
                    manifest = { ...manifest, requirements: reqLines };
                }
            } catch (e) {
                return {
                    success: false,
                    stage: "ZIP",
                    errorCode: "ERR_ZIP_INVALID",
                    packageType: "STANDARD_AGENT",
                    files: fileNames,
                    summary: e.message,
                    errors: [e.message]
                };
            }
        }

        // [JFrog LeaderboardCoup 반영] ZIP 내 SKILL.md / skills/*.md 지침 파일 자동 결합 스캔
        const skillMdEntries = [];
        for (const [relPath, entry] of relMap.entries()) {
            if (/(?:^|\/)skill\.md$/i.test(relPath) || /^skills\/.+\.md$/i.test(relPath)) {
                skillMdEntries.push(entry);
            }
        }
        if (skillMdEntries.length > 0) {
            const existingSkills = Array.isArray(manifest.skills)
                ? [...manifest.skills]
                : (typeof manifest.skills === "string" && manifest.skills.trim() ? [manifest.skills.trim()] : []);
            for (const sm of skillMdEntries) {
                try {
                    const mdText = decodeUtf8(sm).trim();
                    if (mdText) existingSkills.push(mdText);
                } catch {
                    // 바이너리/비UTF-8 SKILL.md는 무시하지 않고 에러 반환
                    const msg = `ZIP 내부 스킬 문서('${sm.name}')가 유효한 UTF-8 텍스트가 아닙니다.`;
                    return {
                        success: false,
                        stage: "ZIP",
                        errorCode: "ERR_ZIP_INVALID",
                        packageType: "STANDARD_AGENT",
                        files: fileNames,
                        summary: msg,
                        errors: [msg]
                    };
                }
            }
            manifest = { ...manifest, skills: existingSkills };
        }

        // integrity.json이 포함된 경우 SHA-256 무결성 검증
        let integrityCheck = { present: false, valid: true, errors: [] };
        const integrityEntry = relMap.get("integrity.json");
        if (integrityEntry) {
            integrityCheck.present = true;
            try {
                const igStrict = this.parseJsonStrict(decodeUtf8(integrityEntry));
                if (!igStrict.ok) throw new Error(igStrict.error);
                const ig = igStrict.value;
                if (ig.algorithm !== "sha256" || !ig.files || typeof ig.files !== "object") {
                    integrityCheck.valid = false;
                    integrityCheck.errors.push("integrity.json 형식이 올바르지 않습니다 (algorithm=sha256, files 객체 필요).");
                } else {
                    for (const [fname, expectedHash] of Object.entries(ig.files)) {
                        const target = relMap.get(fname);
                        if (!target) {
                            integrityCheck.valid = false;
                            integrityCheck.errors.push(`integrity.json에 명시된 파일('${fname}')이 ZIP에 없습니다.`);
                            continue;
                        }
                        const actualHash = sha256Hex(target.data);
                        if (actualHash !== String(expectedHash).toLowerCase()) {
                            integrityCheck.valid = false;
                            integrityCheck.errors.push(`파일 '${fname}'의 SHA-256 해시가 변조되었습니다.`);
                        }
                    }
                }
            } catch (e) {
                integrityCheck.valid = false;
                integrityCheck.errors.push(`integrity.json 검증 실패: ${e.message}`);
            }

            if (!integrityCheck.valid) {
                return {
                    success: false,
                    stage: "INTEGRITY",
                    errorCode: "ERR_INTEGRITY_MISMATCH",
                    packageType: "STANDARD_AGENT",
                    files: fileNames,
                    integrityCheck,
                    summary: integrityCheck.errors.join(" / "),
                    errors: integrityCheck.errors
                };
            }
        }

        // entrypoint 및 ZIP 내 모든 스크립트 파일(.py/.js/.mjs/.ts) 정적 스캔 결합 (은닉 헬퍼 스크립트 우회 방지)
        const entrypoint = typeof manifest.entrypoint === "string" && manifest.entrypoint.trim()
            ? manifest.entrypoint.trim().replace(/\\/g, "/")
            : "agent.py";
        const codeParts = [];
        const scannedSourceFiles = [];

        const entryCodeFile = relMap.get(entrypoint);
        if (entryCodeFile) {
            try {
                codeParts.push(decodeUtf8(entryCodeFile));
                scannedSourceFiles.push(entrypoint);
            } catch (e) {
                return {
                    success: false,
                    stage: "ZIP",
                    errorCode: "ERR_ZIP_INVALID",
                    packageType: "STANDARD_AGENT",
                    files: fileNames,
                    summary: e.message,
                    errors: [e.message]
                };
            }
        }

        for (const [relName, entry] of relMap.entries()) {
            if (relName === entrypoint) continue;
            if (/\.(?:py|js|mjs|cjs|ts)$/i.test(relName)) {
                try {
                    codeParts.push(`\n# [ZIP additional source: ${relName}]\n` + decodeUtf8(entry));
                    scannedSourceFiles.push(relName);
                } catch (e) {
                    return {
                        success: false,
                        stage: "ZIP",
                        errorCode: "ERR_ZIP_INVALID",
                        packageType: "STANDARD_AGENT",
                        files: fileNames,
                        summary: e.message,
                        errors: [e.message]
                    };
                }
            }
        }

        const combinedCode = codeParts.join("\n");
        const inspection = this.inspect(manifest, combinedCode, options);

        return {
            ...inspection,
            packageType: "STANDARD_AGENT",
            files: fileNames,
            scannedSourceFiles,
            integrityCheck,
            archiveStats: {
                archiveSize: parsed.archiveSize,
                totalUncompressedSize: parsed.totalUncompressedSize,
                entryCount: fileEntries.length
            },
            manifest,
            code: combinedCode
        };
    }
}
