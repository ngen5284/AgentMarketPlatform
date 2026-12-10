# 에이전트 마켓 플랫폼

AI 에이전트를 마켓에 등록·검색·다운로드하고, 다운로드한 에이전트를 사용자 PC의 로컬 Connector에서 MCP 도구로 등록해 Claude, Gemini 같은 외부 AI 서비스에서 쓸 수 있게 하는 캡스톤디자인 프로젝트입니다.

## 전체 흐름

1. 에이전트 정보와 패키지 파일(zip, tar.gz)을 백엔드에 등록합니다.
2. 사용자는 웹 화면에서 에이전트를 찾고, 백엔드의 `GET /api/agents/{id}/mcp-package`로 Connector용 agent.json을 받습니다.
3. 로컬 Connector에서 agent.json을 가져오면 MCP 도구로 등록됩니다.
4. Claude, Gemini 같은 외부 AI 서비스가 Cloudflare Quick Tunnel 주소로 Connector의 MCP 서버에 접속해 도구를 조회하고 호출합니다.

현재 웹 화면은 조회와 패키지 다운로드까지 백엔드 API에 맞춰져 있고, 등록·수정·삭제·로그인 연동과 `/mcp-package` 연결은 진행 중입니다. 에이전트 검증 모듈은 아직 웹과 백엔드에서 호출하지 않으며, CLI와 시연 화면으로 따로 실행합니다.

## 저장소 구성

| 경로 | 구성 요소 | 기술 |
|---|---|---|
| `src/`, `build.gradle`, `gradlew` | 마켓플레이스 백엔드 (계정·인증, 에이전트 등록·버전·패키지, MCP 패키지 API) | Java 21, Spring Boot 4.1.2, MySQL |
| `웹화면 최종/agenthub/` | 마켓플레이스 웹 화면 | HTML, CSS, JavaScript |
| `agent-validator/` | 에이전트 등록 전 정적 검증 모듈, CLI, 시연 화면 | JavaScript(Node.js) |
| `agents/` | 예제 에이전트 5종 | |
| `server.py`, `connector/` | 로컬 Connector (MCP 서버, GUI, agent.json 관리) | Python 3.12, MCP Python SDK 2.3.0, PySide6 |
| `installer/`, `tools/` | Connector Windows 설치 프로그램, cloudflared | Inno Setup, PowerShell |
| `docs/` | 백엔드 MySQL 준비·실행 안내(BACKEND.md) | |
| `.github/workflows/` | agent-validator CI | GitHub Actions |

## 구성 요소별 안내

### 마켓플레이스 백엔드

로그인은 Spring Security 세션 방식입니다. POST, PUT, PATCH, DELETE 요청에는 `GET /api/auth/csrf`로 받은 토큰을 `X-CSRF-TOKEN` 헤더로 보내야 합니다. 다른 주소에서 여는 웹 화면이 백엔드를 부르려면, 백엔드 실행 환경변수 `CORS_ALLOWED_ORIGINS`에 그 웹 주소를 넣어야 합니다.

주요 API

- 회원가입·로그인: `POST /api/auth/email/send-code`, `POST /api/auth/email/verify-code`, `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/auth/csrf`
- Google 로그인: `/oauth2/authorization/google` (설정이 없으면 503)
- 계정 관리: `PATCH /api/users/me`, `POST /api/users/me/password`, `DELETE /api/users/me`, `GET /api/users/me/agents`, 비밀번호 재설정 `/api/auth/password-reset/*`
- 에이전트: `GET /api/agents`, `GET /api/agents/{id}`, `POST /api/agents` (multipart: agent, file), `PUT /api/agents/{id}` (이름·설명만 수정), `DELETE /api/agents/{id}`
- 버전: `POST /api/agents/{id}/versions` (multipart), `GET /api/agents/{id}/versions`, `GET /api/agents/{id}/versions/{version}`, `GET /api/agents/{id}/versions/{version}/download`
- 다운로드: `GET /api/agents/{id}/download` (업로드한 zip 또는 tar.gz 패키지)
- MCP: `GET /api/mcp/agents`, `GET /api/agents/{id}/mcp-package` (Connector용 agent.json)
- 신고·관리자: `POST /api/agents/{id}/reports`, `/api/admin/*`

MySQL 준비와 실행 방법은 [docs/BACKEND.md](docs/BACKEND.md)를 참고하세요. 이 문서의 API 설명은 12월 9일 백엔드 업데이트 이전 내용이므로, API는 위 목록을 기준으로 봐 주세요.

### 웹 화면

빌드 도구 없이 동작하는 정적 웹 화면입니다. `config.js`의 `baseUrl`에 백엔드 주소를 넣은 뒤 정적 파일 서버로 엽니다. 이때 웹 주소(예: `http://localhost:5500`)를 백엔드의 `CORS_ALLOWED_ORIGINS`에 넣어야 합니다.

```powershell
cd "웹화면 최종\agenthub"
python -m http.server 5500
```

### 에이전트 검증 모듈

에이전트의 구조·코드 보안·프롬프트를 등록 전에 검사하는 JavaScript 모듈입니다. 외부 패키지 없이 Node.js로 실행합니다. main 브랜치 push와 pull request 때 GitHub Actions에서 아래 검사가 실행됩니다. 자세한 내용은 [agent-validator/README.md](agent-validator/README.md)를 참고하세요.

```powershell
node agent-validator/test.js
node agent-validator/check-all.js
node agent-validator/benchmark.js
```

### 로컬 Connector

사용자의 Windows PC(64비트)에서 동작하는 프로그램입니다.

- agent.json 가져오기·목록·삭제 (GUI)
- MCP 서버 실행 (Streamable HTTP `127.0.0.1:8000/mcp`, stdio), agent.json을 MCP 도구로 등록하고 재시작 없이 갱신
- Cloudflare Quick Tunnel로 외부 HTTPS 주소 받기
- 인증: `Authorization: Bearer` 또는 `X-Auth-Token` 헤더 토큰, 선택 기능으로 Local OAuth
- 진단 화면에서 패키지 폴더 정적 보안 검사, SHA-256 무결성 검사

설치 파일은 [GitHub Release v1.0.0](https://github.com/ngen5284/AgentMarketPlatform/releases/tag/v1.0.0)에서 받을 수 있습니다. 개발 환경에서 실행할 때는 프로젝트 루트에서 다음과 같이 실행합니다.

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
copy .env.example .env   # MCP_AUTH_TOKEN 값을 입력
.venv\Scripts\python.exe -m connector.gui
```
