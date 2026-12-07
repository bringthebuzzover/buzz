"""Invariant tests for optional org TikTok profile OAuth."""

from __future__ import annotations

from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app import errors
from app.config import settings
from app.exceptions import BuzzAPIException
from app.models.enums import PortalRole, TiktokConnectionStatus
from app.models.org_tiktok_connection import OrgTiktokConnection
from app.models.organization import Organization
from app.models.user import User
from app.security import jwt
from app.security.token_crypto import decrypt_token, encrypt_token
from app.services.tiktok import TiktokTokenBundle
from app.services.tiktok_connection import _apply_token_bundle, tiktok_oauth_state_digest
from app.timeutils import utcnow
from tests.conftest import (
    FakeTikTokClient,
    make_org,
    make_user,
    mint_access_token,
    persist,
    set_request_cookies,
)


async def _active_org(db_session) -> tuple[dict[str, str], Organization, User]:
    user = await persist(db_session, make_user())
    user.edu_email = "tiktok@test.edu"
    org = await make_org(db_session, user, org_name="TikTok Test Org")
    org.tiktok_handle = "manual_handle"
    await db_session.flush()
    return {"Authorization": f"Bearer {mint_access_token(user)}"}, org, user


async def _bind_state(
    app_client: AsyncClient, headers: dict[str, str], org: Organization, user: User
) -> str:
    start = await app_client.post("/api/auth/tiktok/bind-start", headers=headers)
    assert start.status_code == 200
    state = start.cookies.get(settings.TIKTOK_OAUTH_STATE_COOKIE_NAME)
    assert state
    set_request_cookies(app_client, {settings.TIKTOK_OAUTH_STATE_COOKIE_NAME: state})
    return state


@pytest.mark.asyncio
async def test_bind_start_requires_tiktok_config(
    app_client: AsyncClient, db_session, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers, _org, _user = await _active_org(db_session)
    # Missing creds turns the feature flag off -> 404.
    resp = await app_client.post("/api/auth/tiktok/bind-start", headers=headers)
    assert resp.status_code == 404

    # All required settings present (flag on), but non-HTTPS redirect URI -> 400.
    monkeypatch.setattr(settings, "TIKTOK_CLIENT_KEY", "test-key")
    monkeypatch.setattr(settings, "TIKTOK_CLIENT_SECRET", "test-secret")
    monkeypatch.setattr(settings, "TIKTOK_REDIRECT_URI", "http://insecure.test/callback")
    resp_invalid = await app_client.post("/api/auth/tiktok/bind-start", headers=headers)
    assert resp_invalid.status_code == 400


@pytest.mark.asyncio
async def test_flag_off_gates_bind_callback_refresh_and_status_but_allows_disconnect(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    headers, org, _user = await _active_org(db_session)
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")

    # Unlinked org reports disabled even when OAuth credentials are configured.
    me = await app_client.get("/api/orgs/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["data"]["tiktokConnectionStatus"] == TiktokConnectionStatus.DISABLED.value

    bind = await app_client.post("/api/auth/tiktok/bind-start", headers=headers)
    assert bind.status_code == 404

    cb = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": "unused"},
    )
    assert cb.status_code == 404

    # Existing connection: refresh-profile is gated (404), disconnect stays open (200).
    now = utcnow()
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="tt_open_flag_off",
            provider_username="campusclub",
            access_token=encrypt_token("access-tok"),
            refresh_token=encrypt_token("refresh-tok"),
            access_token_expires_at=now + timedelta(hours=1),
            refresh_token_expires_at=now + timedelta(days=30),
        )
    )
    await db_session.flush()

    refresh = await app_client.post("/api/orgs/me/tiktok/refresh-profile", headers=headers)
    assert refresh.status_code == 404

    disc = await app_client.post("/api/orgs/me/tiktok/disconnect", headers=headers)
    assert disc.status_code == 200
    assert disc.json()["data"]["revoked"] is True
    assert fake_tiktok.revoke_calls == ["access-tok"]
    assert await db_session.get(OrgTiktokConnection, org.id) is None


@pytest.mark.asyncio
@pytest.mark.parametrize("bad_handle", ["@", "  @@  ", "   "])
async def test_patch_me_rejects_bare_at_or_blank_tiktok_handle(
    app_client: AsyncClient, db_session, bad_handle: str
) -> None:
    headers, org, _user = await _active_org(db_session)
    resp = await app_client.patch(
        "/api/orgs/me",
        headers=headers,
        json={"tiktokHandle": bad_handle},
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == errors.VALIDATION_ERROR
    await db_session.refresh(org)
    assert org.tiktok_handle == "manual_handle"


@pytest.mark.asyncio
async def test_patch_me_strips_leading_at_from_tiktok_handle_and_ignores_stored_bare_at(
    app_client: AsyncClient, db_session
) -> None:
    headers, org, _user = await _active_org(db_session)
    resp = await app_client.patch(
        "/api/orgs/me",
        headers=headers,
        json={"tiktokHandle": "  @next_club  "},
    )
    assert resp.status_code == 200
    assert resp.json()["data"]["tiktokHandle"] == "next_club"
    await db_session.refresh(org)
    assert org.tiktok_handle == "next_club"

    org.tiktok_handle = "@"
    await db_session.flush()
    me = await app_client.get("/api/orgs/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["data"]["tiktokHandle"] is None


@pytest.mark.asyncio
async def test_profile_status_disabled_without_config(app_client: AsyncClient, db_session) -> None:
    headers, _org, _user = await _active_org(db_session)
    resp = await app_client.get("/api/orgs/me", headers=headers)
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["tiktokConnectionStatus"] == TiktokConnectionStatus.DISABLED.value
    assert data["tiktokHandle"] == "manual_handle"


@pytest.mark.asyncio
async def test_bind_callback_disconnect_round_trip(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    cb = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    assert cb.status_code == 200
    assert cb.json()["data"]["ok"] is True
    assert fake_tiktok.seen_code == "auth-code"

    me = await app_client.get("/api/orgs/me", headers=headers)
    data = me.json()["data"]
    assert data["tiktokConnectionStatus"] == TiktokConnectionStatus.CONNECTED.value
    assert data["tiktokHandle"] == "campusclub"

    row = await db_session.scalar(
        select(OrgTiktokConnection).where(OrgTiktokConnection.org_id == org.id)
    )
    assert row is not None
    assert row.open_id == "tt_open_1"
    org_db = await db_session.get(Organization, org.id)
    assert org_db is not None
    assert org_db.tiktok_handle == "manual_handle"
    assert org_db.tiktok_oauth_pending_digest is None

    disc = await app_client.post("/api/orgs/me/tiktok/disconnect", headers=headers)
    assert disc.status_code == 200
    assert disc.json()["data"]["revoked"] is True
    assert fake_tiktok.revoke_calls

    me2 = await app_client.get("/api/orgs/me", headers=headers)
    assert me2.json()["data"]["tiktokConnectionStatus"] == TiktokConnectionStatus.UNLINKED.value
    assert me2.json()["data"]["tiktokHandle"] == "manual_handle"


@pytest.mark.asyncio
async def test_disconnect_clears_local_row_when_revoke_throws(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    assert (
        await app_client.post(
            "/api/auth/tiktok/callback",
            headers=headers,
            json={"code": "auth-code", "state": state},
        )
    ).status_code == 200

    fake_tiktok.revoke_error = RuntimeError("TikTok revoke blew up")
    disc = await app_client.post("/api/orgs/me/tiktok/disconnect", headers=headers)
    assert disc.status_code == 200
    assert disc.json()["data"]["revoked"] is False
    assert fake_tiktok.revoke_calls

    row = await db_session.scalar(
        select(OrgTiktokConnection).where(OrgTiktokConnection.org_id == org.id)
    )
    assert row is None
    org_db = await db_session.get(Organization, org.id)
    assert org_db is not None
    assert org_db.tiktok_oauth_pending_digest is None

    me = await app_client.get("/api/orgs/me", headers=headers)
    data = me.json()["data"]
    assert data["tiktokConnectionStatus"] == TiktokConnectionStatus.UNLINKED.value
    assert data["tiktokHandle"] == "manual_handle"


@pytest.mark.asyncio
async def test_manual_handle_locked_while_connected(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "c1", "state": state},
    )
    patch = await app_client.patch(
        "/api/orgs/me",
        headers=headers,
        json={"tiktokHandle": "other"},
    )
    assert patch.status_code == 409


@pytest.mark.asyncio
async def test_manual_handle_locked_while_reconnect_required(
    app_client: AsyncClient, db_session, fake_tiktok: FakeTikTokClient
) -> None:
    headers, org, user = await _active_org(db_session)
    now = utcnow()
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="tt_open_1",
            provider_username="campusclub",
            access_token=encrypt_token("x"),
            refresh_token=None,
            access_token_expires_at=now - timedelta(hours=1),
            refresh_token_expires_at=now - timedelta(hours=1),
            reconnect_required=True,
        )
    )
    await db_session.flush()
    patch = await app_client.patch(
        "/api/orgs/me",
        headers=headers,
        json={"tiktokHandle": "other"},
    )
    assert patch.status_code == 409


@pytest.mark.asyncio
async def test_callback_rejects_state_cookie_mismatch(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    set_request_cookies(app_client, {settings.TIKTOK_OAUTH_STATE_COOKIE_NAME: "wrong"})
    resp = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "c1", "state": state},
    )
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_callback_rejects_replay_after_success(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    first = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "c1", "state": state},
    )
    assert first.status_code == 200
    set_request_cookies(app_client, {settings.TIKTOK_OAUTH_STATE_COOKIE_NAME: state})
    replay = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "c1", "state": state},
    )
    assert replay.status_code == 401


@pytest.mark.asyncio
async def test_open_id_unique_across_orgs(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers_a, org_a, user_a = await _active_org(db_session)
    state_a = await _bind_state(app_client, headers_a, org_a, user_a)
    assert (
        await app_client.post(
            "/api/auth/tiktok/callback",
            headers=headers_a,
            json={"code": "first", "state": state_a},
        )
    ).status_code == 200

    user_b = await persist(db_session, make_user())
    user_b.edu_email = "b@test.edu"
    org_b = await make_org(db_session, user_b, org_name="Org B")
    headers_b = {"Authorization": f"Bearer {mint_access_token(user_b)}"}
    state_b = await _bind_state(app_client, headers_b, org_b, user_b)
    conflict = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers_b,
        json={"code": "second", "state": state_b},
    )
    assert conflict.status_code == 409
    assert fake_tiktok.revoke_calls == []
    assert await db_session.get(OrgTiktokConnection, org_a.id) is not None
    assert await db_session.get(OrgTiktokConnection, org_b.id) is None


@pytest.mark.asyncio
async def test_reconnect_with_other_orgs_open_id_does_not_revoke(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers_a, org_a, user_a = await _active_org(db_session)
    state_a = await _bind_state(app_client, headers_a, org_a, user_a)
    assert (
        await app_client.post(
            "/api/auth/tiktok/callback",
            headers=headers_a,
            json={"code": "first", "state": state_a},
        )
    ).status_code == 200

    user_b = await persist(db_session, make_user())
    user_b.edu_email = "b@test.edu"
    org_b = await make_org(db_session, user_b, org_name="Org B")
    now = utcnow()
    db_session.add(
        OrgTiktokConnection(
            org_id=org_b.id,
            open_id="tt_open_b_old",
            access_token=encrypt_token("old-access"),
            refresh_token=None,
            access_token_expires_at=now - timedelta(hours=1),
            reconnect_required=True,
        )
    )
    await db_session.flush()

    headers_b = {"Authorization": f"Bearer {mint_access_token(user_b)}"}
    state_b = await _bind_state(app_client, headers_b, org_b, user_b)
    conflict = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers_b,
        json={"code": "second", "state": state_b},
    )
    assert conflict.status_code == 409
    assert fake_tiktok.revoke_calls == []
    assert await db_session.get(OrgTiktokConnection, org_a.id) is not None


@pytest.mark.asyncio
async def test_callback_failure_consumes_matching_pending_digest(
    app_client: AsyncClient, db_session, fake_tiktok: FakeTikTokClient
) -> None:
    headers_a, org_a, user_a = await _active_org(db_session)
    state_a = await _bind_state(app_client, headers_a, org_a, user_a)
    assert (
        await app_client.post(
            "/api/auth/tiktok/callback",
            headers=headers_a,
            json={"code": "first", "state": state_a},
        )
    ).status_code == 200

    user_b = await persist(db_session, make_user())
    user_b.edu_email = "b@test.edu"
    org_b = await make_org(db_session, user_b, org_name="Org B")
    headers_b = {"Authorization": f"Bearer {mint_access_token(user_b)}"}
    state_b = await _bind_state(app_client, headers_b, org_b, user_b)
    conflict = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers_b,
        json={"code": "second", "state": state_b},
    )
    assert conflict.status_code == 409
    assert fake_tiktok.revoke_calls == []
    assert await db_session.get(OrgTiktokConnection, org_a.id) is not None
    org_b_db = await db_session.get(Organization, org_b.id)
    assert org_b_db is not None
    assert org_b_db.tiktok_oauth_pending_digest is None


@pytest.mark.asyncio
async def test_connected_while_unconfigured_shows_linked_handle(
    app_client: AsyncClient,
    db_session,
) -> None:
    headers, org, _user = await _active_org(db_session)
    now = utcnow()
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="tt_open_cached",
            provider_username="cachedcreator",
            granted_scopes="user.info.basic,user.info.profile,user.info.stats,video.list",
            access_token=encrypt_token("x"),
            refresh_token=None,
            access_token_expires_at=now + timedelta(hours=1),
            refresh_token_expires_at=None,
            reconnect_required=False,
        )
    )
    await db_session.flush()
    me = await app_client.get("/api/orgs/me", headers=headers)
    data = me.json()["data"]
    assert data["tiktokHandle"] == "cachedcreator"
    assert data["tiktokConnectionStatus"] == TiktokConnectionStatus.CONNECTED.value

    disc = await app_client.post("/api/orgs/me/tiktok/disconnect", headers=headers)
    assert disc.status_code == 200
    assert disc.json()["data"]["revoked"] is False
    me2 = await app_client.get("/api/orgs/me", headers=headers)
    assert me2.json()["data"]["tiktokConnectionStatus"] == TiktokConnectionStatus.DISABLED.value


@pytest.mark.asyncio
async def test_callback_provider_failure_consumes_digest_without_500(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    fake_tiktok.exchange_error = BuzzAPIException(
        errors.OAUTH_STATE_INVALID,
        "TikTok rejected the authorization code.",
        status_code=400,
    )
    resp = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "bad", "state": state},
    )
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == errors.OAUTH_STATE_INVALID
    org_db = await db_session.get(Organization, org.id)
    assert org_db is not None
    assert org_db.tiktok_oauth_pending_digest is None
    row = await db_session.scalar(
        select(OrgTiktokConnection).where(OrgTiktokConnection.org_id == org.id)
    )
    assert row is None


@pytest.mark.asyncio
async def test_stale_bind_attempt_does_not_clear_newer_digest(
    app_client: AsyncClient, db_session, fake_tiktok: FakeTikTokClient
) -> None:
    headers, org, user = await _active_org(db_session)
    state_old = await _bind_state(app_client, headers, org, user)
    state_new = jwt.create_tiktok_oauth_state_token(bind_user_id=user.id, bind_org_id=org.id)
    payload_new = jwt.decode_token(state_new, expected_type=jwt.TIKTOK_OAUTH_STATE_TOKEN_TYPE)
    org_db = await db_session.get(Organization, org.id)
    assert org_db is not None
    org_db.tiktok_oauth_pending_digest = tiktok_oauth_state_digest(payload_new.jti)
    await db_session.flush()
    set_request_cookies(app_client, {settings.TIKTOK_OAUTH_STATE_COOKIE_NAME: state_old})
    stale = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "c1", "state": state_old},
    )
    assert stale.status_code == 401
    await db_session.refresh(org_db)
    assert org_db.tiktok_oauth_pending_digest == tiktok_oauth_state_digest(payload_new.jti)


@pytest.mark.asyncio
async def test_connect_syncs_profile_fields(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    assert (
        await app_client.post(
            "/api/auth/tiktok/callback",
            headers=headers,
            json={"code": "auth-code", "state": state},
        )
    ).status_code == 200

    me = await app_client.get("/api/orgs/me", headers=headers)
    profile = me.json()["data"]["tiktokProfile"]
    assert profile is not None
    assert profile["displayName"] == "Club"
    assert profile["handle"] == "campusclub"
    assert profile["followerCount"] == 4200
    assert profile["likesCount"] == 12800
    assert profile["videoCount"] == 37

    row = await db_session.scalar(
        select(OrgTiktokConnection).where(OrgTiktokConnection.org_id == org.id)
    )
    assert row is not None
    assert row.profile_synced_at is not None
    assert row.follower_count == 4200


@pytest.mark.asyncio
async def test_connect_tolerates_missing_stats(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    fake_tiktok.include_stats = False
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    cb = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    assert cb.status_code == 200

    me = await app_client.get("/api/orgs/me", headers=headers)
    profile = me.json()["data"]["tiktokProfile"]
    assert profile is not None
    assert profile["followerCount"] is None
    assert profile["likesCount"] is None


@pytest.mark.asyncio
async def test_refresh_profile_updates_wire_shape(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )

    fake_tiktok.follower_count = 9000
    refresh = await app_client.post("/api/orgs/me/tiktok/refresh-profile", headers=headers)
    assert refresh.status_code == 200
    body = refresh.json()["data"]
    assert body["followerCount"] == 9000
    assert fake_tiktok.profile_fetch_calls == 2


@pytest.mark.asyncio
async def test_refresh_profile_rejects_view_as(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )

    admin = await persist(db_session, make_user(role=PortalRole.ADMIN))
    view_as = jwt.create_access_token(
        user.id,
        user.portal_role,
        user.status,
        token_version=user.token_version or 0,
        impersonated_by=admin.id,
        impersonator_token_version=admin.token_version or 0,
    )
    resp = await app_client.post(
        "/api/orgs/me/tiktok/refresh-profile",
        headers={"Authorization": f"Bearer {view_as}"},
    )
    assert resp.status_code == 403


async def _expire_access_token(db_session, org: Organization) -> None:
    row = await db_session.get(OrgTiktokConnection, org.id)
    assert row is not None
    row.access_token_expires_at = utcnow() - timedelta(minutes=1)
    await db_session.flush()


@pytest.mark.asyncio
async def test_refresh_persists_rotated_refresh_token(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """TikTok invalidates the old refresh token, so the new one must be stored."""

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    await _expire_access_token(db_session, org)

    resp = await app_client.post("/api/orgs/me/tiktok/refresh-profile", headers=headers)
    assert resp.status_code == 200
    assert fake_tiktok.refresh_calls == 1

    row = await db_session.get(OrgTiktokConnection, org.id)
    await db_session.refresh(row)
    assert fake_tiktok.refresh_token_issued is not None
    assert decrypt_token(row.refresh_token) == fake_tiktok.refresh_token_issued


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("code", "status", "reconnect"),
    [(errors.OAUTH_STATE_INVALID, 401, True), (errors.HTTP_ERROR, 502, False)],
)
@pytest.mark.parametrize("replaced", [False, True])
async def test_rotation_survives_profile_fetch_failure(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
    code,
    status,
    reconnect,
    replaced,
    monkeypatch,
) -> None:
    """A failed profile call must not roll back the rotated refresh token."""

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    await _expire_access_token(db_session, org)
    org_id = org.id
    await db_session.commit()
    fake_tiktok.refresh_scope = (
        "user.info.basic",
        "user.info.profile",
        "user.info.stats",
        "video.list",
    )
    fake_tiktok.profile_fetch_error = BuzzAPIException(
        code, "TikTok profile fetch failed.", status_code=status
    )
    if replaced:
        from sqlalchemy import update

        real_fetch = fake_tiktok.fetch_profile

        async def replace_before_fetch(access_token, open_id):
            await db_session.execute(
                update(OrgTiktokConnection)
                .where(OrgTiktokConnection.org_id == org.id)
                .values(access_token=encrypt_token("replacement-access"))
                .execution_options(synchronize_session=False)
            )
            await db_session.commit()
            return await real_fetch(access_token, open_id)

        monkeypatch.setattr(fake_tiktok, "fetch_profile", replace_before_fetch)

    resp = await app_client.post("/api/orgs/me/tiktok/refresh-profile", headers=headers)
    assert resp.status_code == status
    assert resp.json()["error"]["code"] == code
    assert fake_tiktok.refresh_token_issued is not None

    await db_session.rollback()
    row = await db_session.get(OrgTiktokConnection, org_id)
    assert row is not None
    assert decrypt_token(row.refresh_token) == fake_tiktok.refresh_token_issued
    assert row.granted_scopes == "user.info.basic,user.info.profile,user.info.stats,video.list"
    assert row.reconnect_required is (reconnect and not replaced)


@pytest.mark.asyncio
async def test_refresh_without_expiry_keeps_stored_deadline(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """A refresh that omits ``refresh_expires_in`` must not erase the deadline."""

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    row = await db_session.get(OrgTiktokConnection, org.id)
    original_deadline = row.refresh_token_expires_at
    assert original_deadline is not None

    await _expire_access_token(db_session, org)
    fake_tiktok.refresh_expires_in = None

    resp = await app_client.post("/api/orgs/me/tiktok/refresh-profile", headers=headers)
    assert resp.status_code == 200

    await db_session.refresh(row)
    assert row.refresh_token_expires_at is not None
    assert row.refresh_token_expires_at == original_deadline


@pytest.mark.asyncio
async def test_rejected_refresh_persists_reconnect_required(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """A 401 from TikTok must leave the row flagged, not silently connected."""

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    await _expire_access_token(db_session, org)
    fake_tiktok.refresh_error = BuzzAPIException(
        errors.OAUTH_STATE_INVALID, "TikTok authorization expired.", status_code=401
    )

    resp = await app_client.post("/api/orgs/me/tiktok/refresh-profile", headers=headers)
    assert resp.status_code == 401

    row = await db_session.get(OrgTiktokConnection, org.id)
    await db_session.refresh(row)
    assert row.reconnect_required is True

    profile = await app_client.get("/api/orgs/me", headers=headers)
    assert profile.json()["data"]["tiktokConnectionStatus"] == "reconnect_required"


@pytest.mark.asyncio
async def test_view_as_cannot_bind_or_disconnect(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """View as is read-only: it must not start or end a TikTok grant."""

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )

    admin = await persist(db_session, make_user(role=PortalRole.ADMIN))
    view_as = jwt.create_access_token(
        user.id,
        user.portal_role,
        user.status,
        token_version=user.token_version or 0,
        impersonated_by=admin.id,
        impersonator_token_version=admin.token_version or 0,
    )
    view_headers = {"Authorization": f"Bearer {view_as}"}

    bind = await app_client.post("/api/auth/tiktok/bind-start", headers=view_headers)
    assert bind.status_code in (401, 403)
    unlink = await app_client.post("/api/orgs/me/tiktok/disconnect", headers=view_headers)
    assert unlink.status_code in (401, 403)
    assert await db_session.get(OrgTiktokConnection, org.id) is not None


@pytest.mark.asyncio
@pytest.mark.parametrize("reason", ["expired", "missing"])
async def test_disconnect_refreshes_expired_or_missing_access_token_before_revoking(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
    reason: str,
) -> None:
    """TikTok /revoke/ requires an access_token, so refresh first when unusable."""

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    if reason == "expired":
        await _expire_access_token(db_session, org)
    else:
        row = await db_session.get(OrgTiktokConnection, org.id)
        assert row is not None
        row.access_token = ""
        await db_session.flush()

    resp = await app_client.post("/api/orgs/me/tiktok/disconnect", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["data"]["revoked"] is True
    assert fake_tiktok.refresh_calls == 1
    assert fake_tiktok.revoke_calls == ["fake-tt-access-refreshed"]
    assert await db_session.get(OrgTiktokConnection, org.id) is None


@pytest.mark.asyncio
async def test_disconnect_proceeds_when_refresh_fails_for_expired_access_token(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """Best-effort revoke must still delete the local row if refresh fails."""

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    await _expire_access_token(db_session, org)
    fake_tiktok.refresh_error = BuzzAPIException(
        errors.OAUTH_STATE_INVALID, "TikTok authorization expired.", status_code=401
    )

    resp = await app_client.post("/api/orgs/me/tiktok/disconnect", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["data"]["revoked"] is False
    assert fake_tiktok.refresh_calls == 1
    assert fake_tiktok.revoke_calls == []
    assert await db_session.get(OrgTiktokConnection, org.id) is None


@pytest.mark.asyncio
async def test_failed_profile_fetch_revokes_new_grant(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """A connect that cannot store its tokens must revoke them."""

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    fake_tiktok.profile_fetch_error = BuzzAPIException(
        errors.HTTP_ERROR, "TikTok profile fetch failed.", status_code=502
    )

    resp = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    assert resp.status_code == 502
    assert fake_tiktok.revoke_calls == ["fake-tt-access"]
    assert await db_session.get(OrgTiktokConnection, org.id) is None


@pytest.mark.asyncio
async def test_transient_refresh_error_does_not_force_reconnect(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """A provider blip must leave the connection usable."""

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    await _expire_access_token(db_session, org)
    fake_tiktok.refresh_error = BuzzAPIException(
        errors.HTTP_ERROR, "TikTok is unavailable.", status_code=502
    )

    resp = await app_client.post("/api/orgs/me/tiktok/refresh-profile", headers=headers)
    assert resp.status_code == 502

    row = await db_session.get(OrgTiktokConnection, org.id)
    await db_session.refresh(row)
    assert row.reconnect_required is False


@pytest.mark.asyncio
async def test_unconfigured_with_expired_grant_reports_reconnect(
    app_client: AsyncClient,
    db_session,
) -> None:
    """A dead stored grant must not read as connected just because keys are gone."""

    user = await persist(db_session, make_user())
    org = await make_org(db_session, user, org_name="Stale TikTok Org")
    await db_session.flush()
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="stale-open-id",
            access_token=encrypt_token("stale-access"),
            access_token_expires_at=utcnow() - timedelta(hours=1),
        )
    )
    await db_session.flush()

    resp = await app_client.get(
        "/api/orgs/me", headers={"Authorization": f"Bearer {mint_access_token(user)}"}
    )
    assert resp.status_code == 200
    assert resp.json()["data"]["tiktokConnectionStatus"] == "reconnect_required"


@pytest.mark.asyncio
@pytest.mark.parametrize("scope", [None, ()], ids=["omitted", "empty"])
async def test_refresh_distinguishes_omitted_and_empty_scope(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
    scope,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    row = await db_session.get(OrgTiktokConnection, org.id)
    assert row is not None
    row.granted_scopes = "user.info.basic,user.info.profile,user.info.stats,video.list"
    stored_refresh = row.refresh_token
    await db_session.flush()
    await _expire_access_token(db_session, org)
    fake_tiktok.refresh_scope = scope

    resp = await app_client.post("/api/orgs/me/tiktok/refresh-profile", headers=headers)
    assert resp.status_code == (200 if scope is None else 401)

    await db_session.refresh(row)
    assert row.granted_scopes == (
        "user.info.basic,user.info.profile,user.info.stats,video.list" if scope is None else None
    )
    assert row.refresh_token != stored_refresh
    assert row.reconnect_required is (scope is not None)


@pytest.mark.parametrize("reconnect", [False, True])
def test_refresh_without_scope_preserves_reconnect_flag(reconnect) -> None:
    row = OrgTiktokConnection(granted_scopes="user.info.basic", reconnect_required=reconnect)
    bundle = TiktokTokenBundle(
        access_token="new-access",
        refresh_token="new-refresh",
        open_id="test-open",
        scope=None,
        expires_in=3600,
        refresh_expires_in=86400,
    )

    _apply_token_bundle(row, bundle)

    assert row.granted_scopes == "user.info.basic"
    assert row.reconnect_required is reconnect


@pytest.mark.asyncio
async def test_unparseable_refresh_does_not_require_reconnect(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    await _expire_access_token(db_session, org)
    fake_tiktok.refresh_error = BuzzAPIException(
        errors.OAUTH_TOKEN_RESPONSE_INVALID,
        "TikTok token response was incomplete.",
        status_code=401,
    )

    resp = await app_client.post("/api/orgs/me/tiktok/refresh-profile", headers=headers)
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == errors.OAUTH_TOKEN_RESPONSE_INVALID

    row = await db_session.get(OrgTiktokConnection, org.id)
    await db_session.refresh(row)
    assert row.reconnect_required is False


@pytest.mark.asyncio
async def test_profile_fetch_gap_disconnect_does_not_overwrite_new_account(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """A swap during the profile fetch must not stamp the old snapshot on the new row."""

    from sqlalchemy import delete, insert

    headers, org, user = await _active_org(db_session)
    org_id = org.id
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    await _expire_access_token(db_session, org)
    fake_tiktok.display_name = "Old Club"
    fake_tiktok.follower_count = 9999
    fake_tiktok.avatar_url = "https://cdn.test/old.jpg"

    async def fetch_and_swap(access_token: str, open_id: str):
        profile = await FakeTikTokClient.fetch_profile(fake_tiktok, access_token, open_id)
        await db_session.execute(
            delete(OrgTiktokConnection)
            .where(OrgTiktokConnection.org_id == org.id)
            .execution_options(synchronize_session=False)
        )
        await db_session.execute(
            insert(OrgTiktokConnection).values(
                org_id=org.id,
                open_id="swapped-open",
                provider_username="newclub",
                display_name="Swapped Name",
                avatar_url="https://cdn.test/swapped.jpg",
                follower_count=1,
                access_token=encrypt_token("swapped-access"),
                refresh_token=encrypt_token("swapped-refresh"),
                access_token_expires_at=utcnow() + timedelta(hours=2),
                refresh_token_expires_at=utcnow() + timedelta(days=20),
                granted_scopes="user.info.basic,user.info.profile,user.info.stats",
            )
        )
        await db_session.commit()
        return profile

    fake_tiktok.fetch_profile = fetch_and_swap  # type: ignore[method-assign]

    resp = await app_client.post("/api/orgs/me/tiktok/refresh-profile", headers=headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()["data"]
    assert body["displayName"] == "Swapped Name"
    assert body["followerCount"] == 1

    db_session.expire_all()
    row = await db_session.get(OrgTiktokConnection, org_id)
    assert row is not None
    assert row.open_id == "swapped-open"
    assert row.display_name == "Swapped Name"
    assert row.follower_count == 1
    assert row.avatar_url == "https://cdn.test/swapped.jpg"
    assert row.refresh_token is not None
    assert decrypt_token(row.refresh_token) == "swapped-refresh"


@pytest.mark.asyncio
async def test_manual_handle_and_config_stay_available_without_oauth_creds(
    app_client: AsyncClient, db_session
) -> None:
    headers, org, _user = await _active_org(db_session)

    cfg = await app_client.get("/api/config")
    assert cfg.status_code == 200
    assert cfg.json()["data"]["features"]["tiktok_identity"] is True

    patched = await app_client.patch(
        "/api/orgs/me",
        headers=headers,
        json={"tiktokHandle": "@manual_without_oauth"},
    )
    assert patched.status_code == 200
    assert patched.json()["data"]["tiktokConnectionStatus"] == TiktokConnectionStatus.DISABLED.value
    assert patched.json()["data"]["tiktokHandle"] == "manual_without_oauth"
    await db_session.refresh(org)
    assert org.tiktok_handle == "manual_without_oauth"

    bind_resp = await app_client.post("/api/auth/tiktok/bind-start", headers=headers)
    assert bind_resp.status_code == 404
    assert (
        await app_client.post(
            "/api/auth/tiktok/callback",
            headers=headers,
            json={"code": "c", "state": "s"},
        )
    ).status_code == 404
    assert (
        await app_client.post("/api/orgs/me/tiktok/refresh-profile", headers=headers)
    ).status_code == 404


@pytest.mark.asyncio
async def test_callback_reports_new_mode_and_open_id(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """A first connect tells the UI it is new and which account it stored."""

    headers, _org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, _org, user)

    resp = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["mode"] == "new"
    assert data["openId"] == fake_tiktok.open_id
    assert data["ok"] is True


@pytest.mark.asyncio
async def test_callback_reports_reconnect_for_an_existing_row(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id=fake_tiktok.open_id,
            provider_username="buzz.test",
            granted_scopes="user.info.basic,user.info.profile,user.info.stats,video.list",
            access_token=encrypt_token("old-access"),
            refresh_token=encrypt_token("old-refresh"),
            access_token_expires_at=utcnow() + timedelta(hours=1),
            refresh_token_expires_at=utcnow() + timedelta(days=30),
            # A dead grant is what lets bind-start open a reconnect at all.
            reconnect_required=True,
        )
    )
    await db_session.commit()
    state = await _bind_state(app_client, headers, org, user)
    second = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    assert second.status_code == 200
    assert second.json()["data"]["mode"] == "reconnect"


@pytest.mark.asyncio
async def test_partial_grant_revokes_and_leaves_no_row(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """A new account that withholds a scope must not stay linked."""

    from app.services.tiktok import EXPECTED_TIKTOK_SCOPES, TiktokScopeError

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    full = sorted(EXPECTED_TIKTOK_SCOPES)
    partial = tuple(full[:-1])
    bundle = TiktokTokenBundle(
        access_token="partial-access",
        refresh_token="partial-refresh",
        open_id=fake_tiktok.open_id,
        scope=partial,
        expires_in=3600,
        refresh_expires_in=86400,
    )
    fake_tiktok.exchange_error = TiktokScopeError(
        bundle,
        "OAUTH_STATE_INVALID",
        "TikTok did not return the required permissions.",
    )

    resp = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    assert resp.status_code == 400
    assert fake_tiktok.revoke_calls == ["partial-access"]
    assert await db_session.get(OrgTiktokConnection, org.id) is None


@pytest.mark.asyncio
async def test_partial_grant_for_another_orgs_account_does_not_revoke(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """Revoking here would kill the other org's working grant at TikTok."""

    from app.services.tiktok import EXPECTED_TIKTOK_SCOPES, TiktokScopeError

    other_user = await persist(db_session, make_user())
    other_org = await make_org(db_session, other_user, org_name="Owner Org")
    await db_session.flush()
    db_session.add(
        OrgTiktokConnection(
            org_id=other_org.id,
            open_id=fake_tiktok.open_id,
            provider_username="already_linked",
            granted_scopes="user.info.basic,user.info.profile,user.info.stats,video.list",
            access_token=encrypt_token("other-access"),
            refresh_token=encrypt_token("other-refresh"),
            access_token_expires_at=utcnow() + timedelta(hours=1),
            refresh_token_expires_at=utcnow() + timedelta(days=30),
        )
    )
    await db_session.commit()

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    full = sorted(EXPECTED_TIKTOK_SCOPES)
    bundle = TiktokTokenBundle(
        access_token="partial-access",
        refresh_token=None,
        open_id=fake_tiktok.open_id,
        scope=tuple(full[:-1]),
        expires_in=3600,
        refresh_expires_in=None,
    )
    fake_tiktok.exchange_error = TiktokScopeError(
        bundle,
        "OAUTH_STATE_INVALID",
        "TikTok did not return the required permissions.",
    )

    resp = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    assert resp.status_code == 409
    assert fake_tiktok.revoke_calls == []
    assert await db_session.get(OrgTiktokConnection, other_org.id) is not None


@pytest.mark.asyncio
async def test_discard_unconfirmed_removes_the_matching_account(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    created = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    open_id = created.json()["data"]["openId"]

    resp = await app_client.post(
        "/api/orgs/me/tiktok/discard-unconfirmed",
        headers=headers,
        json={"openId": open_id},
    )
    assert resp.status_code == 200
    assert resp.json()["data"]["revoked"] is True
    assert await db_session.get(OrgTiktokConnection, org.id) is None


@pytest.mark.asyncio
async def test_discard_unconfirmed_refuses_a_mismatched_open_id(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """A stale tab must never remove an account it did not create."""

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )

    resp = await app_client.post(
        "/api/orgs/me/tiktok/discard-unconfirmed",
        headers=headers,
        json={"openId": "some-other-open-id"},
    )
    assert resp.status_code == 409
    assert "changed" in resp.json()["error"]["message"]
    assert await db_session.get(OrgTiktokConnection, org.id) is not None


@pytest.mark.asyncio
async def test_discard_unconfirmed_without_a_row_preserves_pending_state(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """No row is not an error, and it must not cancel a newer in-flight bind."""

    headers, org, user = await _active_org(db_session)
    # Leave a pending digest behind, as an in-flight bind would.
    state = await _bind_state(app_client, headers, org, user)
    assert state

    resp = await app_client.post(
        "/api/orgs/me/tiktok/discard-unconfirmed",
        headers=headers,
        json={"openId": fake_tiktok.open_id},
    )
    assert resp.status_code == 200
    assert resp.json()["data"]["revoked"] is False
    fresh = await db_session.get(Organization, org.id)
    assert fresh is not None
    assert fresh.tiktok_oauth_pending_digest is not None


@pytest.mark.asyncio
async def test_three_scope_row_reads_as_reconnect_required(
    app_client: AsyncClient,
    db_session,
) -> None:
    """A row stored before video.list was required must ask the org to reconnect."""

    headers, org, _user = await _active_org(db_session)
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="tt_legacy_three_scope",
            provider_username="legacycreator",
            granted_scopes="user.info.basic,user.info.profile,user.info.stats",
            access_token=encrypt_token("x"),
            refresh_token=encrypt_token("y"),
            access_token_expires_at=utcnow() + timedelta(hours=1),
            refresh_token_expires_at=utcnow() + timedelta(days=30),
            reconnect_required=False,
        )
    )
    await db_session.flush()

    me = await app_client.get("/api/orgs/me", headers=headers)
    assert me.json()["data"]["tiktokConnectionStatus"] == (
        TiktokConnectionStatus.RECONNECT_REQUIRED.value
    )


@pytest.mark.asyncio
async def test_bind_start_allowed_for_a_three_scope_row(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """The org must be able to act on that prompt instead of being locked out."""

    headers, org, _user = await _active_org(db_session)
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="tt_legacy_three_scope",
            provider_username="legacycreator",
            granted_scopes="user.info.basic,user.info.profile,user.info.stats",
            access_token=encrypt_token("x"),
            refresh_token=encrypt_token("y"),
            access_token_expires_at=utcnow() + timedelta(hours=1),
            refresh_token_expires_at=utcnow() + timedelta(days=30),
            reconnect_required=False,
        )
    )
    await db_session.flush()

    resp = await app_client.post("/api/auth/tiktok/bind-start", headers=headers)
    assert resp.status_code == 200


@pytest.mark.asyncio
async def test_partial_grant_with_failed_revoke_tells_the_org_to_remove_it(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """A zombie grant must not be silent.

    TikTok issues tokens, the partial scope set fails the connect, and the
    revoke fails too. BUZZ stores nothing, so the only way the org can clear the
    live grant is in TikTok settings — the error has to say that.
    """

    from app.services.tiktok import EXPECTED_TIKTOK_SCOPES, TiktokScopeError

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    full = sorted(EXPECTED_TIKTOK_SCOPES)
    fake_tiktok.revoke_ok = False
    fake_tiktok.exchange_error = TiktokScopeError(
        TiktokTokenBundle(
            access_token="zombie-access",
            refresh_token=None,
            open_id=fake_tiktok.open_id,
            scope=tuple(full[:-1]),
            expires_in=3600,
            refresh_expires_in=None,
        ),
        "OAUTH_STATE_INVALID",
        "TikTok did not return the required permissions.",
    )

    resp = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    assert resp.status_code == 400
    assert fake_tiktok.revoke_calls == ["zombie-access"]
    message = resp.json()["error"]["message"]
    assert "remove access" in message
    assert "did not link this account" in message
    assert await db_session.get(OrgTiktokConnection, org.id) is None


@pytest.mark.asyncio
async def test_partial_grant_with_successful_revoke_keeps_the_plain_message(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """When the cleanup worked, do not send the org on a manual TikTok errand."""

    from app.services.tiktok import EXPECTED_TIKTOK_SCOPES, TiktokScopeError

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    full = sorted(EXPECTED_TIKTOK_SCOPES)
    fake_tiktok.revoke_ok = True
    fake_tiktok.exchange_error = TiktokScopeError(
        TiktokTokenBundle(
            access_token="partial-access",
            refresh_token=None,
            open_id=fake_tiktok.open_id,
            scope=tuple(full[:-1]),
            expires_in=3600,
            refresh_expires_in=None,
        ),
        "OAUTH_STATE_INVALID",
        "TikTok did not return the required permissions.",
    )

    resp = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    assert resp.status_code == 400
    assert resp.json()["error"]["message"] == "TikTok did not return the required permissions."
    assert await db_session.get(OrgTiktokConnection, org.id) is None


@pytest.mark.asyncio
async def test_failed_profile_fetch_with_failed_revoke_keeps_the_upstream_status(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """A failed profile fetch leaves a live grant unless the revoke lands.

    The upstream status must survive: a TikTok 502 is not a client error, and
    alerting keys off it.
    """

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    fake_tiktok.revoke_ok = False
    fake_tiktok.profile_fetch_error = BuzzAPIException(
        errors.HTTP_ERROR, "TikTok profile fetch failed.", status_code=502
    )

    resp = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    assert resp.status_code == 502
    assert fake_tiktok.revoke_calls == ["fake-tt-access"]
    message = resp.json()["error"]["message"]
    assert message.startswith("BUZZ could not finish connecting TikTok.")
    assert "remove access" in message
    assert await db_session.get(OrgTiktokConnection, org.id) is None


@pytest.mark.asyncio
async def test_failed_profile_fetch_on_a_dead_token_does_not_claim_a_live_grant(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    """TikTok already refused the token, so BUZZ must not send the org hunting.

    A 401 here means the grant is dead or rejected. The revoke fails for the
    same reason, and telling the user to remove an app that is not listed sends
    them in a loop.
    """

    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    fake_tiktok.revoke_ok = False
    fake_tiktok.profile_fetch_error = BuzzAPIException(
        errors.OAUTH_STATE_INVALID,
        "TikTok authorization expired; reconnect TikTok.",
        status_code=401,
    )

    resp = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    assert resp.status_code == 401
    assert "remove access" not in resp.json()["error"]["message"]
    assert await db_session.get(OrgTiktokConnection, org.id) is None


@pytest.mark.asyncio
async def test_failed_profile_fetch_with_successful_revoke_keeps_the_plain_error(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, _org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, _org, user)
    fake_tiktok.revoke_ok = True
    fake_tiktok.profile_fetch_error = BuzzAPIException(
        errors.HTTP_ERROR, "TikTok profile fetch failed.", status_code=502
    )

    resp = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    assert resp.status_code == 502
    assert resp.json()["error"]["message"] == "TikTok profile fetch failed."
    assert fake_tiktok.revoke_calls == ["fake-tt-access"]


@pytest.mark.asyncio
async def test_discard_unconfirmed_rejects_view_as(
    app_client: AsyncClient,
    db_session,
    fake_tiktok: FakeTikTokClient,
) -> None:
    headers, org, user = await _active_org(db_session)
    state = await _bind_state(app_client, headers, org, user)
    created = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=headers,
        json={"code": "auth-code", "state": state},
    )
    open_id = created.json()["data"]["openId"]

    admin = await persist(db_session, make_user(role=PortalRole.ADMIN))
    view_as = jwt.create_access_token(
        user.id,
        user.portal_role,
        user.status,
        token_version=user.token_version or 0,
        impersonated_by=admin.id,
        impersonator_token_version=admin.token_version or 0,
    )
    resp = await app_client.post(
        "/api/orgs/me/tiktok/discard-unconfirmed",
        headers={"Authorization": f"Bearer {view_as}"},
        json={"openId": open_id},
    )
    assert resp.status_code == 403
