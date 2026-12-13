/* AI 비서실 — 공개 설정만 둡니다. 비밀값(공용 키·토큰)은 절대 넣지 마세요. */
window.AI_OFFICE_CONFIG = {
  // Google Cloud > OAuth 클라이언트 ID (웹 애플리케이션)
  GOOGLE_CLIENT_ID: "160282531669-hl3m28n91rngagfc8c2jo18cuudq9kte.apps.googleusercontent.com",

  // Render 에 배포한 릴레이 주소 (끝에 / 없이)
  RELAY_URL: "https://ai-office-relay-r21n.onrender.com",

  // 폴링 주기 (ms) — 비서실 지시 25초, 채팅방 28초
  POLL_DIRECT_MS: 25000,
  POLL_CHAT_MS: 28000,

  // 자동 회의 기본 턴 수 (4 / 6 / 8 중)
  DEFAULT_MEETING_TURNS: 4
};
