"""Security boundaries for the fixed staging test-org login; no upstream calls."""

from dataclasses import replace
from datetime import timedelta
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import select

from app import errors, flags
from app.config import settings
from app.constants import TEST_ORG_ID, TEST_ORG_USER_ID
from app.deps.auth import _load_user_from_bearer, require_active_role
from app.exceptions import BuzzAPIException
from app.flags import Flag, is_enabled
from app.models.admin_audit_event import AdminAuditEvent
from app.models.enums import OrgUserStatus, PortalRole
from app.models.organization import Organization
from app.models.user import User
from app.security import jwt
from app.services.test_org_session import TEST_ORG_SESSION_SECONDS, validate_test_org_session
from app.services.tiktok_connection import tiktok_bind_start
from app.timeutils import utcnow
from tests.conftest import (
    make_application,
    make_brand,
    make_drop,
    make_org,
    make_user,
    mint_access_token,
    persist,
)

LOGIN = "/api/auth/admin/test-org-login"
ORIGIN = "https://app.example.test"


@pytest.fixture
def enabled(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "staging")
    monkeypatch.setattr(settings, "FRONTEND_URL", ORIGIN)


@pytest.fixture
async def fixture_org(db_session):
    user = make_user(instagram_user_id=None)
    user.id = TEST_ORG_USER_ID
    await persist(db_session, user)
    org = await make_org(db_session, user)
    org.id = TEST_ORG_ID
    await db_session.flush()
    return user, org


@pytest.fixture
async def admin_request(db_session):
    admin = await persist(db_session, make_user(role=PortalRole.ADMIN))
    return admin, {"Authorization": f"Bearer {mint_access_token(admin)}", "Origin": ORIGIN}


@pytest.mark.parametrize("environment", ["development", "staging", "production"])
def test_default_off_and_staging_only(monkeypatch, environment):
    monkeypatch.setattr(settings, "ENVIRONMENT", environment)
    assert is_enabled(Flag.STAGING_TEST_ORG_LOGIN) == (environment == "staging")


@pytest.mark.parametrize("environment", ["development", "staging", "production"])
async def test_overview_exposes_flag_and_public_config_hides_it(
    app_client, admin_request, monkeypatch, environment
):
    monkeypatch.setattr(settings, "ENVIRONMENT", environment)
    _admin, headers = admin_request
    overview = await app_client.get("/api/admin/overview", headers=headers)
    assert overview.status_code == 200
    assert overview.json()["data"]["testOrgLoginEnabled"] == (environment == "staging")

    config = await app_client.get("/api/config")
    assert config.status_code == 200
    assert "staging_test_org_login" not in config.json()["data"]["features"]


@pytest.mark.parametrize(
    "boundary",
    [
        "disabled",
        "development",
        "production",
        "other_user",
        "org_role",
        "org_status",
        "mapping",
        "missing_org",
        "missing_admin",
        "admin_role",
        "admin_status",
        "admin_revoked",
        "deadline",
    ],
)
async def test_scope_is_rechecked_without_database_or_upstream(enabled, monkeypatch, boundary):
    user = make_user(instagram_user_id=None)
    user.id = TEST_ORG_USER_ID
    admin = make_user(role=PortalRole.ADMIN)
    org = Organization(id=TEST_ORG_ID, user_id=user.id)
    scope = jwt.TestOrgSession(
        admin_id=admin.id,
        admin_token_version=0,
        expires_at=int(utcnow().timestamp()) + TEST_ORG_SESSION_SECONDS,
    )
    if boundary == "disabled":
        monkeypatch.setitem(
            flags._REGISTRY,
            Flag.STAGING_TEST_ORG_LOGIN,
            replace(
                flags.spec(Flag.STAGING_TEST_ORG_LOGIN),
                environments={"development": False, "staging": False, "production": False},
            ),
        )
    elif boundary == "development":
        monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    elif boundary == "production":
        monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    elif boundary == "other_user":
        user.id = make_user().id
    elif boundary == "org_role":
        user.portal_role = "admin"
    elif boundary == "org_status":
        user.status = "denied"
    elif boundary == "mapping":
        org.user_id = admin.id
    elif boundary == "missing_org":
        org = None
    elif boundary == "missing_admin":
        admin = None
    elif boundary == "admin_role":
        admin.portal_role = "org"
    elif boundary == "admin_status":
        admin.status = "denied"
    elif boundary == "admin_revoked":
        admin.token_version = 1
    elif boundary == "deadline":
        scope.expires_at = int(utcnow().timestamp()) - 1
    db = AsyncMock()
    db.get.side_effect = lambda model, identity, **_kwargs: org if model is Organization else admin
    with pytest.raises(BuzzAPIException) as rejected:
        await validate_test_org_session(db, user, scope)
    assert rejected.value.status_code == 401


async def test_validate_test_org_session_reads_fresh_rows(enabled):
    user = make_user(instagram_user_id=None)
    user.id = TEST_ORG_USER_ID
    admin = make_user(role=PortalRole.ADMIN)
    org = Organization(id=TEST_ORG_ID, user_id=user.id)
    scope = jwt.TestOrgSession(
        admin_id=admin.id,
        admin_token_version=0,
        expires_at=int(utcnow().timestamp()) + TEST_ORG_SESSION_SECONDS,
    )
    rows = {(Organization, TEST_ORG_ID): org, (User, admin.id): admin}
    db = AsyncMock()
    db.get.side_effect = lambda model, identity, **_kwargs: rows.get((model, identity))
    await validate_test_org_session(db, user, scope)
    assert [call.kwargs for call in db.get.call_args_list] == [
        {"populate_existing": True},
        {"populate_existing": True},
    ]


async def test_scoped_bearer_bypass_never_leaks_to_ordinary_org_login(enabled, tiktok_settings):
    user = make_user(instagram_user_id=None)
    user.id = TEST_ORG_USER_ID
    admin = make_user(role=PortalRole.ADMIN)
    org = Organization(id=TEST_ORG_ID, user_id=user.id)
    scope = jwt.TestOrgSession(
        admin_id=admin.id,
        admin_token_version=0,
        expires_at=int(utcnow().timestamp()) + TEST_ORG_SESSION_SECONDS,
    )
    rows = {(User, user.id): user, (User, admin.id): admin, (Organization, org.id): org}
    db = AsyncMock()
    db.get.side_effect = lambda model, identity, **_kwargs: rows.get((model, identity))
    token = jwt.create_access_token(user.id, "org", "active", test_org=scope)
    loaded = await _load_user_from_bearer(f"Bearer {token}", db)
    assert await require_active_role(PortalRole.ORG)(loaded) is user
    db.scalar.side_effect = [user, org, None]
    state = await tiktok_bind_start(db, loaded)
    claims = jwt.decode_token(state, expected_type=jwt.TIKTOK_OAUTH_STATE_TOKEN_TYPE)
    assert (claims.bind, claims.bind_org) == (str(user.id), str(org.id))
    with pytest.raises(BuzzAPIException):
        await require_active_role(PortalRole.ADMIN)(loaded)
    view_as = jwt.create_access_token(user.id, "org", "active", impersonated_by=admin.id)
    viewed = await _load_user_from_bearer(f"Bearer {view_as}", db)
    with pytest.raises(BuzzAPIException) as rejected:
        await tiktok_bind_start(db, viewed)
    assert rejected.value.status_code == 403
    ordinary = await _load_user_from_bearer(f"Bearer {mint_access_token(user)}", db)
    with pytest.raises(BuzzAPIException):
        await require_active_role(PortalRole.ORG)(ordinary)


async def test_login_audited_scoped_and_refresh_capped(
    app_client, db_session, fixture_org, admin_request, enabled, monkeypatch
):
    user, org = fixture_org
    admin, headers = admin_request
    issued = utcnow() - timedelta(minutes=4)
    monkeypatch.setattr("app.security.jwt.utcnow", lambda: issued)
    monkeypatch.setattr("app.routes.auth.utcnow", lambda: issued)
    response = await app_client.post(LOGIN, json={}, headers=headers)
    assert response.status_code == 200
    assert response.json()["data"]["user"]["impersonated_by"] is None
    access = jwt.decode_token(response.json()["data"]["access_token"], expected_type="access")
    refresh = jwt.decode_token(
        response.cookies[settings.REFRESH_COOKIE_NAME], expected_type="refresh"
    )
    assert access.sub == refresh.sub == str(user.id)
    assert access.imp is None
    assert access.test_org == refresh.test_org
    assert refresh.test_org.admin_id == admin.id
    assert 0 < access.exp - access.iat <= TEST_ORG_SESSION_SECONDS
    assert refresh.exp == refresh.test_org.expires_at
    cookie_headers = response.headers.get_list("set-cookie")
    refresh_header = next(
        h for h in cookie_headers if h.startswith(settings.REFRESH_COOKIE_NAME + "=")
    )
    assert "HttpOnly" in refresh_header and "SameSite=lax" in refresh_header
    assert (
        f"Max-Age={TEST_ORG_SESSION_SECONDS}" in refresh_header or "Max-Age=899" in refresh_header
    )
    for name in (
        settings.VIEW_AS_COOKIE_NAME,
        settings.OAUTH_STATE_COOKIE_NAME,
        settings.TIKTOK_OAUTH_STATE_COOKIE_NAME,
    ):
        assert any(h.startswith(name + "=") and "Max-Age=0" in h for h in cookie_headers)
    audit = (await db_session.scalars(select(AdminAuditEvent))).one()
    assert (audit.actor_user_id, audit.org_id, audit.action) == (admin.id, org.id, "test_org_login")
    later = utcnow()
    monkeypatch.setattr("app.security.jwt.utcnow", lambda: later)
    monkeypatch.setattr("app.routes.auth.utcnow", lambda: later)
    rotated = await app_client.post("/api/auth/refresh")
    assert rotated.status_code == 200
    rotated_refresh = jwt.decode_token(
        rotated.cookies[settings.REFRESH_COOKIE_NAME], expected_type="refresh"
    )
    assert rotated_refresh.test_org == refresh.test_org
    assert rotated_refresh.exp == refresh.exp
    assert rotated.json()["data"]["user"]["portal_role"] == "org"
    # The initial access was revoked by standard refresh rotation.
    assert (
        await app_client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {response.json()['data']['access_token']}"},
        )
    ).status_code == 401


@pytest.mark.parametrize(
    "role,status", [("org", "active"), ("brand", "active"), ("admin", "denied")]
)
async def test_only_active_admin_can_start(app_client, db_session, enabled, role, status):
    user = await persist(db_session, make_user(role=PortalRole(role), status=OrgUserStatus(status)))
    response = await app_client.post(
        LOGIN,
        json={},
        headers={"Authorization": f"Bearer {mint_access_token(user)}", "Origin": ORIGIN},
    )
    assert response.status_code == 403
    assert not response.headers.get_list("set-cookie")


@pytest.mark.parametrize(
    "change",
    [
        "no_origin",
        "foreign_origin",
        "body_identity",
        "query_identity",
        "form",
        "get",
        "anonymous",
        "disabled",
        "development",
        "production",
    ],
)
async def test_post_and_identity_selection_protected(
    app_client, admin_request, enabled, monkeypatch, change
):
    _admin, headers = admin_request
    kwargs = {"headers": headers.copy(), "json": {}}
    url, method = LOGIN, "POST"
    if change == "no_origin":
        kwargs["headers"].pop("Origin")
    elif change == "foreign_origin":
        kwargs["headers"]["Origin"] = "https://other.example.test"
    elif change == "body_identity":
        kwargs["json"] = {"user_id": str(TEST_ORG_USER_ID)}
    elif change == "query_identity":
        url += f"?user_id={TEST_ORG_USER_ID}"
    elif change == "form":
        kwargs = {"headers": headers, "data": {"user_id": str(TEST_ORG_USER_ID)}}
    elif change == "get":
        method = "GET"
    elif change == "anonymous":
        kwargs["headers"].pop("Authorization")
    elif change == "disabled":
        monkeypatch.setitem(
            flags._REGISTRY,
            Flag.STAGING_TEST_ORG_LOGIN,
            replace(
                flags.spec(Flag.STAGING_TEST_ORG_LOGIN),
                environments={"development": False, "staging": False, "production": False},
            ),
        )
    elif change == "development":
        monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    elif change == "production":
        monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    response = await app_client.request(method, url, **kwargs)
    assert response.status_code in (401, 403, 404, 405, 422)
    assert not response.headers.get_list("set-cookie")


async def test_normal_org_tiktok_eligible_but_not_admin_or_instagram_login(
    app_client, db_session, fixture_org, admin_request, enabled, fake_tiktok
):
    user, org = fixture_org
    normal_header = f"Bearer {mint_access_token(user)}"
    ordinary = await _load_user_from_bearer(normal_header, db_session)
    with pytest.raises(BuzzAPIException):
        await require_active_role(PortalRole.ORG)(ordinary)
    _admin, headers = admin_request
    login = await app_client.post(LOGIN, json={}, headers=headers)
    assert login.status_code == 200
    token_header = {"Authorization": "Bearer " + login.json()["data"]["access_token"]}
    assert (await app_client.get("/api/orgs/me", headers=token_header)).status_code == 200
    assert (await app_client.get("/api/admin/overview", headers=token_header)).status_code == 403
    assert (
        await app_client.post("/api/auth/instagram/bind-start", headers=token_header)
    ).status_code == 403
    bind = await app_client.post("/api/auth/tiktok/bind-start", headers=token_header)
    assert bind.status_code == 200
    state = bind.cookies[settings.TIKTOK_OAUTH_STATE_COOKIE_NAME]
    claims = jwt.decode_token(state, expected_type=jwt.TIKTOK_OAUTH_STATE_TOKEN_TYPE)
    assert (claims.bind, claims.bind_org) == (str(user.id), str(org.id))
    callback = await app_client.post(
        "/api/auth/tiktok/callback",
        headers=token_header,
        json={"code": "fake-code", "state": state},
    )
    assert callback.status_code == 200
    assert fake_tiktok.seen_code == "fake-code"
    assert (await app_client.post("/api/auth/refresh")).status_code == 200


async def test_get_drop_uses_org_detail_for_test_org_session(
    app_client, db_session, fixture_org, admin_request, enabled
):
    user, org = fixture_org
    brand = await make_brand(db_session)
    drop = await make_drop(db_session, brand, total_product_units=42)
    await make_application(db_session, drop, org)
    _admin, headers = admin_request
    login = await app_client.post(LOGIN, json={}, headers=headers)
    assert login.status_code == 200
    test_org_headers = {"Authorization": "Bearer " + login.json()["data"]["access_token"]}

    detail = await app_client.get(f"/api/drops/{drop.id}", headers=test_org_headers)
    assert detail.status_code == 200
    assert detail.json()["data"]["totalProductUnits"] == 42
    assert detail.json()["data"]["alreadyApplied"] is True

    ordinary_headers = {"Authorization": f"Bearer {mint_access_token(user)}"}
    public_detail = await app_client.get(f"/api/drops/{drop.id}", headers=ordinary_headers)
    assert public_detail.status_code == 200
    assert public_detail.json()["data"]["totalProductUnits"] is None
    assert public_detail.json()["data"]["alreadyApplied"] is False


@pytest.mark.parametrize(
    "mismatch",
    ["missing_user", "missing_org", "unowned_org", "inactive_user", "wrong_role"],
)
async def test_login_fixture_mismatch_does_not_return_unauthorized(
    app_client, db_session, admin_request, enabled, mismatch
):
    _admin, headers = admin_request
    if mismatch != "missing_user":
        user = make_user(
            role=PortalRole.BRAND if mismatch == "wrong_role" else PortalRole.ORG,
            status=OrgUserStatus.DENIED if mismatch == "inactive_user" else OrgUserStatus.ACTIVE,
            instagram_user_id=None,
        )
        user.id = TEST_ORG_USER_ID
        await persist(db_session, user)
        if mismatch == "unowned_org":
            other = await persist(db_session, make_user(instagram_user_id=None))
            org = await make_org(db_session, other)
            org.id = TEST_ORG_ID
            await db_session.flush()
        elif mismatch != "missing_org":
            org = await make_org(db_session, user)
            org.id = TEST_ORG_ID
            await db_session.flush()

    response = await app_client.post(LOGIN, json={}, headers=headers)
    expected_status = 409 if mismatch in ("inactive_user", "wrong_role") else 404
    assert response.status_code == expected_status
    assert response.json()["error"]["code"] != errors.UNAUTHORIZED
    assert not response.headers.get_list("set-cookie")


async def test_refresh_clears_cookie_if_post_lock_test_org_validation_fails(
    app_client, fixture_org, admin_request, enabled, monkeypatch
):
    _admin, headers = admin_request
    login = await app_client.post(LOGIN, json={}, headers=headers)
    assert login.status_code == 200

    monkeypatch.setattr(
        "app.services.test_org_session.validate_test_org_session",
        AsyncMock(
            side_effect=BuzzAPIException(
                errors.UNAUTHORIZED, "Test organization session has ended.", status_code=401
            )
        ),
    )
    refreshed = await app_client.post("/api/auth/refresh")
    assert refreshed.status_code == 401
    assert refreshed.json()["error"]["code"] == errors.UNAUTHORIZED
    cookie_headers = refreshed.headers.get_list("set-cookie")
    assert any(
        h.startswith(settings.REFRESH_COOKIE_NAME + "=") and "Max-Age=0" in h
        for h in cookie_headers
    )
    assert any(
        h.startswith(settings.VIEW_AS_COOKIE_NAME + "=") and "Max-Age=0" in h
        for h in cookie_headers
    )


async def test_test_org_session_ignores_expired_ig_token_on_fixture(
    app_client, db_session, fixture_org, admin_request, enabled
):
    user, _org = fixture_org
    user.instagram_access_token = "undecryptable-or-expired"
    user.instagram_token_expires_at = utcnow() - timedelta(days=1)
    await db_session.flush()
    _admin, headers = admin_request
    login = await app_client.post(LOGIN, json={}, headers=headers)
    assert login.status_code == 200
    token_header = {"Authorization": "Bearer " + login.json()["data"]["access_token"]}
    me = await app_client.get("/api/auth/me", headers=token_header)
    assert me.status_code == 200


async def test_login_accepts_case_insensitive_json_content_type(
    app_client, fixture_org, admin_request, enabled
):
    _admin, headers = admin_request
    response = await app_client.post(
        LOGIN,
        content=b"{}",
        headers={**headers, "Content-Type": "Application/JSON; charset=utf-8"},
    )
    assert response.status_code == 200
