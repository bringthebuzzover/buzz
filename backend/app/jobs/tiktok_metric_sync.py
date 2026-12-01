"""TikTok post sync for connected orgs.

Mirrors the Instagram media pass in ``metric_sync``: discover the account's
videos in the refresh window, insert new ones as ``social_posts`` rows with
``platform='tiktok'``, and refresh engagement on existing rows. Runs in the same
cron invocation as the Instagram pass.

Deliberate differences from Instagram, both forced by TikTok's Display API:

- **No reach.** TikTok exposes ``view_count`` (plays) but no unique-accounts
  metric, so ``reach`` stays ``NULL`` on TikTok rows and must never be summed
  into a cross-platform reach claim.
- **``video.list`` is a separate scope.** A connection granted without it still
  serves identity; post sync skips that org and reports it rather than failing.

Counts are only written when TikTok returns them: an omitted field keeps the
stored value instead of zeroing it, matching the Instagram basics rule.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.enums import (
    OrgUserStatus,
    Platform,
    SocialMediaProductType,
    SocialMediaType,
)
from app.models.org_tiktok_connection import OrgTiktokConnection
from app.models.organization import Organization
from app.models.social_post import SocialPost
from app.models.user import User
from app.security.token_crypto import TokenDecryptionError, decrypt_token, encrypt_token
from app.services.erased_org_participation import post_metrics_are_frozen
from app.services.tiktok import (
    VIDEO_SYNC_SCOPE,
    TikTokClient,
    expiry_from_now,
)
from app.services.tiktok_link import (
    access_token_still_valid,
    connection_needs_reconnect,
    refresh_token_still_valid,
)

logger = logging.getLogger(__name__)

# Same refresh horizon as the Instagram pass, so a campaign's posts on both
# platforms age out of the sync on the same schedule.
_WINDOW = timedelta(days=30)
# 5 pages x 20 = 100 videos per org per run. Enough to cover a campaign window
# without spending the whole job budget on a prolific account.
_MAX_PAGES = 5


async def _usable_access_token(
    db: AsyncSession,
    row: OrgTiktokConnection,
    tt: TikTokClient,
) -> tuple[str | None, str]:
    """Return ``(token, reason)``; ``reason`` is empty when a token is usable."""

    try:
        access = decrypt_token(row.access_token) if row.access_token else None
    except TokenDecryptionError:
        access = None
    if access and access_token_still_valid(row):
        return access, ""

    try:
        refresh = decrypt_token(row.refresh_token) if row.refresh_token else None
    except TokenDecryptionError:
        refresh = None
    if not refresh or not refresh_token_still_valid(row):
        return None, "reconnect_required"

    try:
        bundle = await tt.refresh_access_token(refresh)
    except Exception:  # noqa: BLE001 — one org must not fail the batch
        logger.warning("tiktok metric sync refresh failed org_id=%s", row.org_id)
        return None, "refresh_failed"
    if bundle.open_id != row.open_id:
        return None, "reconnect_required"

    # Persist the rotation before anything else can fail: TikTok invalidated the
    # refresh token we just used.
    row.access_token = encrypt_token(bundle.access_token)
    row.access_token_expires_at = expiry_from_now(bundle.expires_in)
    if bundle.refresh_token:
        row.refresh_token = encrypt_token(bundle.refresh_token)
    if bundle.refresh_expires_in:
        row.refresh_token_expires_at = expiry_from_now(bundle.refresh_expires_in)
    row.reconnect_required = False
    await db.commit()
    return bundle.access_token, ""


async def sync_tiktok_metrics(db: AsyncSession, tt: TikTokClient) -> dict[str, Any]:
    """Discover and refresh TikTok posts for every connected, active org."""

    now = datetime.now(timezone.utc)
    window_start = now - _WINDOW
    stats: dict[str, Any] = dict.fromkeys(
        (
            "tiktok_orgs",
            "tiktok_posts_discovered",
            "tiktok_posts_refreshed",
            "tiktok_failures",
            "tiktok_skipped_token",
            "tiktok_skipped_scope",
        ),
        0,
    )

    rows = list(
        await db.execute(
            select(OrgTiktokConnection, Organization)
            .join(Organization, Organization.id == OrgTiktokConnection.org_id)
            .join(User, User.id == Organization.user_id)
            .where(User.status != OrgUserStatus.ERASED.value)
        )
    )

    for connection, org in rows:
        stats["tiktok_orgs"] += 1

        scopes = {s for s in (connection.granted_scopes or "").split(",") if s}
        if VIDEO_SYNC_SCOPE not in scopes:
            # Identity-only grant: nothing to sync until the org reconnects.
            stats["tiktok_skipped_scope"] += 1
            continue
        if connection_needs_reconnect(connection):
            stats["tiktok_skipped_token"] += 1
            continue

        token, reason = await _usable_access_token(db, connection, tt)
        if token is None:
            stats["tiktok_skipped_token"] += 1
            if reason == "reconnect_required":
                connection.reconnect_required = True
                await db.commit()
            continue

        cursor: int | None = None
        seen: set[str] = set()
        for _page in range(_MAX_PAGES):
            try:
                videos, cursor = await tt.list_videos(token, cursor=cursor)
            except Exception:  # noqa: BLE001 — one org must not fail the batch
                logger.warning("tiktok video list failed org_id=%s", org.id)
                stats["tiktok_failures"] += 1
                break

            for video in videos:
                if not video.id or video.id in seen:
                    continue
                seen.add(video.id)
                posted = video.create_time
                if posted is None or posted < window_start:
                    continue

                existing = await db.scalar(
                    select(SocialPost)
                    .where(
                        SocialPost.org_id == org.id,
                        SocialPost.platform == Platform.TIKTOK.value,
                        SocialPost.external_id == video.id,
                    )
                    .with_for_update()
                )
                if existing is not None:
                    if post_metrics_are_frozen(existing):
                        continue
                    # Omitted counts keep their stored value; never zero them.
                    if video.like_count is not None:
                        existing.likes = video.like_count
                    if video.comment_count is not None:
                        existing.comments = video.comment_count
                    if video.share_count is not None:
                        existing.shares = video.share_count
                    if video.view_count is not None:
                        existing.views = video.view_count
                    if video.cover_image_url:
                        existing.thumbnail_url = video.cover_image_url
                    if video.share_url:
                        existing.url = video.share_url
                    existing.metrics_updated_at = now
                    stats["tiktok_posts_refreshed"] += 1
                    continue

                post = SocialPost(
                    org_id=org.id,
                    platform=Platform.TIKTOK.value,
                    external_id=video.id,
                    url=video.share_url or f"https://www.tiktok.com/video/{video.id}",
                    media_url=None,
                    thumbnail_url=video.cover_image_url,
                    caption=video.title or "",
                    media_type=SocialMediaType.VIDEO.value,
                    # A TikTok video is a feed video; the campaign autolink and
                    # brand roll-ups treat FEED as suggestable.
                    media_product_type=SocialMediaProductType.FEED.value,
                    posted_at=posted,
                    likes=video.like_count or 0,
                    comments=video.comment_count or 0,
                    shares=video.share_count,
                    # No unique-reach metric exists on TikTok; stay NULL.
                    views=video.view_count,
                    metrics_updated_at=now,
                )
                try:
                    async with db.begin_nested():
                        db.add(post)
                        await db.flush()
                except IntegrityError:
                    # Concurrent run inserted it first; next run refreshes it.
                    continue
                except SQLAlchemyError:
                    logger.warning(
                        "tiktok post insert failed org_id=%s video_id=%s",
                        org.id,
                        video.id,
                    )
                    stats["tiktok_failures"] += 1
                    continue
                stats["tiktok_posts_discovered"] += 1

            if cursor is None:
                break

    await db.flush()
    return stats
