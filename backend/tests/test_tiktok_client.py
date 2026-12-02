"""Unit tests for ``HttpTikTokClient`` with a stubbed httpx transport (no network)."""

from __future__ import annotations

import httpx
import pytest

from app import errors
from app.exceptions import BuzzAPIException
from app.services.tiktok import HttpTikTokClient, TiktokRotatedRefreshError, tiktok_configured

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


@pytest.mark.usefixtures("tiktok_settings")
@pytest.mark.parametrize(
    ("metadata", "scope", "expiry"),
    [
        (
            {"scope": "user.info.basic,video.list", "refresh_expires_in": "86400"},
            ("user.info.basic", "video.list"),
            86400,
        ),
        ({"scope": "", "refresh_expires_in": 3600}, (), 3600),
        ({}, None, None),
        ({"scope": 123, "refresh_expires_in": -1}, None, None),
    ],
)
async def test_partial_rotation_keeps_independently_valid_metadata(metadata, scope, expiry) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"refresh_token": "rotated-refresh", **metadata})

    with pytest.raises(TiktokRotatedRefreshError) as exc:
        await _client(handler).refresh_access_token("rt")
    assert exc.value.rotated_refresh_token == "rotated-refresh"
    assert exc.value.rotated_scope == scope
    assert exc.value.rotated_refresh_expires_in == expiry
    assert exc.value.details is None
    assert exc.value.code == errors.OAUTH_TOKEN_RESPONSE_INVALID


@pytest.mark.usefixtures("tiktok_settings")
@pytest.mark.parametrize("status", [200, 401])
@pytest.mark.parametrize("operation", ["profile", "videos"])
@pytest.mark.parametrize(
    "code",
    [
        "access_token_invalid",
        "scope_not_authorized",
        "scope_permission_missed",
        "permission_denied",
    ],
)
async def test_read_authorization_errors_request_reconnect(status, operation, code) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status, json={"error": {"code": code}})

    client = _client(handler)
    with pytest.raises(BuzzAPIException) as exc:
        if operation == "profile":
            await client.fetch_profile("tok", "oid-1")
        else:
            await client.list_videos("tok")
    assert exc.value.code == errors.OAUTH_STATE_INVALID
    assert exc.value.status_code == 401
    assert "reconnect TikTok" in exc.value.message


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
@pytest.mark.parametrize("metadata", [{}, {"scope": ""}])
async def test_initial_grant_requires_scope(metadata) -> None:
    data = {key: value for key, value in _TOKEN_OK["data"].items() if key != "scope"}
    requests: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append((request.url.path, request.content.decode()))
        if request.url.path.endswith("/revoke/"):
            return httpx.Response(200, json={})
        return httpx.Response(200, json={"data": {**data, **metadata}})

    with pytest.raises(BuzzAPIException) as exc:
        await _client(handler).exchange_code("auth-code")
    assert exc.value.code == errors.OAUTH_TOKEN_RESPONSE_INVALID
    assert any(path.endswith("/revoke/") and "token=tt-access" in body for path, body in requests)


@pytest.mark.usefixtures("tiktok_settings")
@pytest.mark.parametrize("revoke_fails", [False, True], ids=["revoke-ok", "revoke-fails"])
async def test_exchange_code_partial_consent_revokes_access_token(revoke_fails: bool) -> None:
    requests: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append((request.url.path, request.content.decode()))
        if request.url.path.endswith("/revoke/"):
            if revoke_fails:
                raise httpx.ConnectError("network error", request=request)
            return httpx.Response(200, json={})
        return httpx.Response(
            200,
            json={"data": {**_TOKEN_OK["data"], "scope": "user.info.basic"}},
        )

    with pytest.raises(BuzzAPIException) as exc:
        await _client(handler).exchange_code("auth-code")
    assert exc.value.code == errors.OAUTH_STATE_INVALID
    assert exc.value.status_code == 400
    assert any(path.endswith("/revoke/") and "token=tt-access" in body for path, body in requests)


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
    ("status", "error", "expected_code"),
    [
        (400, "invalid_grant", errors.OAUTH_STATE_INVALID),
        (401, "access_denied", errors.OAUTH_STATE_INVALID),
        (200, "invalid_grant", errors.OAUTH_STATE_INVALID),
        (200, {"code": "access_denied", "message": "denied"}, errors.OAUTH_STATE_INVALID),
        (200, "rate_limit_exceeded", errors.HTTP_ERROR),
        (429, "rate_limit_exceeded", errors.HTTP_ERROR),
        (400, "invalid_client", errors.HTTP_ERROR),
        (408, "temporarily_unavailable", errors.HTTP_ERROR),
        (500, "server_error", errors.HTTP_ERROR),
    ],
)
async def test_refresh_error_classification(
    status: int, error: str | dict[str, str], expected_code: str
) -> None:
    """Only invalid_grant and access_denied mean the refresh token is dead."""

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status, json={"error": error})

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
@pytest.mark.parametrize(
    "scope", [None, "", "user.info.basic,user.info.profile,user.info.stats,video.list"]
)
async def test_refresh_non_int_expires_in_is_not_a_dead_grant(db_session, scope) -> None:
    """A numeric-string expiry must still persist the rotated refresh token."""

    from datetime import timedelta

    from app.jobs.tiktok_metric_sync import sync_tiktok_metrics
    from app.models.org_tiktok_connection import OrgTiktokConnection
    from app.security.token_crypto import decrypt_token, encrypt_token
    from app.services.tiktok import HttpTikTokClient
    from app.timeutils import utcnow
    from tests.conftest import make_org, make_user, persist

    user = await persist(db_session, make_user())
    org = await make_org(db_session, user, org_name="Refresh Expiry Org")
    await db_session.flush()
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="oid-1",
            granted_scopes="user.info.basic,user.info.profile,user.info.stats,video.list",
            access_token=encrypt_token("old-access"),
            refresh_token=encrypt_token("old-refresh"),
            access_token_expires_at=utcnow() - timedelta(minutes=5),
            refresh_token_expires_at=utcnow() + timedelta(days=30),
        )
    )
    await db_session.flush()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/video/list/"):
            return httpx.Response(
                200, json={"data": {"videos": [], "cursor": 0, "has_more": False}}
            )
        return httpx.Response(
            200,
            json={
                "data": {
                    "access_token": "new-access",
                    "refresh_token": "new-refresh",
                    "open_id": "oid-1",
                    "expires_in": "3600",
                    "refresh_expires_in": "86400",
                    **({"scope": scope} if scope is not None else {}),
                }
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        await sync_tiktok_metrics(db_session, HttpTikTokClient(http=http))

    row = await db_session.get(OrgTiktokConnection, org.id)
    assert row is not None
    await db_session.refresh(row)
    assert row.refresh_token is not None
    assert decrypt_token(row.refresh_token) == "new-refresh"
    assert decrypt_token(row.access_token) == "new-access"
    assert row.granted_scopes == (
        "user.info.basic,user.info.profile,user.info.stats,video.list"
        if scope is None
        else scope or None
    )
    assert row.reconnect_required is (scope == "")


@pytest.mark.usefixtures("tiktok_settings")
@pytest.mark.parametrize(("metadata", "scope"), [({}, None), ({"scope": ""}, ())])
async def test_refresh_distinguishes_omitted_and_empty_scope(metadata, scope) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "data": {
                    "access_token": "new-access",
                    "refresh_token": "new-refresh",
                    "open_id": "oid-1",
                    "expires_in": 3600,
                    **metadata,
                }
            },
        )

    bundle = await _client(handler).refresh_access_token("rt")
    assert bundle.scope == scope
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
