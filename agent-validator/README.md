# AgentMarketPlatform — 에이전트 규격 · 정적 보안 검증 엔진 (3번 파트)

> **담당**: 3번 파트 · 정기훈 (`Jeongkihoon`)  
> **경로**: `agent-validator/`  
> **런타임**: Zero-Dependency ES Module (Node.js 18+ / Browser 공용)  
> **역할**: 에이전트 유형 규격화, 업로드 전 3단계 정적 보안 검증, 실제 `.zip` 패키지 검증, 표준 패키징(`Schema v2.2.0`) 및 타 파트 규격 동기화

---

## 1. 설계 배경 및 핵심 역할

마켓플레이스 웹 브라우저가 무거운 에이전트를 직접 실행하는 대신, **"안전성이 검증된 에이전트를 유통하고 사용자가 다운로드해 본인의 LLM(MCP / API Key)에 연결해 실행한다"**는 플랫폼 아키텍처에 맞춰 설계된 입구 검증 모듈입니다.

- **비인가 매크로·스크래핑 사전 차단**: 코레일·항공사·이커머스 미승인 에이전트 차단 사례에 대응해 `selenium`, `playwright`, `pyautogui` 등 매크로 모듈을 등록 단계에서 차단합니다.
- **Zero-Dependency Node / Browser 공용**: 외부 npm 패키지 없이 순수 JavaScript(Web Streams `DecompressionStream` + 순수 JS SHA-256/CRC-32)로 동작해 CLI, CI, 브라우저 시연 콘솔, 웹 프론트엔드 어디서든 동일하게 실행됩니다.
- **타 파트 규격 정합성 보장**: 2번 백엔드(`AgentSchemaValidationService`, `BrowserPackageValidationService`) 및 4번 로컬 Connector(`security.py`, `integrity.py`, `agent_manager.py`)와 규칙·상수를 자동 대조(`check-all.js`)합니다.

> **현재 구현 범위 및 경계 안내**  
> - **브라우저 런타임 실행 제외 vs `Browser Package 1.0` 경계**: 본 플랫폼은 브라우저 내에서 AI 모델·에이전트를 직접 실행하지 않습니다. `validateBrowserPackage()` / `--browser-package` 기능은 2번 백엔드가 정의한 경량 JSON 워크플로우 ZIP 규격의 **정적 형식·프롬프트 보안 검사 전용**입니다.  
> - **정적 정책 설정값 vs 런타임 실강제**: `Kill Switch`, `agentIdentity`, `requiresConfirmation`(HITL), `Dry-Run`/롤백, 서킷 브레이커, `sandboxRequired`, `sensitiveDataFlag` 등은 현재 검증 엔진이 표준 패키지에 기록하는 **정적 정책 설정값**입니다. `runtime.js`는 로컬 정책 집행 프로토타입이며, 웹(1번)·백엔드(2번)·Connector(4번) 실행 경로에서의 직접 호출 및 강제 집행 연동은 남은 통합 과제입니다. (`server.mjs` 로컬 HTTP 사이드카를 통해 2번 백엔드가 서브프로세스 병목 없이 호출할 수 있습니다.)

---

## 2. 한눈에 보는 검증 성과

| 검증 항목 | 스크립트 | 결과 | 비고 |
|---|---|---:|---|
| 종합 단위 테스트 | `node agent-validator/test.js` | **262 / 262** | 58개 시나리오 (구조·보안·프롬프트·ZIP·적대적 감사 A1~A6·BugHunter 9종·P1 4종·레드팀/CTO 심사 패치·HTTP 사이드카) |
| 크로스 파트 일관성 | `node agent-validator/check-all.js` | **26 / 26** | `agents/` 5종 + 2번 백엔드 Java + 4번 Python + ZIP 라운드트립 |
| 정량 보안·성능 벤치마크 | `node agent-validator/benchmark.js` | **95 / 95** | Dev 55 + 내부 경계 평가셋(Internal Hold-out 40) / **F1 100% · FPR 0% · FNR 0% · 평균 1~2 ms(환경별 변동, 목표 < 1,000 ms) + Ablation Study** |
| 로컬 정책 런타임 테스트 | `node agent-validator/runtime.test.js` | **13 / 13** | 서킷 브레이커 · Kill Switch · Dry-Run · 구조화 출력 재귀 마스킹 프로토타입 |

> 자체 정적 분석 벤치마크 기준 수치이며, 런타임 동적 우회까지 보장하지는 않습니다.

---

## 3. 모듈 구성

| 파일 | 역할 |
|---|---|
| `validator.js` | 3단계 검증 엔진(`inspect`), 백엔드 스키마/Browser Package 1.0 검증, `.zip` 패키지 검증(`inspectZipPackage`), 패키징(`Schema v2.2.0`), Trust Card, A2A 변환 |
| `zip.js` | Zero-Dependency ZIP 파서·빌더 (`parseZipBuffer`, `createZipBuffer`) — Zip Slip, Zip Bomb, Unix 심볼릭 링크, 대소문자 충돌 방어 |
| `cli.js` / `server.mjs` | 로컬 폴더 / `manifest.json` / `.zip` 검증 CLI 및 2번 백엔드 연동용 경량 로컬 HTTP 검증 사이드카 (`127.0.0.1:8787`, `/health` · `/validate` · `/validate-zip`) |
| `demo.html` | 브라우저 실시간 시연 콘솔 (8종 시나리오 시연 · HITL 체험 · `.zip` 드래그&드롭 검사 · OWASP MCP Top 10 리포트) |
| `runtime.js` / `runtime.test.js` | 정책 집행 로컬 런타임 프로토타입(서킷 브레이커·Kill Switch·Dry-Run) 및 단위 테스트 |
| `test.js` / `check-all.js` / `benchmark.js` | 단위 테스트, 크로스 파트 정합성 검증, 정량적 보안·성능 벤치마크 (GitHub Actions CI 연동) |

---

## 4. 검증 파이프라인 및 주요 기능

```mermaid
flowchart TD
    Upload["에이전트 업로드 (.zip / 폴더 / 명세)"] --> Zip["0단계: ZIP 무결성 · 아카이브 보안 (Zip Slip · Zip Bomb · 심볼릭 링크 · .pyc)"]
    Zip --> S1["1단계: 구조 · 규격 검사 (TOOL / AGENTIC · 백엔드 스키마 · 권한 Allowlist)"]
    S1 --> S2["2단계: 코드 보안 검사 (매크로 · RCE · 난독화 · 시크릿 · 최신 MCP CVE)"]
    S2 --> S3["3단계: 프롬프트 · 메타데이터 오염 검사 (탈옥 · Tool Poisoning · 간접 인젝션)"]
    S3 --> Risk["위험도 자동 분류 (LOW / MEDIUM / CRITICAL) & 정책 정규화"]
    Risk --> Out["표준 출력 (agent.json v2.2.0 · SHA-256 · 백엔드 DTO · Trust Card · A2A)"]
```

### 0단계 · 실제 업로드 `.zip` 아카이브 보안 (`inspectZipPackage`)
- **Zip Slip · 심볼릭 링크 차단**: `../`, 절대 경로, Windows 드라이브 경로, Unix 심볼릭 링크(`S_IFLNK = 0o120000`, `connector/integrity.py` 정책 일치) 차단 (`ERR_PATH_TRAVERSAL`).
- **Zip Bomb 방어**: 압축 해제 비율 **200배** 초과, 단일 파일/전체 해제 크기 및 엔트리 상한 초과 시 스트리밍 단계에서 즉시 중단 (`ERR_ZIP_BOMB`).
- **공급망 은닉 차단**: 대소문자 충돌 파일명(`agent.py` vs `AGENT.PY`), 컴파일 바이트코드(`.pyc`/`.pyo`·`__pycache__`, SkillSpector SC8), 번들 `node_modules/` 디렉터리·`SKILL.md`/`skills/*.md` 원격 드로퍼(`curl|bash`, `irm|iex`, `certutil`, `*.surge.sh`, `runInThisContext` — JFrog LeaderboardCoup), `entrypoint` 외 은닉 스크립트(`.py`/`.js`/`.ts`) 전체 결합 스캔.
- **원본 바이트 무결성 검증**: ZIP 내 `integrity.json` 포함 시 파일 원본 바이트 기준 SHA-256 대조 (`connector/integrity.py`와 동일).
- **자동 유형 판별**: 표준 에이전트 ZIP과 **Browser Package 1.0 ZIP(`manifest.json` + `workflow.json`)** 자동 분기 검증.

### 1단계 · 구조 및 규격 검사 (`validateStructure` · `validateBackendSchema` · `validateBrowserPackage`)
- **에이전트 유형 이원화**: `TOOL`(단일 함수형 MCP 도구: `inputSchema`, `outputSchema`, `run()`) / `AGENTIC`(자율형 비서: `prompt`, `requiredTools`, `pipelineSteps`).
- **2번 백엔드 1:1 규격 동기화**:
  - `AgentSchemaValidationService`: 최대 중첩 깊이 `32`, 노드 `1024`, 크기 `64KB`, 허용 타입 6종, 허용 키워드 4종(`type`/`properties`/`required`/`items`), `required` 참조 정합성.
  - `BrowserPackageValidationService`: `manifest.json` 10필드 + `workflow.json` (`sequential-json`, `steps` 1~128개, 이전 단계 `ref`만 허용, 예약 ID 차단 + LLM 단계 프롬프트 인젝션 검사).
- **권한 · 파이프라인 · 공급망 통제**:
  - 와일드카드(`*`, `all`) 권한 및 `allowedDomains` 와일드카드 차단, `ALLOWED_MCP_SERVERS` Allowlist 적용.
  - 완전 무인(`zeroTouch`), 자체 대형 모델 호스팅(`selfHostLargeModel`), 복잡한 분기/반복(`branch`/`loop`), 순환 참조(DFS), 카피레프트 6종(`GPL`/`AGPL`/`SSPL`)·비상업 3종(`CC-BY-NC`/`CC-BY-NC-SA`/`CC-BY-NC-ND`) 라이선스, 공식 도구 사칭(Typosquatting) 차단.
  - 품질 게이트(`qualityReport` 0~100점 / `A·B·C` 등급) 및 `executionLimits`(`maxLoops: 5`, `timeoutMs: 30000`, `maxTokensPerRun: 4096`), `guardrails`(`requireApprovalBeforeExternalCall`), `agentIdentity`, `privacyPolicy` 자동 정규화.

### 2단계 · 코드 보안 검사 (`validateSecurity`)
- **주석·문자열 리터럴 오탐 방지**: Python `#` 주석, docstring, 일반 문자열 리터럴(`msg = "eval(x) 금지"`) 오탐을 제거하면서도 주석 내 API 키·주민번호 유출과 실제 위험 호출은 유지.
- **위험 호출 · 난독화 · 매크로 차단**: `eval`, `exec`, `os.system`, `subprocess`, `getattr(os/builtins, ...)`, `globals()['__builtins__']`, `chr()` 조합, `rot13`, 비인가 매크로(`selenium`, `playwright`, `pyautogui`), 해킹/스캐닝(`socket`, `scapy`, `nmap`, `paramiko`), 무한 루프(`while True`), 파괴 코드(`shutil.rmtree`, `DROP TABLE`) 차단.
- **최신 MCP · 공급망 CVE 방어**:
  - `CVE-2026-125271` (대소문자·공백·하이픈 정규화 우회), `CVE-2026-150804` / `CVE-2026-150238` (경로 이탈 및 `startswith` 형제 폴더 우회), `CVE-2026-152979` / `FastMCP` / `CVE-2026-155803` (`ALLOW_GLOBAL_CRED_FALLBACK`, `dns_rebinding_protection=False`, `--allow-write`), `CVE-2026-55581` (원시 셸 `/bin/bash`·`cmd.exe`), `CVE-2026-42856` (`0.0.0.0` 전체 바인딩), `MIOU` 초기화 전 최상위 실행, `SSRF`(169.254.169.254·사설망), 채굴기(`stratum+tcp`, `xmrig`), `Skill Rotsquatting`(버전 미고정 설치 명령), `JFrog LeaderboardCoup / Vercel skills.sh`(원격 파이프 실행 드로퍼·Windows LOLBin `certutil`/`mshta`·`*.surge.sh` 일회용 호스팅 차단), `SkillSpector SC8`(`.pyc`/`__pycache__`), `Semgrep` `stdout` 시크릿 로깅 경고.
- **NHI & PII 보호**: API 키(`sk-`, `AIza`, `ghp_`, `AKIA`)·JWT·Private Key(PEM)·Bearer 토큰·주민번호 하드코딩 및 `os.environ` 덤프 차단, `AgentValidator.redactPii()`(주민번호·전화·카드·이메일·JWT·API 키) 마스킹 제공.
- **적대적 보안 감사(A1~A6) 하드닝 반영**:
  - **전처리 탈동기화 방어 (`validator.js`)**: 단일 줄 docstring 뒤 세미콜론 코드(`"""doc"""; eval()`) 보존 및 삼중 따옴표(`"""`/`'''`) 내부 단일 따옴표 탈동기화 차단.
  - **ZIP 이중 파서 혼동 및 CRC 위조 차단 (`zip.js`)**: Local/Central 헤더(파일명·압축방식·크기·CRC) 1:1 교차 대조, STORE 크기 검증, 비어있지 않은 엔트리의 `CRC-32=0` 위조 차단.
  - **보안 정책 무결성 및 정규화 강제 (`validator.js` · `runtime.js`)**: `packageHash`에 `requiresConfirmation`·`executionLimits`·`guardrails`·`permissions`·`agentIdentity` 등 정책 지문(`policyFingerprint`) 포함, `runtime.js`에서 재검증된 `normalizedManifest`를 단일 기준으로 강제.
  - **다중·별칭 임포트 및 프로토타입·경로 경계 하드닝 (`validator.js` · `cli.js` · `runtime.js`)**: `import os/importlib as ...` 및 쉼표 다중 임포트(`import json, selenium`) 차단, `cli.js` `.zip` `--min-severity`/`--format=json` 일관 적용 및 `entrypoint` 디렉터리 경계(`realpathSync`) 검증, `Object.hasOwn()` 전환 및 구조화(객체/배열) 출력 시크릿·PII 재귀 마스킹(`_maskOutputDeep`).
  - **Claude-BugHunter 실전 우회 9종 차단 (`validator.js`)**: Unicode Tags(`U+E0000~U+E007F`) ASCII Smuggling, 마크다운/HTML 이미지 제로클릭 유출, XML/ChatML/JSON 역할 탈출, GCP 메타데이터(`metadata.google.internal`)·IPv6 매핑(`[::ffff:169.254.169.254]`)·`gopher://`/`file:///` SSRF, ZIP 내 악성 SVG/HTML(`<script>`/`onload=`) Stored XSS 및 은닉 셸·실행 파일(`.sh`/`.bat`/`.ps1`/`.exe`) 차단.
  - **구조적 P1 보강 4종 (`validator.js` · `cli.js`)**: `validatePrompt()` 디코딩·정규화 뷰(NFKC 전각·`%XX` URL·Base64) 재스캔, ZIP 내 `.env` 즉시 차단 및 `.mcp.json`/`*.yml`/`*.toml` 설정 스캔(JSON/YAML 콜론 표기 지원), `parseJsonStrict()` JSON 중복·대소문자 충돌 키(`CVE-2026-158227`) 전 경로 차단 + `canonicalJson()` 해시 정규 직렬화 적용, 환경 하이재킹(`ANTHROPIC_BASE_URL`/`NODE_OPTIONS`/`LD_PRELOAD`)·지속성(`~/.bashrc`/`crontab`/`systemctl`)·TLS 무력화(`requests/httpx verify=False`/`curl -k`/`NODE_TLS_REJECT_UNAUTHORIZED=0`) 차단.
  - **레드팀·CTO 심사 피드백 패치 (`validator.js` · `cli.js` · `server.mjs` · `demo.html`)**: 변수 바인딩(`fn = eval`, `f = os.system`)·줄바꿈 괄호 `from ... import (...)`·`vars(builtins)`/`operator.attrgetter`/`bytes([...]).decode()` 간접 우회 차단, `agentIdentity.inheritUserRootPermissions=true` Fail-Closed 차단, `buildTrustCard()` 동적 OWASP 평가(`owaspEvaluations`), `verifyPackageIntegrity()` v2.2.0 `toolDefinitionHash` 삭제 다운그레이드 차단 및 외부 신뢰 해시(`expectedPackageHash`) 대조, `server.mjs` 로컬 HTTP 검증 사이드카 추가, `demo.html` 제외 범위(WebGPU) 진단 코드 제거.
- **권한 불일치 · 권한 상승 · 자기 변조 · 조합 위험 · ReDoS 방어**: `read_only` 선언 후 네트워크/파일 쓰기 행위 불일치(`ERR_PERMISSION_MISMATCH`), `sudo`/`chmod 777`/`chown root`/Base64 디코딩 동적 실행(`ERR_PRIVILEGE_ESCALATION`), `agent.json`/`integrity.json` 자기 변조(`ERR_SELF_MODIFICATION`), 512KB 초과 ReDoS 방어(`ERR_INPUT_LIMIT_EXCEEDED`), `[비신뢰 입력 + 민감 접근 + 외부 전송]` 3요소 조합 위험(Lethal Trifecta) 자동 `CRITICAL`·HITL·`tokenTtlSec=60` 강제.

### 3단계 · 프롬프트 & 메타데이터 오염 검사 (`validatePrompt`)
- `prompt`뿐 아니라 `TOOL`/`AGENTIC` 공통으로 `description`, `skills`, `starterPrompts`, **중첩 `inputSchema`/`outputSchema` 재귀 문자열 추출**(`metadataCorpus`)과 Browser Package `workflow.json` LLM 단계에서 탈옥·지시 무시·시스템 프롬프트 유출(`OWASP LLM07`)·`<IMPORTANT>` 간접 인젝션(`CVE-2026-13341`)·**유니코드 제로폭/BiDi/ANSI 은닉** 및 **Homoglyph 비ASCII ID 사칭**을 차단합니다.

### 위험도 분류 · 패키징 · 표준 변환
- **위험도 3단계(`LOW` / `MEDIUM` / `CRITICAL`)**: 권한·키워드·`webMcpHints` 기반으로 `requiresConfirmation`(HITL), `sandboxRequired`, `sensitiveDataFlag`, `auditPolicy` 정책값 자동 부여.
- **무결성 · 거버넌스 유틸**: `buildDownloadPackage()`(`Schema v2.2.0`, `codeHash` / `toolDefinitionHash` / `packageHash`), `verifyPackageIntegrity()`, `revalidatePackage()`, `compareVersionSecurity()`(버전 권한 상승 Diff), `validateDelegationScope()`(IETF PEDIGREE), `buildTrustCard()`(**OWASP Agentic Top 10 2026 `ASI01~ASI10` + OWASP MCP Top 10 `MCP01~MCP10`** 동시 매핑), `toA2AAgentCard()`(Google A2A `v0.2.6`), `agentIdentity`(`tokenTtlSec` · `revalidateOnVersionChange`).
- **표준 에러 코드(`errorCode` · `inferErrorCode` 실제 반환 32종)**: `ERR_PERMISSION_MISMATCH`, `ERR_PRIVILEGE_ESCALATION`, `ERR_SELF_MODIFICATION`, `ERR_INPUT_LIMIT_EXCEEDED`, `ERR_ZIP_BOMB`, `ERR_ZIP_INVALID`, `ERR_INTEGRITY_MISMATCH`, `ERR_BROWSER_PACKAGE_INVALID`, `ERR_COMPILED_BYTECODE_BLOCKED`, `ERR_SKILL_DROPPER_BLOCKED`, `ERR_SKILL_ROTSQUATTING`, `ERR_PATH_TRAVERSAL`, `ERR_MACRO_BLOCKED`, `ERR_SECRET_LEAK`, `ERR_PROMPT_INJECTION`, `ERR_TOOL_POISONING`, `ERR_DESTRUCTIVE_CODE`, `ERR_INFINITE_LOOP`, `ERR_CRYPTOMINER_BLOCKED`, `ERR_SSRF_BLOCKED`, `ERR_PREINIT_EXECUTION`, `ERR_INSECURE_MCP_CONFIG`, `ERR_TYPOSQUATTING_DETECTED`, `ERR_CYCLE_DETECTED`, `ERR_DEFAULT_DENY_DISABLED`, `ERR_RESERVED_ID` 등 일관된 코드 반환.

---

## 5. 실행 방법 (테스트 · CLI · 브라우저 콘솔)

```powershell
# 1. 단위 테스트 (58개 시나리오 · 262건)
node agent-validator/test.js

# 2. 크로스 파트 일관성 검증 (26/26 — agents/ 5종 + 백엔드 + Connector + ZIP)
node agent-validator/check-all.js

# 3. 정량 보안·성능 벤치마크 (95건: Dev 55 + Hold-out 40 + Ablation Study)
node agent-validator/benchmark.js

# 4. 로컬 정책 집행 런타임 프로토타입 테스트 (13/13)
node agent-validator/runtime.test.js

# 5. CLI 검증 및 변환 (폴더 / manifest / .zip / --format / --min-severity 지원)
node agent-validator/cli.js agents/paper_summarizer --format=json
node agent-validator/cli.js agents/paper_summarizer --min-severity=CRITICAL
node agent-validator/cli.js my-agent.zip
node agent-validator/cli.js my-browser-agent.zip --browser-package
node agent-validator/cli.js agents/paper_summarizer --package
node agent-validator/cli.js agents/paper_summarizer --backend-dto
node agent-validator/cli.js agents/paper_summarizer --write-integrity
node agent-validator/cli.js agents/paper_summarizer --diff <prevDir>
node agent-validator/cli.js agents/paper_summarizer --revalidate

# 6. 로컬 HTTP 검증 사이드카 (2번 백엔드 서브프로세스 병목 제거용 · 127.0.0.1 전용)
node agent-validator/server.mjs --port=8787
node agent-validator/cli.js agents/paper_summarizer --trust-card
node agent-validator/cli.js agents/paper_summarizer --a2a-card
node agent-validator/cli.js agents/paper_summarizer --json

# 6. 브라우저 실시간 시연 콘솔
python -m http.server 5500 --bind 127.0.0.1
# 접속: http://127.0.0.1:5500/agent-validator/demo.html
```

---

## 6. 다른 파트 연동 인터페이스

### 1번 파트 (웹 프론트엔드 · `웹화면 최종/agenthub/`)
등록 폼(`readForm()`) 및 업로드 `.zip` 파일을 브라우저에서 서버 전송 전에 즉시 검증할 수 있습니다.
```javascript
import { AgentValidator } from "../agent-validator/validator.js";

// 1) 폼 입력 메타데이터 + 코드 검증
const formRes = AgentValidator.inspectAgentHubForm(readForm(), code);
if (!formRes.success) {
    alert(`업로드 반려 [${formRes.errorCode}]: ${formRes.summary}`);
}

// 2) 실제 업로드 .zip 파일 직접 검증
const zipRes = await AgentValidator.inspectZipPackage(await file.arrayBuffer());
```

### 2번 파트 (Spring Boot 백엔드 · `src/`)
- `AgentValidator.toBackendPayload()`로 `AgentCreateRequest` 11필드 DTO를 생성합니다.
- `BACKEND_SCHEMA_LIMITS` 및 `BROWSER_PACKAGE_LIMITS`가 `AgentSchemaValidationService.java`, `BrowserPackageValidationService.java`와 1:1 일치하며 `check-all.js`로 자동 검증됩니다.

### 4번 파트 (로컬 Connector · `connector/`)
- `AgentValidator.toConnectorAgentJson()`은 2번 백엔드 `AgentPackageResponse` 12필드(백엔드 11필드 + `author`)를 생성해 커넥터 `validate_agent_json()` 필수 10필드를 모두 충족합니다.
- `check-all.js`로 `connector/security.py`(차단 모듈 14종 · 호출 21종) 및 `connector/agent_manager.py`(예약 ID 2종)와의 규칙 동기화를 검증합니다.
- `inspectZipPackage()`의 원본 바이트 SHA-256 검증 및 심볼릭 링크 차단 규칙은 `connector/integrity.py`와 동일하게 맞춰져 있습니다.

---

## 7. 참고 보안 사례 및 근거 자료 (2026.11 ~ 12 · 총 21건)

<details>
<summary>참고 기사 및 CVE 근거 목록 펼치기</summary>

- **플랫폼 차단 · 신원 · 규제**:
  - 경향신문 (2026.11) — '피클' 코레일·항공사 비인가 매크로 차단 (https://www.khan.co.kr/article/202611121711011)
  - 전자신문 (2026.12.13) — 쿠팡·네이버 미승인 에이전트 차단 및 API·AI 보안 부상 (https://www.etnews.com/20261213000046)
  - 연합뉴스·조선일보·바이라인네트워크 (2026.12.14~15) — '모두의 AI' 호출 폭주·010 번호 사칭·책임 쟁점 및 인터넷은행 자동화 규제 (`agentIdentity.impersonationAllowed: false`, `officialApiOnly`, `maxCallsPerMinute`, HITL)
- **글로벌 통제 · 비용 · 감사 통계**:
  - 뉴스1/EY (2026.12.04, 아차사고 99% · 통제 체계 6%), 매일경제 (2026.12.10, https://mai.mk.co.kr/news/briefing/commentary/12232096/culture), GTT KOREA/베인 (2026.11.25, 예상 밖 비용 77%), FinTech Global/NY DFS (2026.12.08~14, Identity Gap · 승인 기록 보관 `auditPolicy.retentionDays`), 동아사이언스/arXiv (2026.12.08~10, RSI-Exam 1.0)
- **해킹 · 랜섬웨어 · MCP CVE 취약점**:
  - 보안뉴스/IA Magazine (2026.11~12, JADEPUFFER 랜섬웨어·대학 서버 해킹), CEO Economy/Group-IB (2026.12.10~15, 금융사 54시간 AI 해킹)
  - Infosecurity Magazine/NVD (2026.12.09~11) — `CVE-2026-95858`, `CVE-2026-13341`, `MIOU` 초기화 전 악성 실행 (`ALLOWED_MCP_SERVERS`, `<IMPORTANT>` 간접 인젝션 차단, `BLOCKED_PREINIT_EXECUTION_PATTERNS`)
  - Orca Router/NVD (2026.12.14) — `CVE-2026-150804` MCP 서버 경로 검증 부재 (`BLOCKED_PATH_TRAVERSAL_PATTERNS`, `entrypoint` 경로 이탈 차단)
  - BleepingComputer / JFrog Security Research (2026.12.23) — Vercel `skills.sh` LeaderboardCoup 악성 AI 스킬 9,100건 Windows 인포스틸러·`surge.sh` 유포 사건 (`BLOCKED_SKILL_DROPPER_PATTERNS`, `ERR_SKILL_DROPPER_BLOCKED`, ZIP `SKILL.md` 자동 스캔)
- **표준화 · 마켓플레이스 · 빅테크 격리 & SLM**:
  - 과기정통부·NIA AI 에이전트 마켓플레이스 (2026.12.04~05, `revalidatePackage()`, `compareVersionSecurity()`), 구글 워크스페이스 MCP 채택 (2026.11.26), OpenAI Custom GPT 종료·네이버 버드·메타 뮤즈 (2026.12), 오픈AI·MS·엔비디아·노션 '인터오퍼러블 컨텍스트' 출범 (2026.12.14~15), HP Wolf for AI·AWS re:Invent 2026 (2026.12.02~11), 엔비디아 SLM 2.01배 (2026.12.04), MCP Trends Report Zero-Trust (2026.12.13)

</details>
