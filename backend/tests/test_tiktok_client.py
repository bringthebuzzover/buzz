"""Unit tests for ``HttpTikTokClient`` with a stubbed httpx transport (no network)."""

from __future__ import annotations

import httpx
import pytest

from app import errors
from app.exceptions import BuzzAPIException
from app.services.tiktok import HttpTikTokClient, tiktok_configured

_TOKEN_OK = {
    "data": {
        "access_token": "tt-access",
        "refresh_token": "tt-refresh",
        "open_id": "oid-1",
        "scope": "user.info.basic,user.info.profile,user.info.stats",
        "expires_in": 3600,
        "refresh_expires_in": 86400,
    }
}


def _client(handler) -> HttpTikTokClient:
    transport = httpx.MockTransport(handler)
    return HttpTikTokClient(http=httpx.AsyncClient(transport=transport))


@pytest.mark.usefixtures("tiktok_settings")
async def test_exchange_code_success() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url == httpx.URL("https://open.tiktokapis.com/v2/oauth/token/")
        return httpx.Response(200, json=_TOKEN_OK)

    out = await _client(handler).exchange_code("auth-code")
    assert out.access_token == "tt-access"
    assert out.open_id == "oid-1"
    assert out.refresh_token == "tt-refresh"


@pytest.mark.usefixtures("tiktok_settings")
async def test_exchange_code_malformed_json_raises_buzz_api() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, content=b"not-json", headers={"Content-Type": "application/json"}
        )

    with pytest.raises(BuzzAPIException) as exc:
        await _client(handler).exchange_code("c")
    assert exc.value.status_code == 400
    assert exc.value.code == errors.OAUTH_STATE_INVALID


@pytest.mark.usefixtures("tiktok_settings")
async def test_exchange_code_provider_error_envelope_raises_buzz_api() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"error": "invalid_grant", "error_description": "Code was used"},
        )

    with pytest.raises(BuzzAPIException) as exc:
        await _client(handler).exchange_code("c")
    assert exc.value.code == errors.OAUTH_STATE_INVALID


@pytest.mark.usefixtures("tiktok_settings")
async def test_exchange_code_http_error_raises_buzz_api() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(400, json={"error": {"code": "bad_request", "message": "nope"}})

    with pytest.raises(BuzzAPIException) as exc:
        await _client(handler).exchange_code("c")
    assert exc.value.status_code == 400


@pytest.mark.usefixtures("tiktok_settings")
async def test_fetch_profile_success_v2_user_info_ok_envelope() -> None:
    """Regression: v2 User Info succeeds with error.code \"ok\" (not a failure)."""

    def handler(request: httpx.Request) -> httpx.Response:
        assert "open_id" in str(request.url)
        return httpx.Response(
            200,
            json={
                "data": {
                    "user": {
                        "open_id": "oid-1",
                        "username": "campus_creator",
                        "display_name": "Campus Creator",
                    }
                },
                "error": {"code": "ok", "message": "", "log_id": "mock-log-id"},
            },
        )

    profile = await _client(handler).fetch_profile("tok", "oid-1")
    assert profile.open_id == "oid-1"
    assert profile.username == "campus_creator"
    assert profile.display_name == "Campus Creator"


@pytest.mark.usefixtures("tiktok_settings")
async def test_fetch_profile_tolerates_missing_stats() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "data": {
                    "user": {
                        "open_id": "oid-1",
                        "username": "campus_creator",
                        "display_name": "Campus Creator",
                    }
                }
            },
        )

    profile = await _client(handler).fetch_profile("tok", "oid-1")
    assert profile.follower_count is None
    assert profile.likes_count is None


@pytest.mark.usefixtures("tiktok_settings")
async def test_fetch_profile_requires_nonempty_username() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"data": {"user": {"open_id": "oid-1", "username": "   "}}},
        )

    with pytest.raises(BuzzAPIException) as exc:
        await _client(handler).fetch_profile("tok", "oid-1")
    assert exc.value.code == errors.HTTP_ERROR
    assert exc.value.status_code == 502


@pytest.mark.usefixtures("tiktok_settings")
async def test_fetch_profile_open_id_mismatch() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"data": {"user": {"open_id": "other", "username": "creator"}}},
        )

    with pytest.raises(BuzzAPIException) as exc:
        await _client(handler).fetch_profile("tok", "oid-1")
    assert "did not match" in exc.value.message


@pytest.mark.usefixtures("tiktok_settings")
async def test_refresh_requires_open_id() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        payload = {
            "data": {
                "access_token": "new-access",
                "expires_in": 3600,
                "scope": "user.info.basic,user.info.profile,user.info.stats",
            }
        }
        return httpx.Response(200, json=payload)

    with pytest.raises(BuzzAPIException) as exc:
        await _client(handler).refresh_access_token("rt")
    assert exc.value.code == errors.OAUTH_TOKEN_RESPONSE_INVALID
    assert exc.value.status_code == 401


@pytest.mark.usefixtures("tiktok_settings")
async def test_refresh_malformed_json_does_not_leak_value_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"{", headers={"Content-Type": "application/json"})

    with pytest.raises(BuzzAPIException) as exc:
        await _client(handler).refresh_access_token("rt")
    # Unreadable response is a transient provider problem, not proof the grant
    # is dead, so it must not force the org to reconnect.
    assert exc.value.code == errors.HTTP_ERROR
    assert exc.value.code != errors.INSTAGRAM_TOKEN_EXPIRED


@pytest.mark.usefixtures("tiktok_settings")
@pytest.mark.parametrize(
    ("status", "expected_code"),
    [
        (400, errors.OAUTH_STATE_INVALID),
        (401, errors.OAUTH_STATE_INVALID),
        (500, errors.HTTP_ERROR),
    ],
)
async def test_refresh_error_classification(status: int, expected_code: str) -> None:
    """Only a provider rejection means the refresh token is dead."""

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status, json={"error": "invalid_request"})

    with pytest.raises(BuzzAPIException) as exc:
        await _client(handler).refresh_access_token("rt")
    assert exc.value.code == expected_code


@pytest.mark.usefixtures("tiktok_settings")
@pytest.mark.parametrize(
    ("status", "body", "content", "expected"),
    [
        (200, None, b"", True),
        (200, {}, None, True),
        (302, None, b"", False),
        (200, {"error": "invalid_token"}, None, False),
        (200, None, b"not-json", False),
        (500, None, b"", False),
    ],
)
async def test_revoke_interprets_status_and_body(
    status: int, body: dict | None, content: bytes | None, expected: bool
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if content is not None:
            return httpx.Response(status, content=content)
        return httpx.Response(status, json=body if body is not None else None)

    ok = await _client(handler).revoke("secret-token")
    assert ok is expected


@pytest.mark.usefixtures("tiktok_settings")
async def test_refresh_non_int_expires_in_is_not_a_dead_grant() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "data": {
                    "access_token": "new-access",
                    "refresh_token": "new-refresh",
                    "open_id": "oid-1",
                    "expires_in": "3600",
                    "scope": "user.info.basic,user.info.profile,user.info.stats",
                }
            },
        )

    with pytest.raises(BuzzAPIException) as exc:
        await _client(handler).refresh_access_token("rt")
    assert exc.value.code == errors.OAUTH_TOKEN_RESPONSE_INVALID


@pytest.mark.usefixtures("tiktok_settings")
async def test_refresh_without_scope_leaves_scope_empty() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "data": {
                    "access_token": "new-access",
                    "refresh_token": "new-refresh",
                    "open_id": "oid-1",
                    "expires_in": 3600,
                }
            },
        )

    bundle = await _client(handler).refresh_access_token("rt")
    assert bundle.scope == ()
    assert bundle.refresh_token == "new-refresh"


@pytest.mark.usefixtures("tiktok_settings")
def test_authorize_url_requests_video_list(monkeypatch) -> None:
    from app.config import Settings
    from app.services.tiktok import HttpTikTokClient

    default = Settings.model_fields["TIKTOK_SCOPES"].default
    assert "video.list" in default.split(",")
    monkeypatch.setattr("app.services.tiktok.settings.TIKTOK_SCOPES", default)
    url = HttpTikTokClient().build_authorize_url("oauth-state")
    assert "video.list" in url
    assert "user.info.basic" in url


def test_tiktok_configured_rejects_redirect_with_query(tiktok_settings, monkeypatch) -> None:
    monkeypatch.setattr(
        "app.services.tiktok.settings.TIKTOK_REDIRECT_URI",
        "https://test/callback?extra=1",
    )
    assert tiktok_configured() is False


def test_tiktok_configured_requires_https_host(tiktok_settings, monkeypatch) -> None:
    monkeypatch.setattr("app.services.tiktok.settings.TIKTOK_REDIRECT_URI", "https:///callback")
    assert tiktok_configured() is False


def test_tiktok_configured_rejects_redirect_with_fragment(tiktok_settings, monkeypatch) -> None:
    monkeypatch.setattr(
        "app.services.tiktok.settings.TIKTOK_REDIRECT_URI",
        "https://test/callback#fragment",
    )
    assert tiktok_configured() is False
