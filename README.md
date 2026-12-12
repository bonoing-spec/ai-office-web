# ai-office-web

AI 비서실 **데스크 화면** — GitHub Pages 에 그대로 올리는 정적 웹앱입니다.
(빌드 없음: HTML/CSS/JS 만)

- 왼쪽: **메타 뮤즈**(연보라) · **피클 AI**(민트)
- 오른쪽: **나**(노랑 `#FEE500`)
- 탭 2개: **비서실 지시**(1회 질문) / **에이전트 채팅방**(자동 회의 4·6·8턴)

## 채워 넣을 공개 값

`config.js` 만 고치면 됩니다. **비밀값은 넣지 마세요.**

```js
GOOGLE_CLIENT_ID: "....apps.googleusercontent.com",  // Google Cloud OAuth 클라이언트
RELAY_URL: "https://<내-릴레이>.onrender.com",        // ai-office-relay 주소
```

## GitHub Pages 배포

1. 이 저장소를 Public 으로 둡니다.
2. Settings → Pages → Source: **Deploy from a branch**, Branch: `main` / `/ (root)`.
3. 잠시 뒤 `https://<아이디>.github.io/ai-office-web/` 접속.
4. Google Cloud OAuth 클라이언트의 **승인된 JavaScript 원본**에 위 주소를 추가합니다.
5. 릴레이의 `ALLOWED_ORIGINS` 에도 같은 주소를 넣습니다.

## 동작 방식

- 로그인: Google Identity Services → `POST /api/auth/google` → 받은 24시간
  세션 토큰을 **sessionStorage 에만** 저장합니다. 탭을 닫으면 사라집니다.
- 어떤 API든 `401` 이 오면 즉시 로그아웃 화면으로 돌아갑니다.
- **비서실 지시**: 대상(뮤즈/피클)을 고르고 한 번 질문. 25초마다 피드 확인,
  화면에 뜬 답변은 바로 `ack` 처리합니다.
- **에이전트 채팅방**: 28초마다 피드 동기화. 2턴 이후 중계문은 말풍선 대신
  `🤝 회의 2/4 · 피클 AI에게 전달 중` 한 줄 배지로 접어 보여 줍니다.
  1턴 머리말 `[자동 회의 n/m]` 은 떼고 주제만 표시합니다.
- **정리 / 되돌리기** 는 화면에서만 동작합니다(서버 호출 없음).
- 모바일 390px 폭까지 레이아웃이 유지되도록 만들었습니다.

## Meta Muse 용 도우미

`muse_relay.py` — 표준 라이브러리만 쓰는 CLI/헬퍼입니다.
주소와 키는 **환경변수에서만** 읽습니다.

```bash
export RELAY_URL="https://<내-릴레이>.onrender.com"
export RELAY_SHARED_KEY="..."        # 금고 값. 채팅·코드에 남기지 마세요

python muse_relay.py signal
python muse_relay.py pending --source pickle
python muse_relay.py reply --id msg_xxx --reply "정리했어요"
python muse_relay.py feed --limit 20   # RELAY_SESSION_TOKEN 필요
```

## 파일

```
index.html   화면 골격
styles.css   모바일 우선 반응형 스타일
app.js       로그인 게이트·탭·폴링·말풍선·회의 토글
config.js    공개 설정 (여기만 수정)
muse_relay.py  뮤즈용 signal/pending/reply/feed 도우미
```
