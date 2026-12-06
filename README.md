# AI Agent Marketplace

AI 에이전트를 웹 마켓플레이스에 등록·검색하고, 사용자가 받은 에이전트 패키지(agent.json)를 자신의 PC에서 MCP(Model Context Protocol) 도구로 등록해 외부 AI 서비스에서 사용할 수 있게 하는 캡스톤 프로젝트입니다.

## 전체 흐름

1. 에이전트를 마켓플레이스 백엔드에 등록하고, 웹 화면에서 목록·상세 정보를 확인합니다.
2. 사용자는 에이전트 패키지(agent.json)를 내려받습니다.
3. 사용자 PC의 로컬 Connector에서 agent.json을 가져오면 MCP 도구로 등록됩니다.
4. 외부 AI 서비스(Claude, Gemini 등)가 Cloudflare Tunnel 주소로 Connector의 MCP 서버에 접속해 도구를 조회하고 호출합니다.

## 저장소 구성

| 경로 | 구성 요소 | 기술 |
|---|---|---|
| `src/`, `build.gradle`, `gradlew` | 마켓플레이스 백엔드 (Agent REST API, agent.json 다운로드) | Java 21, Spring Boot, MySQL |
| `에이전트마켓플렛폼 웹화면/agenthub/` | 마켓플레이스 웹 화면 | HTML, CSS, JavaScript |
| `agent-validator/` | 에이전트 규격·보안 검증 모듈 | Node.js |
| `server.py`, `connector/`, `agents/` | 로컬 Connector (MCP 서버, GUI, 패키지 관리) | Python 3.12, MCP Python SDK, PySide6 |
| `installer/`, `tools/` | Connector Windows 설치 프로그램, cloudflared | Inno Setup, PowerShell |
| `docs/` | 요구사항 명세 등 문서 | |
| `.github/workflows/` | agent-validator CI | GitHub Actions |

## 구성 요소별 안내

### 마켓플레이스 백엔드

Agent 등록·조회·검색·수정·삭제 API(`/api/agents`), MCP 지원 Agent 목록 API(`/api/mcp/agents`), agent.json 다운로드(`/api/agents/{id}/download`)를 제공합니다. MySQL 준비, 실행 방법, API 상세는 [docs/BACKEND.md](docs/BACKEND.md)를 참고하세요.

### 웹 화면

빌드 도구 없이 동작하는 정적 웹 화면입니다. 현재 화면 데이터는 `app.js` 안의 예시 데이터를 사용합니다. 실행 방법은 [웹 화면 README](에이전트마켓플렛폼%20웹화면/agenthub/README.md)를 참고하세요.

### 에이전트 검증 모듈

에이전트 구조·보안·프롬프트 검사를 수행하는 Node.js 모듈입니다. main 브랜치 push와 pull request 때 GitHub Actions에서 테스트가 실행됩니다. 자세한 내용은 [agent-validator/README.md](agent-validator/README.md)를 참고하세요.

### 로컬 Connector

사용자의 Windows PC에서 동작하는 프로그램입니다.

- agent.json 패키지 가져오기·목록·삭제 (GUI)
- MCP 서버 실행 (Streamable HTTP, `127.0.0.1:8000/mcp`), 패키지를 MCP 도구로 등록하고 재시작 없이 갱신
- Cloudflare Quick Tunnel로 외부 HTTPS 주소 발급
- 인증: `Authorization: Bearer` 또는 `X-Auth-Token` 헤더 토큰, 선택 기능으로 Local OAuth
- 패키지 폴더 정적 보안 검사, SHA-256 무결성 검사

설치 프로그램(`installer/AgentMarketplaceMCP.iss`)으로 설치하면 시작 메뉴에서 실행할 수 있습니다. 개발 환경에서 실행할 때는 프로젝트 루트에서 다음과 같이 실행합니다.

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
copy .env.example .env   # MCP_AUTH_TOKEN 값을 입력
.venv\Scripts\python.exe -m connector.gui
```
