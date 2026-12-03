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

### 2. 3단계 검증 파이프라인
* **1단계 구조 검사 (Structure)**:
  * 필수 메타데이터(`id`, `name`/`agentName`, `description`), 스키마 유효성, 타입별 필수 요소 확인
  * **최소 권한 원칙**: 와일드카드(`*`, `all`) 포괄 권한 차단
  * **장기 파이프라인 안전 제어**: `pipelineSteps` 최대 10단계 제한 및 `CRITICAL` 파이프라인 내 승인 체크포인트(`requireApproval: true`) 강제
  * **비용/보안 가드레일 정규화**: `executionLimits`(`maxLoops`, `maxCallsPerMinute`, `preferLocalLlm`), `guardrails`(`requireApprovalBeforeExternalCall`, `sandboxRequired`), `auditPolicy` 자동 부여
* **2단계 코드 보안 (Security - 피클 사태·해킹·비용 폭증·랜섬웨어 방어)**:
  * 시스템 파괴·동적 우회 함수(`os.system`, `subprocess`, `eval`, `importlib.import_module`) 차단
  * **비인가 매크로/스크래핑 라이브러리(`selenium`, `playwright`, `pyautogui` 등) 마켓 등록 차단**
  * **취약점 스캐닝·원격 제어 모듈(`socket`, `scapy`, `nmap`, `paramiko` 등) 차단**
  * **무한 루프(`while True`) 및 대량 파괴 코드(`shutil.rmtree`, `DROP TABLE` 등) 차단**
  * **비인간 아이덴티티(NHI) 보호**: 하드코딩된 API 키(`sk-`, `AIza`, `ghp_`, `AKIA`) 노출 및 `os.environ` 일괄 덤프 차단
* **3단계 프롬프트/메타데이터 보안 (Prompt Security - Tool Poisoning 방어)**:
  * `AGENTIC`의 `prompt`뿐 아니라 `TOOL`/`AGENTIC` 공통으로 `description`, `inputSchema`, `outputSchema` 내 탈옥·지시 무시·기밀 유출 문구 검출

### 3. 위험도 3단계 자동 분류 (Tiered Risk Assessment)
* `LOW` (단순 연산, 텍스트 요약): 자동 실행 허용
* `MEDIUM` (파일 저장, `write`/`network` 권한): 알림 배너
* `CRITICAL` (결제, 예약, 개인정보, `shell`/`exec`/`auth`/`delete` 권한): **Human-in-the-Loop(사용자 승인), 격리 실행(`sandboxRequired`), 감사 로그(`auditPolicy`) 필수 강제**

### 4. 의존성 번들러 & 표준 패키징 (Schema v2.2.0)
* `AGENTIC` 에이전트가 요구하는 하위 `TOOL` 에이전트들을 묶음(Bundle)으로 패키징.
* `buildDownloadPackage()`는 브라우저·Node.js 공용 **순수 JS SHA-256 무결성 해시(`integrity.codeHash`, `packageHash`)**와 가드레일·감사 정책을 포함해 빌드.

---

## 💻 CLI 실행 및 테스트

```powershell
# 1. 종합 단위 테스트 실행 (15개 시나리오)
node agent-validator/test.js

# 2. 로컬 에이전트 패키지 즉시 검증 (CLI - manifest.json / agent.json 모두 지원)
node agent-validator/cli.js agents/text_analyzer
node agent-validator/cli.js agents/policy_risk_analyzer
```

---

## 🤝 다른 파트 조원 연동 방법

### 1번 조원 (웹 프론트엔드)
사용자가 마켓에 에이전트를 업로드할 때 브라우저에서 즉시 유효성을 검사할 수 있습니다:
```javascript
import { AgentValidator } from "../agent-validator/validator.js";

const result = AgentValidator.inspect(manifest, code);
if (!result.success) {
    alert(`업로드 반려: ${result.summary}`);
}
```

### 2번 조원 (Spring Boot 백엔드)
* 업로드 API(`POST /api/agents`)에서 검증 실패 시 반환할 표준 에러 응답 및 에이전트 메타데이터 규격을 `AgentValidator`의 스키마와 1:1로 매핑하여 사용합니다.

### 4번 조원 (로컬 FastMCP 서버)
* 다운로드된 `agent.json`의 `toolBinding` 규격을 그대로 읽어 FastMCP 서버에 도구로 자동 등록합니다.
