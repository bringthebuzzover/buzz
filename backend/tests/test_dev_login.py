"""Tests for the dev-only ``POST /api/auth/dev-login`` (Stage 4)."""

from __future__ import annotations

import pytest
from httpx import AsyncClient

from app.config import settings
from app.models.enums import OrgUserStatus, PortalRole
from tests.conftest import make_user, persist

REFRESH = settings.REFRESH_COOKIE_NAME


async def test_dev_login_default_picks_active_org(app_client: AsyncClient, db_session) -> None:
    user = await persist(db_session, make_user(status=OrgUserStatus.ACTIVE))
    resp = await app_client.post("/api/auth/dev-login", json={})
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["access_token"]
    assert data["user"]["id"] == str(user.id)
    assert REFRESH in resp.headers.get("set-cookie", "")


async def test_dev_login_prefers_org_with_instagram_token(
    app_client: AsyncClient, db_session
) -> None:
    """Tokenless active orgs (upsert_test_accounts View-as target) must not win."""
    from app.security.token_crypto import encrypt_token

    tokenless = await persist(
        db_session,
        make_user(status=OrgUserStatus.ACTIVE, instagram_user_id=None),
    )
    seeded = await persist(
        db_session,
        make_user(status=OrgUserStatus.ACTIVE, instagram_user_id="ig_seeded"),
    )
    seeded.instagram_access_token = encrypt_token("dev-long-lived")
    await db_session.flush()

    resp = await app_client.post("/api/auth/dev-login", json={})
    assert resp.status_code == 200
    assert resp.json()["data"]["user"]["id"] == str(seeded.id)
    assert resp.json()["data"]["user"]["id"] != str(tokenless.id)


async def test_dev_login_default_is_stable_when_created_at_ties(
    app_client: AsyncClient, db_session
) -> None:
    """Seed writes every user in one transaction, so created_at ties are normal.

    The seeded orgs all carry an Instagram token, so the tie is decided inside
    the tokenized branch of the order by. Without an id tiebreaker the winner
    depends on row order (heap updates and sort order), which made the Playwright
    default session flip between seeded orgs. The lowest id must win regardless
    of insert order.
    """
    import uuid

    from app.security.token_crypto import encrypt_token

    later_id = make_user(status=OrgUserStatus.ACTIVE, instagram_user_id="ig_later")
    later_id.id = uuid.UUID(int=2)
    earlier_id = make_user(status=OrgUserStatus.ACTIVE, instagram_user_id="ig_earlier")
    earlier_id.id = uuid.UUID(int=1)
    later_id.instagram_access_token = encrypt_token("dev-long-lived")
    earlier_id.instagram_access_token = encrypt_token("dev-long-lived")
    # Insert the higher id first so a tie sorted by insert order picks the wrong
    # org; only the explicit tiebreaker returns the lower id.
    await persist(db_session, later_id)
    await persist(db_session, earlier_id)
    assert later_id.created_at == earlier_id.created_at

    resp = await app_client.post("/api/auth/dev-login", json={})
    assert resp.status_code == 200
    assert resp.json()["data"]["user"]["id"] == str(earlier_id.id)


async def test_dev_login_by_user_id(app_client: AsyncClient, db_session) -> None:
    user = await persist(db_session, make_user())
    resp = await app_client.post("/api/auth/dev-login", json={"user_id": str(user.id)})
    assert resp.status_code == 200
    assert resp.json()["data"]["user"]["id"] == str(user.id)


async def test_dev_login_unknown_user_404(app_client: AsyncClient, db_session) -> None:
    import uuid

    resp = await app_client.post("/api/auth/dev-login", json={"user_id": str(uuid.uuid4())})
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "NOT_FOUND"


async def test_dev_login_disabled_outside_development(
    app_client: AsyncClient, db_session, monkeypatch: pytest.MonkeyPatch
) -> None:
    await persist(db_session, make_user(role=PortalRole.ORG))
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    resp = await app_client.post("/api/auth/dev-login", json={})
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "NOT_FOUND"
