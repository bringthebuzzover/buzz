"""GET /api/config — the SPA's only source of feature flags.

The frontend renders what this reports, so these tests pin the contract the
SPA relies on: a known flag is always present, and an absent flag reads as off.
"""

from __future__ import annotations

import pytest
from httpx import AsyncClient

from app import flags
from app.flags import Flag


@pytest.mark.asyncio
async def test_config_publishes_resolved_flags(
    app_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        flags,
        "settings",
        type(
            "S",
            (),
            {
                "ENVIRONMENT": "staging",
                "BRAND_SELF_REGISTRATION_ENABLED": True,
                "TIKTOK_CLIENT_KEY": "k",
                "TIKTOK_CLIENT_SECRET": "s",
                "TIKTOK_REDIRECT_URI": "https://example.com/auth/tiktok/callback",
            },
        )(),
    )

    response = await app_client.get("/api/config")

    assert response.status_code == 200
    body = response.json()["data"]
    assert body["brandSelfRegistrationEnabled"] is True
    # Present, and true, because this deploy enables it and has credentials.
    assert body["features"] == {"tiktok_identity": True}


@pytest.mark.asyncio
async def test_config_reports_off_when_the_flag_is_off(
    app_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        flags,
        "settings",
        type(
            "S",
            (),
            {
                "ENVIRONMENT": "production",
                "BRAND_SELF_REGISTRATION_ENABLED": True,
                "TIKTOK_CLIENT_KEY": "k",
                "TIKTOK_CLIENT_SECRET": "s",
                "TIKTOK_REDIRECT_URI": "https://example.com/auth/tiktok/callback",
            },
        )(),
    )

    response = await app_client.get("/api/config")

    # Stated explicitly as false, so the SPA does not have to guess from absence.
    assert response.json()["data"]["features"] == {"tiktok_identity": False}
    assert Flag.TIKTOK_IDENTITY.value == "tiktok_identity"


@pytest.mark.asyncio
async def test_config_keeps_tiktok_identity_on_in_staging_without_oauth_creds(
    app_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        flags,
        "settings",
        type(
            "S",
            (),
            {
                "ENVIRONMENT": "staging",
                "BRAND_SELF_REGISTRATION_ENABLED": True,
                "TIKTOK_CLIENT_KEY": "",
                "TIKTOK_CLIENT_SECRET": "",
                "TIKTOK_REDIRECT_URI": "",
            },
        )(),
    )

    response = await app_client.get("/api/config")

    assert response.status_code == 200
    assert response.json()["data"]["features"] == {"tiktok_identity": True}
    assert flags.is_enabled(Flag.TIKTOK_IDENTITY) is False
