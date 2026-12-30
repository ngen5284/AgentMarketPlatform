/* AgentHub 실행 설정
 * 사람마다 백엔드 주소가 다를 수 있으니 이 파일만 각자 고치면 됩니다. */
window.AGENTHUB_CONFIG = {
  // true: 백엔드 없이 mock.js의 샘플 데이터로 실행 / false: 아래 baseUrl의 백엔드와 연결
  useMock: false,

  // 백엔드 서버 주소 (끝에 / 없이). 프론트와 백엔드가 같은 주소로 서비스되면 '' 로 두세요.
  baseUrl: 'http://192.168.55.202:8080',

  // 수정·삭제·새 버전 배포 버튼은 '로그인 + 소유자 또는 ADMIN'일 때만 보입니다 (백엔드 규칙과 동일).
  // 서버가 에이전트의 소유자 정보를 내려주지 않을 때에 한해: true면 로그인한 모든 사용자에게 버튼 표시, false면 이 브라우저에서 등록한 것만 표시
  manageAll: false,

  // 백엔드가 Session 쿠키로 로그인을 처리하므로 true (백엔드 CORS에서 이 프론트 주소를 정확히 허용하고 allowCredentials를 켜야 합니다)
  useCookies: true,

  // (선택) 인증 API 주소가 다르면 여기서 덮어쓰기. 예: authPaths: { csrf: '/api/csrf', sendCode: '/api/auth/email/send' }
  // authPaths: {},

  // 로컬 MCP 커넥터 배포 정보 (MCP 커넥터 페이지에 표시됩니다)
  // 현재 커넥터는 Windows 11 전용입니다. 설치 파일을 서버나 GitHub Releases 등에 올린 뒤 url에 그 주소를 넣으면 다운로드 버튼이 활성화됩니다.
  connector: {
  version: '1.0.0',
  releasedAt: '2026-12-06',
  files: {
    windows: {
      label: 'Windows 11',
      filename: 'AgentMarketplaceMCP-Setup.exe',
      url: 'downloads/AgentMarketplaceMCP-Setup.exe',
      size: '40.4 MB'
    }
  }
}
};
