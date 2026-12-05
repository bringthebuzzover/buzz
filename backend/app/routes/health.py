"""Public liveness endpoint.

Returns the standard envelope so CI / uptime checks and the Stage 1.2
smoke test all see the same shape every other endpoint uses. Also pings
the database so Railway / uptime monitors catch a dead Postgres.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app import errors
from app.config import settings
from app.deps.db import get_db
from app.exceptions import BuzzAPIException
from app.flags import public_flags
from app.response import APIResponse, DataResponse, api_response
from app.schemas.acks import HealthStatusResponse, PublicConfigResponse

router = APIRouter(tags=["health"])


@router.get("/health", response_model=DataResponse[HealthStatusResponse])
async def get_health(db: AsyncSession = Depends(get_db)) -> APIResponse:
    """Liveness probe used by smoke tests and the CI envelope check.

    Returns 503 when Postgres is unreachable so Railway healthchecks fail
    closed rather than reporting a healthy API with a dead DB.
    """

    try:
        await db.execute(text("SELECT 1"))
    except Exception as exc:  # noqa: BLE001 — any DB failure is unhealthy
        raise BuzzAPIException(
            errors.INTERNAL_ERROR,
            "Database unavailable.",
            status_code=503,
        ) from exc

    # A flag switched on for this environment with no credentials is a deploy
    # bug, not a product choice: the feature would silently do nothing. It is
    # warned about at startup (see main.py) rather than failing this probe,
    # because 503 here would take down a healthy API over a config gap.
    return api_response(data=HealthStatusResponse(status="ok", version="0.1.0"))


@router.get("/config", response_model=DataResponse[PublicConfigResponse])
async def get_public_config() -> APIResponse:
    """Public, unauthenticated feature flags the SPA needs before login.

    Lets the brand-apply page hide itself when self-registration is disabled,
    and carries the flag values that keep the SPA and API in step. The SPA
    renders what this reports rather than deciding on its own, so a
    half-finished deploy (new frontend, old API) cannot show a feature the
    API will refuse.
    """

    return api_response(
        data=PublicConfigResponse(
            brand_self_registration_enabled=settings.BRAND_SELF_REGISTRATION_ENABLED,
            features=public_flags(),
        )
    )
