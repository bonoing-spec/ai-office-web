/* AI 비서실 — 정적 프런트엔드 (빌드 도구 없음)
 *
 * · 세션 토큰은 sessionStorage 에만 저장합니다. (localStorage 사용 안 함)
 * · 비밀값은 없습니다. 공개 값은 config.js 에만 있습니다.
 */
(function () {
  "use strict";

  var CFG = Object.assign(
    {
      GOOGLE_CLIENT_ID: "",
      RELAY_URL: "",
      POLL_DIRECT_MS: 25000,
      POLL_CHAT_MS: 28000,
      DEFAULT_MEETING_TURNS: 4
    },
    window.AI_OFFICE_CONFIG || {}
  );

  var SESSION_KEY = "ai_office_session";
  var EMAIL_KEY = "ai_office_email";
  var MODE_KEY = "ai_office_mode";
  var TURNS_KEY = "ai_office_turns";
  var CLEARED_KEY = "ai_office_cleared";
  var TURN_CHOICES = [4, 6, 8];

  var $ = function (id) { return document.getElementById(id); };
  var session = window.sessionStorage;

  var state = {
    token: null,
    email: "",
    tab: "direct",
    mode: session.getItem(MODE_KEY) === "meeting" ? "meeting" : "single",
    turns: pickTurns(session.getItem(TURNS_KEY)),
    items: [],
    acked: {},
    acking: {},
    cleared: loadCleared(),
    pollTimer: null,
    sending: false
  };

  function pickTurns(raw) {
    var value = Number(raw);
    if (TURN_CHOICES.indexOf(value) !== -1) return value;
    var fallback = Number(CFG.DEFAULT_MEETING_TURNS);
    return TURN_CHOICES.indexOf(fallback) !== -1 ? fallback : 4;
  }

  function loadCleared() {
    try {
      var raw = JSON.parse(session.getItem(CLEARED_KEY) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch (err) {
      return [];
    }
  }

  function isPlaceholder(value) {
    return !value || /YOUR_|YOUR-|example\.com/.test(String(value));
  }

  /* ── API ───────────────────────────────────────────────── */
  function ApiError(status, detail) {
    this.status = status;
    this.detail = detail || "";
  }
  ApiError.prototype.toString = function () {
    return this.status + " " + this.detail;
  };

  function baseUrl() {
    return String(CFG.RELAY_URL || "").replace(/\/+$/, "");
  }

  function api(path, options) {
    options = options || {};
    var headers = { "Content-Type": "application/json" };
    if (options.auth !== false && state.token) {
      headers.Authorization = "Bearer " + state.token;
    }
    var init = { method: options.method || "GET", headers: headers };
    if (options.body !== undefined) init.body = JSON.stringify(options.body);

    return fetch(baseUrl() + path, init)
      .catch(function () {
        throw new ApiError(0, "network");
      })
      .then(function (response) {
        return response
          .json()
          .catch(function () { return {}; })
          .then(function (data) {
            if (response.status === 401) {
              var detail = (data && data.detail) || "unauthorized";
              if (options.auth !== false) handleExpired(detail);
              throw new ApiError(401, detail);
            }
            if (!response.ok) {
              throw new ApiError(response.status, (data && data.detail) || response.statusText);
            }
            return data;
          });
      });
  }

  function errorText(err) {
    if (!(err instanceof ApiError)) return "문제가 생겼어요. 잠시 후 다시 시도해 주세요.";
    if (err.status === 0) return "릴레이 서버에 연결하지 못했어요.";
    if (err.status === 429) return "요청이 너무 잦아요. 잠시 뒤에 다시 해 주세요.";
    if (err.status === 503) return "릴레이 서버가 잠들어 있어요. 곧 깨어나요.";
    if (typeof err.detail === "string" && err.detail) return "오류: " + err.detail;
    return "요청을 처리하지 못했어요 (" + err.status + ")";
  }

  /* ── 화면 전환 ─────────────────────────────────────────── */
  function showLogin(message) {
    $("login-screen").hidden = false;
    $("desk-screen").hidden = true;
    if (message) {
      $("login-error").textContent = message;
      $("login-error").hidden = false;
    }
    if (isPlaceholder(CFG.GOOGLE_CLIENT_ID) || isPlaceholder(CFG.RELAY_URL)) {
      $("config-warning").hidden = false;
    } else {
      $("config-warning").hidden = true;
      initGoogle();
    }
  }

  function startDesk(email) {
    state.email = email || state.email;
    $("user-email").textContent = state.email;
    $("login-screen").hidden = true;
    $("desk-screen").hidden = false;
    $("login-error").hidden = true;
    showTab("direct");
    refreshFeed().catch(function () {});
    restartPolling();
  }

  function handleExpired() {
    clearSession();
    showLogin("세션이 만료됐어요. 다시 로그인해 주세요.");
    stopPolling();
  }

  function clearSession() {
    state.token = null;
    state.email = "";
    state.items = [];
    session.removeItem(SESSION_KEY);
    session.removeItem(EMAIL_KEY);
  }

  function logout() {
    clearSession();
    stopPolling();
    $("user-email").textContent = "";
    showLogin("");
  }

  function showTab(tab) {
    state.tab = tab;
    var isDirect = tab === "direct";
    $("panel-direct").hidden = !isDirect;
    $("panel-chat").hidden = isDirect;
    $("tab-direct").classList.toggle("active", isDirect);
    $("tab-chat").classList.toggle("active", !isDirect);
    $("tab-direct").setAttribute("aria-selected", String(isDirect));
    $("tab-chat").setAttribute("aria-selected", String(!isDirect));
    render();
    ackVisible();
    restartPolling();
    if (!isDirect) scrollToBottom();
  }

  /* ── 폴링 ──────────────────────────────────────────────── */
  function stopPolling() {
    if (state.pollTimer) window.clearInterval(state.pollTimer);
    state.pollTimer = null;
  }

  function restartPolling() {
    stopPolling();
    var interval = state.tab === "chat" ? CFG.POLL_CHAT_MS : CFG.POLL_DIRECT_MS;
    state.pollTimer = window.setInterval(function () {
      if (!document.hidden && state.token) refreshFeed().catch(function () {});
    }, interval);
  }

  function refreshFeed() {
    return api("/api/agent-chat/feed?limit=200").then(function (data) {
      state.items = (data && data.items) || [];
      render();
      ackVisible();
      return state.items;
    });
  }

  /* ── ack (화면에 뜨면 즉시) ────────────────────────────── */
  function ackVisible() {
    if (!state.token) return;
    var visible = state.tab === "chat"
      ? state.items.filter(function (item) { return !isCleared(item.id); })
      : state.items.filter(function (item) { return !item.meeting_id; });

    visible.forEach(function (item) {
      if (item.status !== "done" || item.acked) return;
      if (state.acked[item.id] || state.acking[item.id]) return;
      ackItem(item.id);
    });
  }

  function ackItem(id) {
    state.acking[id] = true;
    api("/api/muse-chat/ack", { method: "POST", body: { id: id } })
      .then(function (data) {
        state.acked[id] = true;
        var local = state.items.filter(function (i) { return i.id === id; })[0];
        if (local) local.acked = true;
        if (data && data.item) {
          var tag = document.querySelector('[data-ack="' + id + '"]');
          if (tag) {
            tag.classList.remove("waiting");
            tag.classList.add("done");
            tag.textContent = "확인함";
          }
        }
      })
      .catch(function () { /* 다음 폴링에서 다시 시도 */ })
      .then(function () { delete state.acking[id]; });
  }

  /* ── 렌더 ──────────────────────────────────────────────── */
  function render() {
    renderChat();
    renderDirect();
  }

  function isCleared(id) {
    return state.cleared.indexOf(id) !== -1;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function speakerName(source) {
    if (source === "pickle") return "피클 AI";
    if (source === "web") return "웹";
    return "메타 뮤즈";
  }

  function avatarFor(source) {
    if (source === "pickle") return el("span", "avatar mint", "피");
    return el("span", "avatar lav", "뮤");
  }

  function bubbleClass(source) {
    return source === "pickle" ? "mint" : "lav";
  }

  function stripHeader(text) {
    return String(text || "").replace(/^\[자동 회의\s*\d+\s*\/\s*\d+\]\s*/, "");
  }

  function turnBadge(item) {
    if (!item.meeting_id) return null;
    return el("span", "turn-badge", item.turn_index + "/" + item.max_turns);
  }

  function timeLabel(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  function relayLabel(item) {
    return "🤝 회의 " + item.turn_index + "/" + item.max_turns + " · " +
      speakerName(item.source) + "에게 전달 중";
  }

  function renderChat() {
    var feed = $("chat-feed");
    var scrollAtBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
    feed.textContent = "";

    var items = state.items.filter(function (item) {
      return state.tab !== "chat" || !isCleared(item.id);
    });

    if (!items.length) {
      feed.appendChild(el("p", "empty", "아직 대화가 없어요. 아래에 첫 질문을 남겨 보세요."));
      updateChatStatus();
      return;
    }

    items.forEach(function (item) {
      var isRelayTurn = Boolean(item.meeting_id) && item.turn_index > 1;

      if (isRelayTurn) {
        // 2턴 이후 중계문: 말풍선 대신 가운데 한 줄 배지로 접기
        feed.appendChild(el("div", "center-badge", relayLabel(item)));
      } else {
        // 내 지시 (오른쪽 노랑)
        var row = el("div", "row me");
        var stack = el("div", "stack");
        var bubble = el("div", "bubble me", stripHeader(item.message));
        var badge = turnBadge(item);
        if (badge) bubble.appendChild(badge);
        stack.appendChild(bubble);
        row.appendChild(stack);
        feed.appendChild(row);
      }

      // 답변 (왼쪽: 피클=민트, 뮤즈=연보라)
      if (item.reply) {
        var replyRow = el("div", "row them");
        replyRow.appendChild(avatarFor(item.source));
        var replyStack = el("div", "stack");
        replyStack.appendChild(el("span", "name", speakerName(item.source)));
        var replyBubble = el("div", "bubble " + bubbleClass(item.source), item.reply);
        var replyBadge = turnBadge(item);
        if (replyBadge) replyBubble.appendChild(replyBadge);
        replyStack.appendChild(replyBubble);
        replyRow.appendChild(replyStack);
        feed.appendChild(replyRow);
      }

      if (item.status === "pending") {
        var waiting = el("div", "awaiting");
        waiting.appendChild(el("span", null, speakerName(item.source) + " 답변을 기다려요"));
        var dots = el("span", "dots");
        dots.appendChild(el("span"));
        dots.appendChild(el("span"));
        dots.appendChild(el("span"));
        waiting.appendChild(dots);
        feed.appendChild(waiting);
      }
    });

    updateChatStatus();
    if (scrollAtBottom) scrollToBottom(false);
  }

  function updateChatStatus() {
    var pending = state.items.filter(function (item) { return item.status === "pending"; });
    var status = $("chat-status");
    if (!status) return;
    if (pending.length) {
      status.textContent = "다음 답변을 기다려요 · 대기 " + pending.length + "건";
    } else {
      status.textContent = "28초마다 새 소식을 확인해요 · 마지막 확인 " + timeLabel(new Date().toISOString());
    }
  }

  function renderDirect() {
    var list = $("direct-list");
    var items = state.items
      .filter(function (item) { return !item.meeting_id; })
      .slice()
      .reverse();
    list.textContent = "";

    if (!items.length) {
      list.appendChild(el("li", "empty", "보낸 지시가 아직 없어요."));
    }

    items.forEach(function (item) {
      var card = el("li", "card");

      var head = el("div", "card-head");
      var left = el("span", null, speakerName(item.source) + " · " + timeLabel(item.created_at));
      var tag = el("span", "tag", item.status === "pending" ? "답변 대기" : "답변 도착");
      tag.setAttribute("data-ack", item.id);
      if (item.status === "pending") tag.classList.add("waiting");
      else if (item.acked) { tag.classList.add("done"); tag.textContent = "확인함"; }
      head.appendChild(left);
      head.appendChild(tag);
      card.appendChild(head);

      card.appendChild(el("div", "card-msg", stripHeader(item.message)));

      if (item.reply) {
        card.appendChild(el("div", "card-reply " + bubbleClass(item.source), item.reply));
      }

      var foot = el("div", "card-foot",
        item.status === "pending"
          ? "답변이 오면 여기에 표시돼요."
          : "답변 " + timeLabel(item.replied_at));
      card.appendChild(foot);
      list.appendChild(card);
    });

    var pending = items.filter(function (item) { return item.status === "pending"; }).length;
    $("direct-status").textContent = pending
      ? "답변 대기 " + pending + "건"
      : "마지막 확인 " + timeLabel(new Date().toISOString());
  }

  function scrollToBottom(smooth) {
    var feed = $("chat-feed");
    if (!feed) return;
    feed.scrollTo({ top: feed.scrollHeight, behavior: smooth === false ? "auto" : "smooth" });
  }

  /* ── 보내기 ────────────────────────────────────────────── */
  function autoGrow(el) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 96) + "px";
  }

  function sendDirect() {
    var input = $("direct-input");
    var message = input.value.trim();
    if (!message || state.sending) return;
    state.sending = true;
    var button = $("direct-send");
    button.disabled = true;

    api("/api/muse-chat/send", {
      method: "POST",
      body: { message: message, target: $("direct-target").value, meeting_turns: 1 }
    })
      .then(function () {
        input.value = "";
        autoGrow(input);
        $("direct-status").textContent = "보냈어요. 답변을 기다려요.";
        return refreshFeed();
      })
      .catch(function (err) {
        $("direct-status").textContent = errorText(err);
      })
      .then(function () {
        state.sending = false;
        button.disabled = false;
      });
  }

  function sendChat() {
    var input = $("chat-input");
    var message = input.value.trim();
    if (!message || state.sending) return;
    var meeting = state.mode === "meeting";
    state.sending = true;
    var button = $("chat-send");
    button.disabled = true;
    $("chat-status").textContent = meeting ? "회의를 시작하는 중…" : "보내는 중…";

    api("/api/muse-chat/send", {
      method: "POST",
      body: {
        message: message,
        target: "agent-room",
        meeting_turns: meeting ? state.turns : 1
      }
    })
      .then(function () {
        input.value = "";
        autoGrow(input);
        return refreshFeed();
      })
      .then(function () {
        $("chat-status").textContent = meeting
          ? state.turns + "턴 자동 회의를 시작했어요. 다음 답변을 기다려요."
          : "다음 답변을 기다려요";
        scrollToBottom();
      })
      .catch(function (err) {
        $("chat-status").textContent = errorText(err);
      })
      .then(function () {
        state.sending = false;
        button.disabled = false;
      });
  }

  /* ── 작성 모드 (1회 / 자동 회의) ───────────────────────── */
  function applyComposeState() {
    var meeting = state.mode === "meeting";
    $("mode-single").classList.toggle("active", !meeting);
    $("mode-meeting").classList.toggle("active", meeting);
    $("turns-pills").hidden = !meeting;

    Array.prototype.forEach.call(document.querySelectorAll(".pill"), function (pill) {
      pill.classList.toggle("active", Number(pill.dataset.turns) === state.turns);
    });

    $("compose-hint").textContent = meeting
      ? state.turns + "턴이면 메타 뮤즈 → 피클 AI → … 순서로 " + state.turns + "번 주고받아요."
      : "뮤즈에게 한 번 물어봐요.";
    $("chat-input").placeholder = meeting
      ? "회의 주제를 적어 주세요 (" + state.turns + "턴)"
      : "메타 뮤즈에게 한 번 물어보기";
  }

  function setMode(mode) {
    state.mode = mode;
    session.setItem(MODE_KEY, mode);
    applyComposeState();
  }

  function setTurns(turns) {
    state.turns = turns;
    session.setItem(TURNS_KEY, String(turns));
    applyComposeState();
  }

  /* ── 정리·되돌리기 (화면에서만) ─────────────────────────── */
  function toggleUndo() {
    $("chat-undo").hidden = state.cleared.length === 0;
  }

  function clearView() {
    state.cleared = state.items.map(function (item) { return item.id; });
    session.setItem(CLEARED_KEY, JSON.stringify(state.cleared));
    renderChat();
    ackVisible();
    toggleUndo();
  }

  function undoClear() {
    state.cleared = [];
    session.removeItem(CLEARED_KEY);
    renderChat();
    ackVisible();
    toggleUndo();
    scrollToBottom();
  }

  /* ── 구글 로그인 ───────────────────────────────────────── */
  var googleTries = 0;

  function initGoogle() {
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      if (googleTries++ < 40) window.setTimeout(initGoogle, 250);
      else showLogin("구글 로그인 스크립트를 불러오지 못했어요. 새로고침해 주세요.");
      return;
    }
    window.google.accounts.id.initialize({
      client_id: CFG.GOOGLE_CLIENT_ID,
      callback: onCredential,
      auto_select: false,
      cancel_on_tap_outside: true
    });
    window.google.accounts.id.renderButton($("gsi-button"), {
      theme: "outline",
      size: "large",
      shape: "pill",
      text: "signin_with",
      locale: "ko",
      width: 300
    });
  }

  function onCredential(response) {
    if (!response || !response.credential) return;
    api("/api/auth/google", {
      method: "POST",
      auth: false,
      body: { id_token: response.credential }
    })
      .then(function (data) {
        state.token = data.session_token;
        state.email = data.email || "";
        session.setItem(SESSION_KEY, state.token);
        session.setItem(EMAIL_KEY, state.email);
        startDesk(state.email);
      })
      .catch(function (err) {
        var message = errorText(err);
        if (err instanceof ApiError && err.detail === "email_not_allowed") {
          message = "이 계정은 허용 목록에 없어요.";
        }
        showLogin(message);
      });
  }

  /* ── 부팅 ──────────────────────────────────────────────── */
  function bind() {
    $("logout").addEventListener("click", logout);
    $("tab-direct").addEventListener("click", function () { showTab("direct"); });
    $("tab-chat").addEventListener("click", function () { showTab("chat"); });

    $("direct-send").addEventListener("click", sendDirect);
    $("chat-send").addEventListener("click", sendChat);

    $("mode-single").addEventListener("click", function () { setMode("single"); });
    $("mode-meeting").addEventListener("click", function () { setMode("meeting"); });

    Array.prototype.forEach.call(document.querySelectorAll(".pill"), function (pill) {
      pill.addEventListener("click", function () { setTurns(Number(pill.dataset.turns)); });
    });

    $("chat-clear").addEventListener("click", clearView);
    $("chat-undo").addEventListener("click", undoClear);

    ["direct-input", "chat-input"].forEach(function (id) {
      var node = $(id);
      node.addEventListener("input", function () { autoGrow(node); });
      node.addEventListener("keydown", function (event) {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          if (id === "chat-input") sendChat();
          else sendDirect();
        }
      });
    });

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.token) refreshFeed().catch(function () {});
    });

    window.addEventListener("online", function () {
      if (state.token) refreshFeed().catch(function () {});
    });
  }

  function boot() {
    bind();
    applyComposeState();
    toggleUndo();

    if (isPlaceholder(CFG.GOOGLE_CLIENT_ID) || isPlaceholder(CFG.RELAY_URL)) {
      showLogin("");
      return;
    }

    var saved = session.getItem(SESSION_KEY);
    if (!saved) {
      showLogin("");
      return;
    }

    state.token = saved;
    state.email = session.getItem(EMAIL_KEY) || "";
    api("/api/auth/me")
      .then(function (data) { startDesk(data.email || state.email); })
      .catch(function () {
        clearSession();
        showLogin("세션이 만료됐어요. 다시 로그인해 주세요.");
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
