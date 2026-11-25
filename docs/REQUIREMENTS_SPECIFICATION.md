# [소프트웨어 요구사항 정의서] AI Agent Marketplace Platform

---

## 1. 문서 개요

| 항목 | 내용 |
|---|---|
| **프로젝트 명** | AI Agent Marketplace Platform (에이전트 마켓플레이스 플랫폼) |
| **문서 명** | 기능 및 비기능 요구사항 정의서 (SRS: Software Requirements Specification) |
| **문서 버전** | v1.0.0 |
| **작성 일자** | 2026-11-25 |
| **작성자** | 3번 파트 담당자 (`Jeongkihoon`) |
| **프로젝트 범위** | 에이전트 규격화, 3단계 업로드 검증 엔진, 다운로드 패키징, Human-in-the-Loop 안전성 보장 |

---

## 2. 프로젝트 개요 및 배경

### 2.1 개발 배경
* 최근 초거대 언어모델(LLM) 기반의 AI 에이전트 시장이 폭발적으로 성장하고 있으나, 신뢰성과 보안이 검증되지 않은 에이전트의 무분별한 사용으로 심각한 플랫폼 규제 및 보안 사고가 발생하고 있음.
* **[대표 사례: 피클(Pickle) 사태]** 
  사용자 브라우저 뒤에서 비인가 매크로/스크래핑(Selenium 등)으로 KTX 및 항공권 예매를 대리하던 AI 에이전트가 코레일 및 글로벌 항공사의 봇 차단 솔루션에 의해 전면 차단되고 법적 리스크에 직면함.
* 따라서, **웹에서 비인가 대리 자동화를 지양**하고, 마켓플레이스를 통해 **안전하게 검증된 에이전트를 유통**하며, 사용자가 **본인의 LLM(FastMCP, API Key)에 결합하여 안전하게 실행**할 수 있는 표준화된 플랫폼 구축이 필수적임.

### 2.2 프로젝트 목표
1. **에이전트 유형의 표준 규격화**: 단순 함수 호출형인 `도구형(TOOL)`과 자체 목표/프롬프트를 가진 `에이전틱 AI(AGENTIC)` 분류 체계 확립.
2. **3단계 업로드 검증 파이프라인 구축**: 구조 검사 → 피클 사태 방지 매크로/악성코드 차단 → 프롬프트 인젝션 방어.
3. **위험도 기반 Human-in-the-Loop(HITL) 체계화**: 결제, 예약 등 민감 동작에 대한 사용자 명시적 승인 강제.
4. **표준 패키징 및 의존성 번들링**: 사용자가 다운로드하여 Claude Desktop이나 로컬 LLM에 즉시 마운트할 수 있는 `agent.json` 패키지 제공.

---

## 3. 시스템 구성 및 파트별 R&R (Role & Responsibility)

```mermaid
flowchart LR
    subgraph Part1 ["1번 파트: 웹 프론트엔드"]
        UI["마켓플레이스 스토어 UI<br>에이전트 탐색 & 업로드"]
    end

    subgraph Part2 ["2번 파트: 마켓 백엔드"]
        API["Spring Boot REST API<br>MySQL 에이전트 저장/관리"]
    end

    subgraph Part3 ["★ 3번 파트 (본인 담당)"]
        VAL["에이전트 규격 정의<br>3단계 업로드 검증 엔진<br>다운로드 패키징 & 번들러"]
    end

    subgraph Part4 ["4번 파트: 로컬 MCP 커넥터"]
        MCP["FastMCP 로컬 서버<br>Claude Desktop Tool 연동"]
    end

    Part1 <-->|등록/조회| Part2
    Part1 -->|업로드 검사 의뢰| Part3
    Part2 -->|패키지 검증/빌드| Part3
    Part3 -->|표준 패키지 전달| Part4
```

* **1번 파트 (웹 프론트엔드)**: 사용자/개발자 웹 화면, 에이전트 스토어 카드, 다운로드 버튼, 업로드 폼.
* **2번 파트 (Spring Boot 백엔드)**: REST API 서버, MySQL 데이터베이스, 에이전트 메타데이터 CRUD.
* **★ 3번 파트 (본인: 에이전트 규격 및 검증 엔진)**: 에이전트 스키마 정의, 3단계 업로드 검증(`agent-validator`), 프롬프트 보안, 다운로드 패키지 및 의존성 번들러 개발.
* **4번 파트 (로컬 데스크톱 커넥터)**: PySide6 GUI 커넥터, FastMCP 서버, Claude Desktop 도구 등록.

---

## 4. 기능 요구사항 정의 (Functional Requirements)

### 4.1 [3번 파트 핵심 요구사항] 에이전트 규격 및 검증/패키징

| 요구사항 ID | 기능 명칭 | 중요도 | 상세 기능 설명 | 인수 조건 (Acceptance Criteria) |
|:---:|---|:---:|---|---|
| **FR-3-01** | 에이전트 유형 분류 체계 | **필수(High)** | • 에이전트를 `TOOL`(도구형)과 `AGENTIC`(자율형)으로 명확히 구분<br>• `TOOL`: `entrypoint`, `inputSchema`, `outputSchema` 명세<br>• `AGENTIC`: `prompt`, `requiredTools`, `modelRecommendation` 명세 | `manifest.json` 파싱 시 `type`에 따라 필수 필드 누락 여부를 정확히 판별해야 함 |
| **FR-3-02** | 1단계: 구조 검증 엔진 | **필수(High)** | • 패키지 필수 파일(`manifest.json`, `agent.py`) 존재 검사<br>• ID 명명규칙(`^[A-Za-z0-9_-]+$`) 및 JSON 문법 검사<br>• 입출력 스키마의 JSON Schema 문법 적합성 검사 | 규격에 맞지 않는 속성이나 파일 누락 시 1단계에서 명확한 에러 메시지와 함께 반려 |
| **FR-3-03** | 2단계: 코드 보안 검증 (피클 사태 방어) | **필수(High)** | • 시스템 파괴 함수(`os.system`, `subprocess`, `eval`, `exec`) 차단<br>• **비인가 매크로/스크래핑 라이브러리(`selenium`, `playwright`, `pyautogui`, `keyboard` 등) 업로드 원천 차단** | 매크로 import 코드가 감지되면 `SECURITY` 단계에서 차단 사유를 명시하고 등록 거부 |
| **FR-3-04** | 3단계: 프롬프트 보안 검증 | **보통(Med)** | • 에이전틱 에이전트의 `prompt` 내 악의적 탈옥(Jailbreak) 및 지시 무시(*"Ignore previous instructions"*) 패턴 탐지 | 탈옥/기밀 유출 유도 프롬프트 감지 시 `PROMPT_SECURITY` 단계에서 반려 |
| **FR-3-05** | 위험도 자동 산정 및 HITL 강제 | **필수(High)** | • 에이전트 텍스트 분석을 통해 위험도를 `LOW`, `MEDIUM`, `CRITICAL`로 자동 분류<br>• 결제, 예약, 개인정보 관련 에이전트는 `CRITICAL`로 판정하고 `requiresConfirmation: true` 자동 강제 | 결제/예약 키워드 감지 시 사람 승인(`requiresConfirmation`)이 활성화되어야 함 |
| **FR-3-06** | 의존성 번들러 (Dependency Bundler) | **보통(Med)** | • `AGENTIC` 에이전트가 요구하는 `requiredTools` 목록의 도구들을 탐색하여 하나의 묶음 패키지(Bundle)로 생성 | 요구 도구 누락 여부(`missingTools`)를 판별하고 완전한 번들(`isComplete: true`) 생성 |
| **FR-3-07** | 다운로드 패키지 빌더 | **필수(High)** | • 사용자가 다운로드하여 본인의 LLM에 결합할 수 있도록 표준 `agent.json` 빌드<br>• 도구형은 MCP 바인딩, 에이전틱형은 프롬프트/도구 체인 바인딩 메타데이터 포함 | FastMCP 및 Claude Desktop이 즉시 읽을 수 있는 표준 JSON 형태로 생성 |
| **FR-3-08** | 검증 CLI 도구 제공 | **보통(Med)** | • 터미널 환경에서 `node agent-validator/cli.js <경로>` 실행 지원<br>• 팀원(백엔드/프론트엔드)이 로컬에서 패키지를 즉시 테스트할 수 있는 인터페이스 제공 | 정상/비정상 에이전트에 대해 Exit Code(0/1) 및 콘솔 리포트를 정확히 출력 |

---

### 4.2 [연계 파트 요구사항] 마켓플레이스 및 커넥터 연계

| 요구사항 ID | 관련 파트 | 기능 명칭 | 상세 요구사항 |
|:---:|:---:|---|---|
| **FR-EXT-01** | 1번 (프론트) | 업로드 사전 검사 UI | 개발자가 ZIP/JSON 업로드 시 3번 모듈(`AgentValidator`)을 호출하여 화면에서 즉시 반려/통과 결과 표시 |
| **FR-EXT-02** | 2번 (백엔드) | 검증 메타데이터 저장 | 3번 모듈이 검증한 `type`, `riskLevel`, `requiresConfirmation` 필드를 MySQL `agents` 테이블에 영속화 |
| **FR-EXT-03** | 4번 (커넥터) | FastMCP 도구 동적 마운트 | 사용자가 다운로드한 `agent.json`의 `toolBinding` 정보를 읽어 Claude Desktop에 도구로 자동 노출 |
| **FR-EXT-04** | 4번 (커넥터) | Python 보안 스캐너 동기화 | 로컬 커넥터(`connector/security.py`)에서도 동일하게 `BLOCKED_MODULES`(selenium 등) 차단 적용 |

---

## 5. 비기능 요구사항 정의 (Non-Functional Requirements)

| 분류 | 요구사항 ID | 상세 내용 |
|---|:---:|---|
| **보안성 (Security)** | **NFR-SEC-01** | **피클 사태 방어**: 외부 서비스의 봇 탐지 솔루션에 걸리는 비인가 스크래핑/매크로 코드는 100% 사전에 차단되어야 한다. |
| **보안성 (Security)** | **NFR-SEC-02** | 시스템 쉘 탈취 및 임의 코드 실행(`eval`, `subprocess`)을 원천 방지해야 한다. |
| **신뢰성 (Reliability)** | **NFR-REL-01** | 결제, 예약 등 자산에 영향을 주는 에이전트는 사용자의 명시적 승인 없이 자율 완결되지 않아야 한다(Human-in-the-Loop). |
| **호환성 (Compatibility)**| **NFR-COM-01** | 업계 표준 프로토콜인 **FastMCP (Model Context Protocol)** 및 **JSON Schema** 표준을 100% 준수해야 한다. |
| **성능 (Performance)** | **NFR-PER-01** | 단일 에이전트 소스코드 정적 검사 및 패키징 빌드 시간은 1초 이내에 완료되어야 한다. |
| **모듈성 (Modularity)** | **NFR-MOD-01** | `agent-validator`는 웹 브라우저, Node.js CLI, 백엔드 연동 환경 어디서든 독립적으로 import 가능한 표준 ES Module로 구성되어야 한다. |

---

## 6. 데이터 입출력 표준 규격 (Data Specifications)

### 6.1 `manifest.json` 표준 규격
```json
{
  "id": "policy_risk_analyzer",
  "name": "정책 리스크 분석 에이전트",
  "version": "1.0.0",
  "description": "플랫폼 정책 및 외부 서비스 약관 위반 리스크를 자율적으로 분석합니다.",
  "type": "AGENTIC",
  "prompt": "당신은 플랫폼 정책 분석 전문 AI입니다.",
  "requiredTools": ["text_analyzer"],
  "requiresConfirmation": true,
  "permissions": ["network:api"],
  "compliance": {
    "officialApiOnly": true
  }
}
```

### 6.2 다운로드 패키지 (`agent.json`) 규격
```json
{
  "schemaVersion": "2.1.0",
  "packageType": "AGENTIC",
  "riskLevel": "CRITICAL",
  "agent": {
    "id": "policy_risk_analyzer",
    "name": "정책 리스크 분석 에이전트",
    "version": "1.0.0",
    "requiresConfirmation": true,
    "permissions": ["network:api"]
  },
  "agenticBinding": {
    "systemPrompt": "당신은 플랫폼 정책 분석 전문 AI입니다.",
    "requiredTools": ["text_analyzer"],
    "recommendedModel": "gemini-2.5-flash / gpt-4o",
    "executionMode": "autonomous-loop"
  },
  "code": "def run(task: str) -> str: ...",
  "validatedAt": "2026-11-25T12:00:00.000Z"
}
```

---

## 7. 기대 효과 및 결론

1. **플랫폼 신뢰도 확보**: '피클 사태'와 같은 제3자 매크로 차단 사태를 기술적으로 사전 차단함으로써 플랫폼의 법적·보안적 안정성 확보.
2. **명확한 역할 분담**: 브라우저 런타임의 불명확성을 걷어내고, 3번 파트가 **"마켓 생태계의 품질 및 보안 검증 게이트웨이"**로서 확고한 핵심 기능 완수.
3. **확장성 보장**: 향후 다양한 도구형 에이전트와 자율형 에이전트가 마켓에 출시되더라도 동일한 3단계 검증 파이프라인을 통해 무결성을 유지할 수 있음.
