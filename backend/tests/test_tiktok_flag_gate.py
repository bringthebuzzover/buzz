"""Flagged TikTok routes refuse when the flag is off.

Hiding UI is not a gate: a stale bundle, a cached config response, or a
hand-crafted request can still reach these routes. These tests pin the server as
the authority, for a fully authenticated org, so the 404 comes from the flag and
not from a missing session.
"""

from __future__ import annotations

import pytest
from httpx import AsyncClient

from app import flags
from app.config import settings
from app.flags import Flag
from tests.conftest import make_org, make_user, mint_access_token, persist

# Disconnect is deliberately absent: it is the way an org removes a link it
# already made, and it must keep working even with the flag off.
TIKTOK_ROUTES = [
    ("POST", "/api/auth/tiktok/bind-start"),
    ("POST", "/api/orgs/me/tiktok/refresh-profile"),
]


@pytest.fixture
def flag_off(monkeypatch: pytest.MonkeyPatch):
    """Switch the TikTok feature off, with credentials present.

    Credentials stay valid on purpose: this proves the *flag* closed the route,
    not a missing key.
    """

    monkeypatch.setattr(
        flags,
        "settings",
        type(
            "S",
            (),
            {
                "ENVIRONMENT": "production",
                "TIKTOK_CLIENT_KEY": "k",
                "TIKTOK_CLIENT_SECRET": "s",
                "TIKTOK_REDIRECT_URI": "https://example.com/auth/tiktok/callback",
            },
        )(),
    )


async def _org_headers(db_session) -> dict[str, str]:
    user = await persist(db_session, make_user())
    user.edu_email = "flag@test.edu"
    await make_org(db_session, user, org_name="Flag Test Org")
    await db_session.flush()
    return {"Authorization": f"Bearer {mint_access_token(user)}"}


@pytest.mark.asyncio
@pytest.mark.parametrize(("method", "path"), TIKTOK_ROUTES)
async def test_tiktok_routes_are_unavailable_when_flag_is_off(
    app_client: AsyncClient, db_session, flag_off, method: str, path: str
) -> None:
    headers = await _org_headers(db_session)
    assert flags.is_enabled(Flag.TIKTOK_IDENTITY) is False

    response = await app_client.request(method, path, headers=headers)

    # 404, not 403: with the feature unpublished, "does not exist" is the
    # truthful answer and reveals nothing about what is coming.
    assert response.status_code == 404
    body = response.json()
    assert body["data"] is None
    assert body["error"]["code"] == "NOT_FOUND"


@pytest.mark.asyncio
async def test_config_does_not_advertise_the_feature_when_off(
    app_client: AsyncClient, flag_off
) -> None:
    """The SPA reads this, so it must agree with the route gate."""

    response = await app_client.get("/api/config")

    assert response.json()["data"]["features"] == {"tiktok_identity": False}


@pytest.mark.asyncio
async def test_flag_on_keeps_the_routes_alive(
    app_client: AsyncClient, db_session, tiktok_settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Guard against the gate swallowing a legitimately enabled feature."""

    # Real settings for this case: the route also reads the OAuth cookie name
    # and other config, which a minimal stand-in cannot provide.
    monkeypatch.setattr(settings, "ENVIRONMENT", "staging")
    headers = await _org_headers(db_session)

    response = await app_client.post("/api/auth/tiktok/bind-start", headers=headers)

    assert response.status_code == 200
    assert "authorizeUrl" in response.json()["data"]


@pytest.mark.asyncio
async def test_disconnect_stays_available_with_the_flag_off(
    app_client: AsyncClient, db_session, flag_off
) -> None:
    """Gating disconnect would trap an org with a live link behind a flag it
    cannot influence, so it stays open and clears the row locally."""

    headers = await _org_headers(db_session)
    assert flags.is_enabled(Flag.TIKTOK_IDENTITY) is False

    response = await app_client.post("/api/orgs/me/tiktok/disconnect", headers=headers)

    assert response.status_code == 200
    # No credentials, so nothing was revoked at TikTok, but the local row is gone.
    assert response.json()["data"]["revoked"] is False
