#!/usr/bin/env python3
"""Meta Muse 용 릴레이 도우미 (표준 라이브러리만 사용).

릴레이 주소와 공용 키는 **환경변수에서만** 읽습니다. 이 파일에는 비밀값도,
내부 주소도 들어 있지 않습니다. (공개 저장소)

환경변수
  RELAY_URL 또는 RELAY_BASE_URL   예: https://<내-릴레이>.onrender.com
  RELAY_SHARED_KEY               공용 키 (값은 절대 출력하지 않음)
  RELAY_SESSION_TOKEN            feed 명령에만 필요 (선택)

사용 예
  python muse_relay.py signal
  python muse_relay.py pending --source pickle
  python muse_relay.py reply --id msg_abc123 --reply "정리해 봤어요"
  python muse_relay.py feed --limit 50

종료 코드
  0 성공 / 1 서버·네트워크 오류 / 2 설정 누락
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

TIMEOUT_SECONDS = 20.0


def _base_url() -> str:
    base = os.environ.get("RELAY_URL") or os.environ.get("RELAY_BASE_URL") or ""
    base = base.strip().rstrip("/")
    if not base:
        raise ConfigError("RELAY_URL 환경변수를 먼저 설정하세요.")
    return base


def _shared_key() -> str:
    key = os.environ.get("RELAY_SHARED_KEY", "").strip()
    if not key:
        raise ConfigError("RELAY_SHARED_KEY 환경변수가 필요합니다.")
    return key


class ConfigError(RuntimeError):
    """설정이 빠졌을 때."""


class RelayError(RuntimeError):
    """릴레이가 오류를 돌려줬을 때."""

    def __init__(self, status: int, detail: str) -> None:
        super().__init__(f"{status}: {detail}")
        self.status = status
        self.detail = detail


def _request(
    method: str,
    path: str,
    *,
    api_key: str | None = None,
    session_token: str | None = None,
    payload: dict | None = None,
) -> dict:
    url = _base_url() + path
    data = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if api_key:
        headers["X-API-Key"] = api_key
    if session_token:
        headers["Authorization"] = f"Bearer {session_token}"

    request = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            body = response.read().decode("utf-8")
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = exc.read().decode("utf-8")
        except Exception:  # noqa: BLE001 - best effort
            detail = exc.reason or ""
        raise RelayError(exc.code, str(detail)[:500]) from exc
    except urllib.error.URLError as exc:
        raise RelayError(0, f"연결 실패: {exc.reason}") from exc


# --------------------------------------------------------------------------- #
# 공개 헬퍼 — 프롬프트/스케줄러에서 import 해도 됩니다
# --------------------------------------------------------------------------- #
def signal() -> dict:
    """대기 중인 항목이 있는지 가볍게 확인."""
    return _request("GET", "/api/muse-chat/signal", api_key=_shared_key())


def pending(source: str | None = None) -> dict:
    """대기 항목 목록. source: 'web' | 'agent-room' | 'pickle' | None."""
    path = "/api/muse-chat/pending"
    if source:
        path += "?" + urllib.parse.urlencode({"source": source})
    return _request("GET", path, api_key=_shared_key())


def reply(item_id: str, text: str) -> dict:
    """답변 등록 (pending → done). 자동 회의면 다음 턴이 큐에 들어옵니다."""
    return _request(
        "POST",
        "/api/muse-chat/reply",
        api_key=_shared_key(),
        payload={"id": item_id, "reply": text},
    )


def feed(limit: int = 50, session_token: str | None = None) -> dict:
    """읽기 전용 피드 (세션 토큰 필요)."""
    token = session_token or os.environ.get("RELAY_SESSION_TOKEN", "").strip()
    if not token:
        raise ConfigError("feed 는 RELAY_SESSION_TOKEN(또는 --session-token)이 필요합니다.")
    return _request(
        "GET", f"/api/agent-chat/feed?limit={int(limit)}", session_token=token
    )


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #
def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="AI 비서실 릴레이 도우미 (signal / pending / reply / feed)"
    )
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("signal", help="대기 여부 확인")

    pending_parser = sub.add_parser("pending", help="대기 항목 목록")
    pending_parser.add_argument(
        "--source", choices=["web", "agent-room", "pickle"], default=None
    )

    reply_parser = sub.add_parser("reply", help="답변 등록")
    reply_parser.add_argument("--id", required=True, dest="item_id")
    reply_parser.add_argument("--reply", required=True, dest="text")

    feed_parser = sub.add_parser("feed", help="읽기 전용 피드")
    feed_parser.add_argument("--limit", type=int, default=50)
    feed_parser.add_argument("--session-token", default=None)

    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        if args.command == "signal":
            result = signal()
        elif args.command == "pending":
            result = pending(args.source)
        elif args.command == "reply":
            result = reply(args.item_id, args.text)
        elif args.command == "feed":
            result = feed(args.limit, args.session_token)
        else:  # pragma: no cover - argparse 가 먼저 막습니다
            return 2
    except ConfigError as exc:
        print(f"설정 오류: {exc}", file=sys.stderr)
        return 2
    except RelayError as exc:
        print(f"릴레이 오류: {exc.status} {exc.detail}", file=sys.stderr)
        return 1

    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
