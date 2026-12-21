# [AgentMarketPlatform] 에이전트 표준 검증 엔진 & 규격 모듈 (3번 파트)

> **담당**: 3번 파트 (`Jeongkihoon`)  
> **위치**: `agent-validator/`  
> **역할**: 에이전트 유형 규격화, 업로드 3단계 검증 엔진, 다운로드 패키징 및 의존성 번들링

---

## 📌 3번 파트 핵심 역할 및 설계 배경

마켓플레이스 플랫폼에서 웹 브라우저가 직접 무겁게 에이전트를 실행하는 대신, **"검증된 안전한 에이전트를 유통하고, 사용자가 다운로드하여 본인의 LLM(MCP/API Key)에 바로 붙여 쓸 수 있게 한다"**는 아키텍처에 맞춰 설계된 핵심 검증 모듈입니다.

특히 **AI 에이전트(피클) 코레일·항공사 차단 사태**와 최근 기업들의 미승인 에이전트 차단 확산에 대응해 비인가 매크로/스크래핑(`BLOCKED_MACRO_MODULES`)을 등록 전에 정적으로 차단하고, 프롬프트·메타데이터 오염 검사(`metadataCorpus`)와 위험도별 정책 설정값(`requiresConfirmation`, `agentIdentity`, `guardrails`, `privacyPolicy`)을 표준 패키지에 기록합니다.

> **참고 (현재 구현 범위)**: `Kill Switch`, `agentIdentity`, `requiresConfirmation`(HITL), `Dry-Run`/롤백, 서킷 브레이커, `Local-First SLM`(브라우저 실행은 개발 범위 제외 · 권장 설정값만 유지), `sandboxRequired`, `sensitiveDataFlag` 등은 현재 검증 모듈이 패키지에 기록하는 **정책 설정값**이며, 백엔드·Connector 실행 단계에서 이를 강제하는 연동은 남은 과제입니다. (`runtime.js`는 로컬 정책 집행 프로토타입이며 타 파트 연동 전, 웹(1번)·백엔드(2번) 업로드 경로의 `validator.js` 직접 호출 연동도 계획 단계입니다.)

---

## 🛠️ 주요 제공 기능

```mermaid
flowchart TD
    Upload["에이전트 업로드"] --> S1["1단계: 구조 검사 (TOOL vs AGENTIC 판별)"]
    S1 --> S2["2단계: 보안 검사 (매크로/시스템 코드 차단)"]
    S2 --> S3["3단계: 프롬프트 검사 (탈옥/인젝션 차단)"]
    S3 --> Pass["검증 완료 (위험도 산정: LOW/MED/CRITICAL)"]
    Pass --> Download["다운로드 패키지 빌드 (agent.json / 번들링)"]
```

### 1. 에이전트 유형 이원화
* **도구형 (`TOOL`)**: LLM이 Function Calling으로 호출하는 단일 함수. `inputSchema`, `outputSchema`, `run(task)` 진입점 필수.
* **에이전틱 AI (`AGENTIC`)**: 목표와 프롬프트를 가진 자율형 비서. `prompt`, `requiredTools`, `pipelineSteps`(순차 파이프라인), `modelRecommendation` 명세.

### 2. 3단계 검증 파이프라인 (Keep & Drop 기준 반영)
* **1단계 구조 검사 (Structure)**:
  * 필수 메타데이터(`id`, `name`/`agentName`, `description`), 스키마 유효성, 타입별 필수 요소 확인
  * **최소 권한 · MCP Allowlist**: 와일드카드(`*`, `all`) 포괄 권한 및 `guardrails.allowedDomains` 와일드카드 차단, 사전 승인된 표준 MCP(`ALLOWED_MCP_SERVERS`: `paper_summarizer`, `notion`, `google_calendar`, `file_reader` 등)만 허용
  * **Zero-Touch · 과도한 범위 제외**: 완전 무인(`zeroTouch`) 모드 차단, 자체 대형 모델 호스팅(`selfHostLargeModel`) 차단, `Local-First SLM` 비활성화 시 `allowCloudFallback` 명시 필수
  * **단순 순차 파이프라인 제어**: 복잡한 조건 분기/반복(`branch`, `loop`) 차단, 순차 단계 최대 10단계 제한, 다단계/`CRITICAL` 시 `requireApproval: true` 필수 및 과다 승인(4회 이상) 피로도 최적화 경고
  * **품질 게이트 · 라이선스 · 사칭 · 순환 참조 차단**: 빈 설명 저품질 래퍼 차단, `qualityReport`(0~100점 / `A·B·C` 등급), `SemVer(1.0.0)` 및 의존성 버전 핀닝(`==`) 권고, **카피레프트(`GPL`/`AGPL`/`SSPL`) 및 비상업(`CC-BY-NC`) 라이선스 차단**, **OWASP MCP04 공식 도구 ID 사칭(Typosquatting) 차단**, **자기·다단계 순환 참조(Circular Dependency) DFS 탐지**
  * **실행·서킷브레이커·위임·개인정보 정책 정규화**: `executionLimits`(`maxLoops` 기본 5/최대 20, `timeoutMs` 기본 30000/최대 60000, `maxTokensPerRun` 기본 4096/최대 32768, `circuitBreaker`), `skills` 및 `capabilities`(`webMcpCompatible`), `slmProfile`(`Q4_K_M`, `maxWeightMemoryMb: 2048`, `hardwareTier`, `fallbackMode`), `guardrails`(`defaultDeny`, `workspaceOnly`, `tenantIsolation`, `protectSystemPrompt`, `dryRunSupported`, `rollbackPolicy`), `agentIdentity`(`delegationPolicy`, `impersonationAllowed: false`), `compliance`(`mandatePolicy`), `privacyPolicy`, `monitoringPolicy`, `cachePolicy` 자동 부여
* **2단계 코드 보안 (Security - 주석 오탐 방지 · 최신 CVE · 공급망 방어)**:
  * **주석·docstring·문자열 리터럴 오탐 방지 (`stripCommentsForStaticScan` · `stripStringLiteralsForCallScan`)**: Python `#` 주석, 단독 `"""..."""` docstring, 일반 문자열 리터럴 내 예시 문구(`msg = "eval(x) 사용 금지"`) 오탐을 제거하되, 주석 내 API 키·주민번호 유출 및 실제 `eval()` 호출은 차단 유지
  * 시스템 파괴·동적 우회 함수(`os.system`, `subprocess`, `eval`, `importlib.import_module`) 및 난독화 우회(`getattr(os/builtins,...)`, `globals()['__builtins__']`, `chr()` 조합, `rot13`) 차단
  * **비인가 매크로/스크래핑(`selenium`, `playwright`, `pyautogui` 등)** · **취약점 스캐닝/원격 제어(`socket`, `scapy`, `nmap`, `paramiko` 등)** · **자체 모델 서빙(`vllm`, `deepspeed`)** · **무한 루프(`while True`)** · **파괴 코드(`shutil.rmtree`, `DROP TABLE`)** 차단 (`CVE-2026-125271` 대소문자·공백·하이픈/언더바 정규화 비교 적용)
  * **최신 공급망·MCP CVE 방어**: `MIOU` 초기화 전 최상위 네트워크/파일 쓰기, `SSRF`(169.254.169.254 · localhost · 사설망), `CVE-2026-150804` 경로 이탈(`../`, `/etc/passwd`), `CVE-2026-150238` 단순 접두어(`startswith`) 형제 폴더 우회, `Agent Takeout` 채굴기(`stratum+tcp`, `xmrig`), `Bloom Security` Skill Rotsquatting(버전 미고정 `pip`/`npm`/`npx`/`uvx`), `CVE-2026-152979` / `FastMCP` 취약 설정(`ALLOW_GLOBAL_CRED_FALLBACK`, `dns_rebinding_protection=False`), `CVE-2026-55581` 원시 셸(`/bin/bash`·`cmd.exe`) 호출, `CVE-2026-42856` `0.0.0.0` 전체 바인딩, `NVIDIA SkillSpector SC8` 컴파일 바이트코드(`.pyc`/`.pyo`·`__pycache__`) 패키징 차단 및 `Semgrep` `stdout` 시크릿 로깅 경고
  * **OWASP MCP Top 10 (`MCP01~MCP07`) 매핑**: `buildTrustCard()`, `benchmark.js`, `demo.html` 리포트 탭 전반에 MCP 특화 위협 대응 현황 제공
  * **비인간 아이덴티티(NHI) & 개인정보(PII) 보호**: API 키(`sk-`, `AIza`, `ghp_`, `AKIA`)·주민등록번호 하드코딩 및 `os.environ` 일괄 덤프 차단 + `AgentValidator.redactPii()` 마스킹 유틸 제공
  * **표준 에러 코드 (`inspect().errorCode`)**: `ERR_KILL_SWITCH_BLOCKED`, `ERR_RESERVED_ID`, `ERR_SCHEMA_INVALID`, `ERR_MACRO_BLOCKED`, `ERR_SECRET_LEAK`, `ERR_FORBIDDEN_CALL`, `ERR_PROMPT_INJECTION` 등 표준 에러 코드 직접 반환
* **3단계 프롬프트/메타데이터 보안 (Prompt Security - Tool Poisoning · 간접 인젝션 방어)**:
  * `AGENTIC`의 `prompt`뿐 아니라 `TOOL`/`AGENTIC` 공통으로 `description`, `skills`, `starterPrompts`, `inputSchema`, `outputSchema` 전체(`metadataCorpus`)에서 탈옥·지시 무시·시스템 프롬프트 유출(`OWASP LLM07`)·MCP 도구 출력 경유 간접 프롬프트 인젝션(`<IMPORTANT>` 태그 등) 검출

### 3. 위험도 3단계 자동 분류 (Tiered Risk Assessment — 정책 설정값 생성)
* `LOW` (단순 연산, 텍스트 요약): 기본 정책 설정값 부여
* `MEDIUM` (파일 수정·저장, `write`/`network` 권한): `requiresConfirmation: true`, `sandboxRequired: true` 정책 설정값 기록
* `CRITICAL` (결제, 예약, 개인정보, `shell`/`exec`/`auth`/`delete` 권한, 또는 `webMcpHints.consequentialHint: true`): `requiresConfirmation: true`, `sandboxRequired: true`, `privacyPolicy.sensitiveDataFlag: true`, `auditPolicy` 정책 설정값 기록

### 4. 의존성 번들러 · 표준 패키징 (`Schema v2.2.0`) · IETF PEDIGREE & A2A 변환
* `AGENTIC` 에이전트가 요구하는 하위 `TOOL` 에이전트들을 묶음(Bundle)으로 패키징.
* `buildDownloadPackage()`는 **에이전트 독립 신원(`agentIdentity`)**, **순수 JS SHA-256 무결성 해시(`codeHash`, `toolDefinitionHash` Rug-Pull 핀닝, `packageHash`)** 를 포함해 빌드하며 `verifyPackageIntegrity()`, `revalidatePackage()`, `compareVersionSecurity()`, `checkKillSwitch()`로 변조·권한 상승·긴급 차단을 검증 가능.
* `validateDelegationScope()`(IETF PEDIGREE 권한 단조 축소·`principal` 고정·부모 해시 체인 검증), `buildTrustCard()`(보안 성적표), `toA2AAgentCard()`(Google A2A `v0.2.6` 변환) 지원.

---

## 💻 CLI · 통합 검증 · 브라우저 시연 콘솔

```powershell
# 1. 종합 단위 테스트 실행 (47개 시나리오 · 181건 검증)
node agent-validator/test.js

# 2. 크로스 파트 통합 일관성 검증 (23/23 — agents/ 5종 + 백엔드 DTO + Python 보안 규칙 동기화)
node agent-validator/check-all.js

# 3. 정량적 보안·성능 벤치마크 실행 (자체 46건 정적 분석 기준: 정상 16 · 악성 30, Recall 100% · FPR 0%)
node agent-validator/benchmark.js

# 4. 로컬 정책 집행 런타임 프로토타입 테스트 (12/12)
node agent-validator/runtime.test.js

# 5. 로컬 에이전트 패키지 즉시 검증 및 변환 CLI
node agent-validator/cli.js agents/text_analyzer
node agent-validator/cli.js agents/paper_summarizer --package
node agent-validator/cli.js agents/paper_summarizer --backend-dto
node agent-validator/cli.js agents/paper_summarizer --write-integrity
node agent-validator/cli.js agents/paper_summarizer --trust-card
node agent-validator/cli.js agents/paper_summarizer --a2a-card

# 6. 브라우저 실시간 시연 콘솔 열기 (로컬 HTTP 서버 기준)
python -m http.server 5500
# 접속: http://localhost:5500/agent-validator/demo.html
```

---

## 🤝 다른 파트 조원 연동 방법

### 1번 조원 (웹 프론트엔드)
사용자가 마켓에 에이전트를 업로드할 때 브라우저에서 즉시 유효성을 검사할 수 있습니다(`app.js readForm()` 결과는 `inspectAgentHubForm()`으로 바로 전달 가능):
```javascript
import { AgentValidator } from "../agent-validator/validator.js";

const result = AgentValidator.inspectAgentHubForm(readForm(), code);
if (!result.success) {
    alert(`업로드 반려 [${result.errorCode}]: ${result.summary}`);
}
```

### 2번 조원 (Spring Boot 백엔드)
* 업로드 API(`POST /api/agents`)에서 검증 실패 시 반환할 표준 에러 응답 및 에이전트 메타데이터 규격을 `AgentValidator`의 스키마와 1:1로 매핑하여 사용합니다.

### 4번 조원 (로컬 FastMCP 서버)
* 현재 Connector는 백엔드 `GET /api/agents/{id}/mcp-package`에서 내려받은 `agent.json`을 설치하며, 설치·등록 시에는 `validate_agent_json()`으로 형식과 예약 ID만 검증합니다. `security.py`(AST)와 `integrity.py`(SHA-256)는 진단 화면에서 수동 실행 시 동작하며, `check-all.js`로 3번 `validator.js`와 차단 규칙(14모듈·21호출·2예약 ID)을 동기화합니다.

---

## 📚 참고 보안 기사 및 최신 사례 (2026.11 ~ 12 · 총 21건 요약)

* **플랫폼 차단 · 신원 · 규제**:
  * 경향신문 (2026.11) — '피클' 코레일·항공사 비인가 매크로 차단 (https://www.khan.co.kr/article/202611121711011)
  * 전자신문 (2026.12.13) — 쿠팡·네이버 미승인 에이전트 차단 및 API·AI 보안 부상 (https://www.etnews.com/20261213000046)
  * 연합뉴스·조선일보·바이라인네트워크 (2026.12.14~15) — '모두의 AI' 호출 폭주·010 번호 사칭·책임 쟁점 및 인터넷은행 자동화 규제 (`agentIdentity.impersonationAllowed: false`, `officialApiOnly`, `maxCallsPerMinute`, HITL)
* **글로벌 통제 · 비용 · 감사 통계**:
  * 뉴스1/EY (2026.12.04, 아차사고 99% · 통제 체계 6%), 매일경제 (2026.12.10, https://mai.mk.co.kr/news/briefing/commentary/12232096/culture), GTT KOREA/베인 (2026.11.25, 예상 밖 비용 77%), FinTech Global/NY DFS (2026.12.08~14, Identity Gap · 승인 기록 보관 `auditPolicy.retentionDays`), 동아사이언스/arXiv (2026.12.08~10, RSI-Exam 1.0)
* **해킹 · 랜섬웨어 · MCP CVE 취약점**:
  * 보안뉴스/IA Magazine (2026.11~12, JADEPUFFER 랜섬웨어·대학 서버 해킹), CEO Economy/Group-IB (2026.12.10~15, 금융사 54시간 AI 해킹)
  * Infosecurity Magazine/NVD (2026.12.09~11) — `CVE-2026-95858`, `CVE-2026-13341`, `MIOU` 초기화 전 악성 실행 (`ALLOWED_MCP_SERVERS`, `<IMPORTANT>` 간접 인젝션 차단, `BLOCKED_PREINIT_EXECUTION_PATTERNS`)
  * Orca Router/NVD (2026.12.14) — `CVE-2026-150804` MCP 서버 경로 검증 부재 (`BLOCKED_PATH_TRAVERSAL_PATTERNS`, `entrypoint` 경로 이탈 차단)
* **표준화 · 마켓플레이스 · 빅테크 격리 & SLM**:
  * 과기정통부·NIA AI 에이전트 마켓플레이스 (2026.12.04~05, `revalidatePackage()`, `compareVersionSecurity()`), 구글 워크스페이스 MCP 채택 (2026.11.26), OpenAI Custom GPT 종료·네이버 버드·메타 뮤즈 (2026.12), 오픈AI·MS·엔비디아·노션 '인터오퍼러블 컨텍스트' 출범 (2026.12.14~15), HP Wolf for AI·AWS re:Invent 2026 (2026.12.02~11), 엔비디아 SLM 2.01배 (2026.12.04), MCP Trends Report Zero-Trust (2026.12.13)
