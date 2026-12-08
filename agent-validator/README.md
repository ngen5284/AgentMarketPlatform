# [AgentMarketPlatform] 에이전트 표준 검증 엔진 & 규격 모듈 (3번 파트)

> **담당**: 3번 파트 (`Jeongkihoon`)  
> **위치**: `agent-validator/`  
> **역할**: 에이전트 유형 규격화, 업로드 3단계 검증 엔진, 다운로드 패키징 및 의존성 번들링

---

## 📌 3번 파트 핵심 역할 및 설계 배경

마켓플레이스 플랫폼에서 웹 브라우저가 직접 무겁게 에이전트를 실행하는 대신, **"검증된 안전한 에이전트를 유통하고, 사용자가 다운로드하여 본인의 LLM(MCP/API Key)에 바로 붙여 쓸 수 있게 한다"**는 아키텍처에 맞춰 설계된 핵심 검증 모듈입니다.

특히 **AI 에이전트(피클) 코레일·항공사 차단 사태**의 원인이었던 비인가 매크로/스크래핑을 원천 차단하고, 프롬프트 인젝션 및 중요 작업(결제/예약)에 대한 Human-in-the-Loop 승인을 보장합니다.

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
  * **품질 게이트 · 라이선스 · 순환 참조 차단**: 빈 설명 저품질 래퍼 차단, `qualityReport`(0~100점 / `A·B·C` 등급), `SemVer(1.0.0)` 및 의존성 버전 핀닝(`==`) 권고, **카피레프트 라이선스(`GPL`/`AGPL`/`SSPL`) 차단**, **자기·다단계 순환 참조(Circular Dependency) DFS 탐지**
  * **실행·서킷브레이커·격리·개인정보 정책 정규화**: `executionLimits`(`timeoutMs`, `maxTokensPerRun`, `circuitBreaker`), `skills` 및 `capabilities`(`webMcpCompatible`), `slmProfile`(`Q4_K_M`, `maxWeightMemoryMb: 2048`), `guardrails`(`defaultDeny`, `workspaceOnly`, `tenantIsolation`, `protectSystemPrompt`, `dryRunSupported`, `rollbackPolicy`), `privacyPolicy`, `compliance`, `monitoringPolicy`, `cachePolicy` 자동 부여
* **2단계 코드 보안 (Security - 피클 사태·해킹·비용 폭증·랜섬웨어·PII 방어)**:
  * 시스템 파괴·동적 우회 함수(`os.system`, `subprocess`, `eval`, `importlib.import_module`) 및 난독화 우회(`getattr(os,...)`, `globals()['__builtins__']`, `chr()` 조합, `rot13`) 차단
  * **비인가 매크로/스크래핑 라이브러리(`selenium`, `playwright`, `pyautogui` 등) 마켓 등록 차단**
  * **취약점 스캐닝·원격 제어 모듈(`socket`, `scapy`, `nmap`, `paramiko` 등) 및 자체 모델 서빙(`vllm`, `deepspeed`) 차단**
  * **무한 루프(`while True`) 및 대량 파괴 코드(`shutil.rmtree`, `DROP TABLE` 등) 차단**
  * **비인간 아이덴티티(NHI) & 개인정보(PII) 보호**: API 키(`sk-`, `AIza`, `ghp_`, `AKIA`)·주민등록번호 하드코딩 및 `os.environ` 일괄 덤프 차단 + `AgentValidator.redactPii()` 마스킹 유틸 제공
* **3단계 프롬프트/메타데이터 보안 (Prompt Security - Tool Poisoning 방어)**:
  * `AGENTIC`의 `prompt`뿐 아니라 `TOOL`/`AGENTIC` 공통으로 `description`, `inputSchema`, `outputSchema` 내 탈옥·지시 무시·기밀 유출 문구 검출

### 3. 위험도 3단계 자동 분류 (Tiered Risk Assessment)
* `LOW` (단순 연산, 텍스트 요약): 기본 샌드박스 실행
* `MEDIUM` (파일 수정·저장, `write`/`network` 권한): **HITL 승인 및 격리 실행 강제**
* `CRITICAL` (결제, 예약, 개인정보, `shell`/`exec`/`auth`/`delete` 권한): **Human-in-the-Loop(사용자 승인), 격리 실행(`sandboxRequired`), 감사 로그(`auditPolicy`) 필수 강제**

### 4. 의존성 번들러 & 표준 패키징 (Schema v2.2.0)
* `AGENTIC` 에이전트가 요구하는 하위 `TOOL` 에이전트들을 묶음(Bundle)으로 패키징.
* `buildDownloadPackage()`는 **Local-First SLM 기본 모델**, **에이전트 독립 신원(`agentIdentity`)**, `monitoringPolicy`, `cachePolicy`, **순수 JS SHA-256 무결성 해시(`integrity.codeHash`, `packageHash`)**를 포함해 빌드하며 `verifyPackageIntegrity()` 및 `checkKillSwitch()`로 변조 여부와 사후 긴급 차단(Kill Switch)을 즉시 검증 가능.

---

## 💻 CLI · 통합 검증 · 브라우저 시연 콘솔

```powershell
# 1. 종합 단위 테스트 실행 (26개 시나리오 · 100건 검증)
node agent-validator/test.js

# 2. 크로스 파트 통합 일관성 검증 (agents/ 전체 + 백엔드 DTO + Python 보안 룰 동기화)
node agent-validator/check-all.js

# 3. 정량적 보안·성능 벤치마크 실행 (OWASP 매핑 · 탐지율/오탐률 · 평균 ms 측정)
node agent-validator/benchmark.js

# 4. 로컬 에이전트 패키지 즉시 검증 및 변환 CLI
node agent-validator/cli.js agents/text_analyzer
node agent-validator/cli.js agents/paper_summarizer --package
node agent-validator/cli.js agents/paper_summarizer --backend-dto
node agent-validator/cli.js agents/paper_summarizer --write-integrity

# 5. 브라우저 실시간 시연 콘솔 열기 (로컬 HTTP 서버 기준)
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
    alert(`업로드 반려: ${result.summary}`);
}
```

### 2번 조원 (Spring Boot 백엔드)
* 업로드 API(`POST /api/agents`)에서 검증 실패 시 반환할 표준 에러 응답 및 에이전트 메타데이터 규격을 `AgentValidator`의 스키마와 1:1로 매핑하여 사용합니다.

### 4번 조원 (로컬 FastMCP 서버)
* 다운로드된 `agent.json`의 `toolBinding` 규격을 그대로 읽어 FastMCP 서버에 도구로 자동 등록합니다.
