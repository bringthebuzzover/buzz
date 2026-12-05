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

On an existing row, an omitted count keeps the stored value instead of
zeroing it, matching the Instagram basics rule.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app import errors
from app.exceptions import BuzzAPIException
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
from app.security.session import lock_user
from app.security.token_crypto import TokenDecryptionError, decrypt_token
from app.services.erased_org_participation import post_metrics_are_frozen
from app.services.tiktok import (
    VIDEO_SYNC_SCOPE,
    TikTokClient,
    TiktokRotatedRefreshError,
    TiktokVideo,
    tiktok_configured,
)
from app.services.tiktok_connection import _apply_rotated_refresh, _apply_token_bundle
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


def _caption(video: TiktokVideo) -> str:
    """The creator's caption, which is what carries mentions and hashtags.

    ``video_description`` is the caption the creator wrote; ``title`` is a
    separate short title. Autolink scans the caption, so preferring the
    description is what lets a TikTok post match a brand handle or campaign
    hashtag.
    """

    description = (video.video_description or "").strip()
    if description:
        return description
    return (video.title or "").strip()


async def _usable_access_token(
    db: AsyncSession,
    row: OrgTiktokConnection,
    tt: TikTokClient,
) -> tuple[str | None, str]:
    """Return ``(token, reason)``; ``reason`` is empty when a token is usable.

    Takes the row lock before refreshing: TikTok invalidates a refresh token on
    use, so two concurrent refreshes would leave one writer holding a dead
    token. ``reconnect_required`` is committed before returning so the org is not
    told it is connected with credentials that can never work again. Every
    return ends the transaction, releasing locks before the caller lists videos.
    """

    try:
        access = decrypt_token(row.access_token) if row.access_token else None
    except TokenDecryptionError:
        access = None
    if access and access_token_still_valid(row):
        await db.commit()
        return access, ""

    locked = await db.scalar(
        select(OrgTiktokConnection)
        .where(OrgTiktokConnection.org_id == row.org_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if locked is None:
        await db.commit()
        return None, "reconnect_required"
    row = locked

    # Re-read under the lock. populate_existing: a committed rotation from
    # another writer must replace this session's cached token.
    try:
        access = decrypt_token(row.access_token) if row.access_token else None
    except TokenDecryptionError:
        access = None
    if access and access_token_still_valid(row):
        await db.commit()
        return access, ""

    try:
        refresh = decrypt_token(row.refresh_token) if row.refresh_token else None
    except TokenDecryptionError:
        refresh = None
    if not refresh or not refresh_token_still_valid(row):
        await _mark_reconnect(db, row)
        return None, "reconnect_required"

    try:
        bundle = await tt.refresh_access_token(refresh)
    except BuzzAPIException as exc:
        # TikTok rotated the token even though the rest of the body was
        # unusable; the one we sent is dead, so keep the new one.
        if isinstance(exc, TiktokRotatedRefreshError):
            _apply_rotated_refresh(row, exc)
        # Only a provider rejection proves the grant is dead. An unparseable
        # body (OAUTH_TOKEN_RESPONSE_INVALID), a transport error, or a server
        # error must leave the stored tokens usable for a retry.
        if exc.code == errors.OAUTH_STATE_INVALID:
            await _mark_reconnect(db, row)
            return None, "reconnect_required"
        logger.warning("tiktok metric sync refresh failed org_id=%s", row.org_id)
        await db.commit()
        return None, "refresh_failed"
    except Exception:  # noqa: BLE001 — one org must not fail the batch
        logger.warning("tiktok metric sync refresh failed org_id=%s", row.org_id)
        await db.commit()
        return None, "refresh_failed"

    if bundle.open_id != row.open_id:
        await _mark_reconnect(db, row)
        return None, "reconnect_required"

    # Persist the rotation before anything else can fail: TikTok invalidated the
    # refresh token we just used. A body that omits refresh_token leaves the
    # stored one live. Returned scope replaces the stored grant, so a refresh
    # that drops ``video.list`` is visible before this run lists videos, and
    # one that drops a required scope is flagged in the same commit.
    _apply_token_bundle(row, bundle)
    await db.commit()
    if row.reconnect_required:
        return None, "reconnect_required"
    if VIDEO_SYNC_SCOPE not in _granted_scopes(row):
        return None, "scope"
    return bundle.access_token, ""


async def _mark_reconnect(db: AsyncSession, row: OrgTiktokConnection) -> None:
    """Persist the reconnect flag; the request session rolls back on errors."""

    row.reconnect_required = True
    await db.commit()


def _granted_scopes(row: OrgTiktokConnection) -> set[str]:
    return {part for part in (row.granted_scopes or "").split(",") if part}


async def _locked_sync_connection(
    db: AsyncSession,
    org_id: uuid.UUID,
    *,
    open_id: str,
) -> tuple[OrgTiktokConnection | None, str]:
    """Re-read the connection under its row lock.

    The org list is loaded before any lock, and a refresh commits in between,
    so the in-memory row can outlive a disconnect or account swap. Returns
    ``(row, "")`` only when this run may still write posts for ``open_id``.
    Missing rows, a changed ``open_id``, and ``reconnect_required`` (or any
    other dead grant) skip as ``"token"``. A grant without ``video.list``
    skips as ``"scope"``.
    """

    row = await db.scalar(
        select(OrgTiktokConnection)
        .where(OrgTiktokConnection.org_id == org_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if row is None or row.open_id != open_id:
        return None, "token"
    if VIDEO_SYNC_SCOPE not in _granted_scopes(row):
        return None, "scope"
    # ``connection_needs_reconnect`` is the flag plus a grant that can no
    # longer be refreshed. Checked after scope so an identity-only grant still
    # reports as a scope skip.
    if connection_needs_reconnect(row):
        return None, "token"
    return row, ""


def _count_skip(stats: dict[str, Any], reason: str) -> None:
    if reason == "scope":
        stats["tiktok_skipped_scope"] += 1
    else:
        stats["tiktok_skipped_token"] += 1


async def sync_tiktok_metrics(db: AsyncSession, tt: TikTokClient) -> dict[str, Any]:
    """Discover and refresh TikTok posts for every connected, active org."""

    run_started = datetime.now(timezone.utc)
    window_start = run_started - _WINDOW
    stats: dict[str, Any] = dict.fromkeys(
        (
            "tiktok_orgs",
            "tiktok_posts_discovered",
            "tiktok_posts_refreshed",
            "tiktok_failures",
            "tiktok_truncated",
            "tiktok_skipped_token",
            "tiktok_skipped_scope",
            "tiktok_skipped_unconfigured",
        ),
        0,
    )

    # Without credentials every refresh would be sent with an empty client key,
    # be classified as temporary, and leave rows reporting "connected" for up to
    # a year while nothing syncs. Skip the run and say so in the stats instead.
    if not tiktok_configured():
        stats["tiktok_skipped_unconfigured"] = 1
        logger.warning("tiktok sync skipped: credentials are not configured")
        return stats

    rows = list(
        await db.execute(
            select(OrgTiktokConnection, Organization)
            .join(Organization, Organization.id == OrgTiktokConnection.org_id)
            .join(User, User.id == Organization.user_id)
            .where(User.status != OrgUserStatus.ERASED.value)
            .order_by(Organization.user_id)
        )
    )

    for connection, org in rows:
        stats["tiktok_orgs"] += 1
        # Capture before the locked re-read. ``populate_existing`` overwrites
        # this identity-map row, so comparing after the select would always match.
        expected_open_id = connection.open_id

        # Re-check erasure under the user lock: the org can be erased after the
        # query above, and inserting then would create a fresh post for an
        # erased org whose frozen snapshot is already final.
        user = await lock_user(db, org.user_id)
        if user is None or user.status == OrgUserStatus.ERASED.value:
            await db.commit()
            continue

        connection, skip = await _locked_sync_connection(db, org.id, open_id=expected_open_id)
        if connection is None:
            _count_skip(stats, skip)
            await db.commit()
            continue

        token, reason = await _usable_access_token(db, connection, tt)
        if token is None:
            # A dead grant is already committed inside ``_usable_access_token``.
            # Writing the flag again can recreate a row a disconnect just removed.
            _count_skip(stats, reason)
            continue

        # Fetch every page BEFORE taking the user lock again. A lock held across
        # up to ``_MAX_PAGES`` outbound calls would block this org's Instagram
        # login, erasure, and disconnect for the rest of the run.
        fetched: list[tuple[TiktokVideo, datetime]] = []
        seen: set[str] = set()
        cursor: int | None = None
        for _page in range(_MAX_PAGES):
            try:
                request_started_at = datetime.now(timezone.utc)
                videos, cursor = await tt.list_videos(token, cursor=cursor)
            except Exception as exc:  # noqa: BLE001 — one org must not fail the batch
                logger.warning("tiktok video list failed org_id=%s", org.id)
                if isinstance(exc, BuzzAPIException) and exc.code == errors.OAUTH_STATE_INVALID:
                    user = await lock_user(db, org.user_id)
                    if user is not None and user.status != OrgUserStatus.ERASED.value:
                        current, _skip = await _locked_sync_connection(
                            db, org.id, open_id=expected_open_id
                        )
                        if current is not None:
                            try:
                                current_token = decrypt_token(current.access_token)
                            except TokenDecryptionError:
                                current_token = None
                            if current_token == token:
                                current.reconnect_required = True
                    await db.commit()
                else:
                    stats["tiktok_failures"] += 1
                break

            for video in videos:
                if video.id and video.id not in seen:
                    seen.add(video.id)
                    fetched.append((video, request_started_at))

            # Newest-first: a page entirely older than the window has nothing
            # newer behind it. ``_MAX_PAGES`` remains the hard cap.
            if videos and all(
                video.create_time is not None and video.create_time < window_start
                for video in videos
            ):
                break
            if cursor is None:
                break
        else:
            if cursor is not None:
                stats["tiktok_truncated"] += 1

        # A refresh or another run may have committed while we fetched. Take the
        # locks again so a disconnect, account swap, erasure, or scope change in
        # that window cannot write posts for a connection this run no longer owns.
        user = await lock_user(db, org.user_id)
        if user is None or user.status == OrgUserStatus.ERASED.value:
            await db.commit()
            continue
        connection, skip = await _locked_sync_connection(db, org.id, open_id=expected_open_id)
        if connection is None:
            _count_skip(stats, skip)
            await db.commit()
            continue
        locked_open_id = connection.open_id

        # Order snapshots by when the read was issued, before any response delay.
        for video, request_started_at in fetched:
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
                .execution_options(populate_existing=True)
                .with_for_update()
            )
            if existing is not None:
                if (
                    existing.metrics_updated_at is not None
                    and existing.metrics_updated_at >= request_started_at
                ):
                    continue
                if post_metrics_are_frozen(existing):
                    continue
                # A post recorded for another account keeps the figures it
                # had. Null provenance is still refreshed: those rows predate
                # ``source_account`` and were never tied to a specific login.
                if existing.source_account not in (None, locked_open_id):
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
                existing.caption = _caption(video)
                existing.metrics_updated_at = request_started_at
                stats["tiktok_posts_refreshed"] += 1
                continue

            post = SocialPost(
                org_id=org.id,
                platform=Platform.TIKTOK.value,
                external_id=video.id,
                source_account=locked_open_id,
                url=video.share_url or f"https://www.tiktok.com/video/{video.id}",
                media_url=None,
                thumbnail_url=video.cover_image_url,
                caption=_caption(video),
                media_type=SocialMediaType.VIDEO.value,
                # A TikTok video is a feed video; the campaign autolink and
                # brand roll-ups treat FEED as suggestable.
                media_product_type=SocialMediaProductType.FEED.value,
                posted_at=posted,
                # likes and comments are non-null, so an absent count is
                # stored as 0. A later sync that omits the field keeps
                # that stored count.
                likes=video.like_count if video.like_count is not None else 0,
                comments=video.comment_count if video.comment_count is not None else 0,
                shares=video.share_count,
                # No unique-reach metric exists on TikTok; stay NULL.
                views=video.view_count,
                metrics_updated_at=request_started_at,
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

        # Commit per org so this org's locks are released before the next one
        # starts. The job is idempotent, so a crash mid-run only re-does work.
        await db.commit()

    await db.flush()
    return stats
