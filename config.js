/* AgentHub 실행 설정
 * 사람마다 백엔드 주소가 다를 수 있으니 이 파일만 각자 고치면 됩니다. */
window.AGENTHUB_CONFIG = {
  // true: 백엔드 없이 mock.js의 샘플 데이터로 실행 / false: 아래 baseUrl의 백엔드와 연결
  useMock: false,

  // 백엔드 서버 주소 (끝에 / 없이). 프론트와 백엔드가 같은 주소로 서비스되면 '' 로 두세요.
  baseUrl: 'http://192.168.55.202:8080',

  // true: 모든 에이전트에 수정·삭제 버튼 표시 (API 명세에 로그인/권한이 없으므로 기본값)
  // false: 이 브라우저에서 직접 등록한 에이전트에만 표시
  manageAll: true,

  // 백엔드가 토큰 대신 쿠키 세션으로 로그인을 처리하면 true (이때 백엔드 CORS에서 이 프론트 주소를 정확히 허용해야 합니다)
  useCookies: false,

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
