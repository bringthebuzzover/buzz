"""Disconnecting or swapping a social account must not rewrite history.

When an org disconnects TikTok (or swaps Instagram accounts), the posts already
linked to campaigns keep the figures they had. They are simply flagged as final,
because nothing can refresh them any more.
"""

from __future__ import annotations

from datetime import timedelta

import pytest

from app.models.enums import Platform
from app.models.org_tiktok_connection import OrgTiktokConnection
from app.models.social_post import SocialPost
from app.security.token_crypto import encrypt_token
from app.services.posts import list_org_posts
from app.timeutils import utcnow
from tests.conftest import (
    make_org,
    make_social_post,
    make_user,
    persist,
)


async def _org_with_post(db_session, *, source_account: str | None):
    user = await persist(db_session, make_user())
    org = await make_org(db_session, user, org_name="Swap Test Org")
    await db_session.flush()
    post = await make_social_post(db_session, org, likes=500, comments=40)
    post.platform = Platform.TIKTOK.value
    post.external_id = "tt-swap-1"
    post.source_account = source_account
    await db_session.flush()
    return user, org, post


@pytest.mark.asyncio
async def test_linked_post_metrics_survive_disconnect(db_session) -> None:
    """Disconnect removes the connection, never the post or its numbers."""

    from app.services.tiktok_connection import tiktok_disconnect
    from tests.conftest import FakeTikTokClient

    user, org, post = await _org_with_post(db_session, source_account="open-old")
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="open-old",
            access_token=encrypt_token("access"),
            access_token_expires_at=utcnow() + timedelta(hours=1),
        )
    )
    await db_session.flush()

    await tiktok_disconnect(db_session, user, FakeTikTokClient())

    assert await db_session.get(OrgTiktokConnection, org.id) is None
    survivor = await db_session.get(SocialPost, post.id)
    assert survivor is not None
    assert survivor.likes == 500
    assert survivor.comments == 40


@pytest.mark.asyncio
async def test_post_from_old_account_is_flagged_stale(db_session) -> None:
    """A post from a replaced account reads as final, with its numbers intact."""

    user, org, post = await _org_with_post(db_session, source_account="open-old")
    # The org now has a different TikTok account connected.
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="open-new",
            access_token=encrypt_token("access"),
            access_token_expires_at=utcnow() + timedelta(hours=1),
        )
    )
    await db_session.flush()

    out = await list_org_posts(db_session, user)
    mine = next(p for p in out if p.id == post.id)
    assert mine.metrics_stale is True
    assert mine.likes == 500


@pytest.mark.asyncio
async def test_post_from_current_account_is_not_stale(db_session) -> None:
    user, org, post = await _org_with_post(db_session, source_account="open-live")
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="open-live",
            access_token=encrypt_token("access"),
            access_token_expires_at=utcnow() + timedelta(hours=1),
        )
    )
    await db_session.flush()

    out = await list_org_posts(db_session, user)
    mine = next(p for p in out if p.id == post.id)
    assert mine.metrics_stale is False


@pytest.mark.asyncio
async def test_unknown_provenance_is_not_called_stale(db_session) -> None:
    """Rows recorded before provenance existed must not be labelled stale."""

    user, org, post = await _org_with_post(db_session, source_account=None)
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="open-anything",
            access_token=encrypt_token("access"),
            access_token_expires_at=utcnow() + timedelta(hours=1),
        )
    )
    await db_session.flush()

    out = await list_org_posts(db_session, user)
    mine = next(p for p in out if p.id == post.id)
    assert mine.metrics_stale is False


@pytest.mark.asyncio
async def test_no_connection_is_not_labelled_stale(db_session) -> None:
    """Without a live account we cannot prove the post is orphaned, so no label.

    A post linked before the org ever connected has simply not synced yet; the
    "final figures" badge would be a false claim.
    """

    user, org, post = await _org_with_post(db_session, source_account="open-gone")

    out = await list_org_posts(db_session, user)
    mine = next(p for p in out if p.id == post.id)
    assert mine.metrics_stale is False
