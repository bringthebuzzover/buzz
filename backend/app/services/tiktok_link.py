"""TikTok connection projection helpers (no org profile orchestration imports)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession

from app import errors
from app.exceptions import BuzzAPIException
from app.flags import Flag, is_enabled
from app.models.enums import TiktokConnectionStatus
from app.models.org_tiktok_connection import OrgTiktokConnection
from app.models.organization import Organization
from app.schemas.orgs import OrgTiktokProfileResponse
from app.services.instagram import canonical_instagram_handle
from app.services.tiktok import EXPECTED_TIKTOK_SCOPES, tiktok_configured


def _as_utc(exp: datetime) -> datetime:
    if exp.tzinfo is None:
        return exp.replace(tzinfo=timezone.utc)
    return exp


def access_token_still_valid(row: OrgTiktokConnection, *, now: datetime | None = None) -> bool:
    now = now or datetime.now(timezone.utc)
    return _as_utc(row.access_token_expires_at) > now


def refresh_token_still_valid(row: OrgTiktokConnection, *, now: datetime | None = None) -> bool:
    if not row.refresh_token:
        return False
    exp = row.refresh_token_expires_at
    if exp is None:
        return False
    now = now or datetime.now(timezone.utc)
    return _as_utc(exp) > now


def has_required_tiktok_scopes(connection: OrgTiktokConnection) -> bool:
    """Whether the stored grant covers every scope BUZZ needs.

    A row written before ``video.list`` became required still has live tokens,
    so without this it would read as connected and quietly never sync posts.
    """

    granted = {part for part in (connection.granted_scopes or "").split(",") if part}
    return EXPECTED_TIKTOK_SCOPES.issubset(granted)


def connection_needs_reconnect(connection: OrgTiktokConnection) -> bool:
    if connection.reconnect_required:
        return True
    if not has_required_tiktok_scopes(connection):
        return True
    if access_token_still_valid(connection):
        return False
    if refresh_token_still_valid(connection):
        return False
    return True


def tiktok_connection_status(connection: OrgTiktokConnection | None) -> TiktokConnectionStatus:
    if connection is None:
        if is_enabled(Flag.TIKTOK_IDENTITY) and tiktok_configured():
            return TiktokConnectionStatus.UNLINKED
        return TiktokConnectionStatus.DISABLED
    # A stored connection is judged by its tokens even when credentials are
    # missing: reporting "connected" for a dead grant would offer actions that
    # cannot work.
    if connection_needs_reconnect(connection):
        return TiktokConnectionStatus.RECONNECT_REQUIRED
    return TiktokConnectionStatus.CONNECTED


def effective_tiktok_handle(
    org: Organization, connection: OrgTiktokConnection | None
) -> str | None:
    if connection is not None and connection.provider_username:
        handle = canonical_instagram_handle(connection.provider_username)
        if handle:
            return handle
    manual = canonical_instagram_handle(org.tiktok_handle)
    return manual or None


def org_has_active_tiktok_link(connection: OrgTiktokConnection | None) -> bool:
    if connection is None:
        return False
    return not connection_needs_reconnect(connection)


def assert_manual_tiktok_editable(connection: OrgTiktokConnection | None) -> None:
    if connection is not None:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "Disconnect TikTok before editing the manual handle.",
            status_code=409,
        )


async def get_connection_for_org(db: AsyncSession, org_id: uuid.UUID) -> OrgTiktokConnection | None:
    return await db.get(OrgTiktokConnection, org_id)


def project_tiktok_profile(
    connection: OrgTiktokConnection | None,
) -> OrgTiktokProfileResponse | None:
    if connection is None:
        return None
    handle = None
    if connection.provider_username:
        handle = (
            canonical_instagram_handle(connection.provider_username) or connection.provider_username
        )
    return OrgTiktokProfileResponse(
        display_name=connection.display_name,
        handle=handle,
        avatar_url=connection.avatar_url,
        bio_description=connection.bio_description,
        profile_url=connection.profile_deep_link,
        is_verified=connection.is_verified,
        follower_count=connection.follower_count,
        following_count=connection.following_count,
        likes_count=connection.likes_count,
        video_count=connection.video_count,
        synced_at=connection.profile_synced_at,
    )
