"""Disconnecting or swapping a social account must not rewrite history.

When an org disconnects TikTok (or swaps Instagram accounts), the posts already
linked to campaigns keep the figures they had. They are simply flagged as final,
because nothing can refresh them any more.
"""

from __future__ import annotations

from datetime import timedelta

import pytest

from app.models.enums import ApplicationDecision, Platform
from app.models.org_tiktok_connection import OrgTiktokConnection
from app.models.social_post import SocialPost
from app.security.token_crypto import encrypt_token
from app.services.posts import accept_suggestion, link_post, list_org_posts, list_suggestions
from app.timeutils import utcnow
from tests.conftest import (
    make_application,
    make_brand,
    make_drop,
    make_org,
    make_post_link,
    make_social_post,
    make_suggestion,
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
async def test_disconnect_labels_a_recorded_account_final(db_session) -> None:
    """A recorded account is final once disconnected; unknown provenance is not."""

    user, org, recorded = await _org_with_post(db_session, source_account="open-gone")
    unknown = await make_social_post(db_session, org, likes=3, comments=1)
    unknown.platform = Platform.TIKTOK.value
    unknown.external_id = "tt-unknown"
    unknown.source_account = None
    await db_session.flush()

    out = await list_org_posts(db_session, user)
    by_id = {post.id: post for post in out}
    assert by_id[recorded.id].metrics_stale is True
    assert by_id[unknown.id].metrics_stale is False


@pytest.mark.asyncio
async def test_suggestion_from_swapped_account_is_stale(db_session) -> None:
    user, org, post = await _org_with_post(db_session, source_account="open-old")
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="open-new",
            access_token=encrypt_token("access"),
            access_token_expires_at=utcnow() + timedelta(hours=1),
        )
    )
    brand = await make_brand(db_session)
    drop = await make_drop(db_session, brand)
    application = await make_application(
        db_session, drop, org, decision=ApplicationDecision.ACCEPTED
    )
    await make_suggestion(db_session, post, application)
    await db_session.flush()

    out = await list_suggestions(db_session, user, application.id)
    assert len(out) == 1
    assert out[0].metrics_stale is True
    # The row is labelled by platform, so the response must carry it.
    assert out[0].platform == Platform.TIKTOK.value


@pytest.mark.asyncio
async def test_link_and_confirm_carry_the_stale_flag(db_session) -> None:
    user, org, post = await _org_with_post(db_session, source_account="open-gone")
    brand = await make_brand(db_session)
    drop = await make_drop(db_session, brand)
    application = await make_application(
        db_session, drop, org, decision=ApplicationDecision.ACCEPTED
    )
    linked = await link_post(db_session, user, application.id, post.id)
    assert linked.metrics_stale is True

    other_user, other_org, other_post = await _org_with_post(db_session, source_account="open-gone")
    other_drop = await make_drop(db_session, brand, title="Other drop")
    other_app = await make_application(
        db_session, other_drop, other_org, decision=ApplicationDecision.ACCEPTED
    )
    await make_suggestion(db_session, other_post, other_app)
    confirmed = await accept_suggestion(db_session, other_user, other_app.id, other_post.id)
    assert confirmed.metrics_stale is True


@pytest.mark.asyncio
async def test_preexisting_instagram_row_stays_null_and_not_stale(db_session) -> None:
    """Rows from before provenance existed keep a null account and are not final."""

    user = await persist(db_session, make_user())
    org = await make_org(db_session, user, org_name="Legacy IG Org")
    post = await make_social_post(db_session, org, likes=11, comments=2)
    assert post.platform == Platform.INSTAGRAM.value
    assert post.source_account is None

    out = await list_org_posts(db_session, user)
    mine = next(item for item in out if item.id == post.id)
    assert mine.metrics_stale is False
    stored = await db_session.get(SocialPost, post.id)
    assert stored is not None
    assert stored.source_account is None


@pytest.mark.asyncio
async def test_brand_drop_post_from_swapped_account_is_stale(db_session) -> None:
    """Brand payloads say a swapped account's figures are final."""

    from app.services.brands import build_brand_drop_detail

    _user, org, post = await _org_with_post(db_session, source_account="open-old")
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="open-new",
            access_token=encrypt_token("access"),
            access_token_expires_at=utcnow() + timedelta(hours=1),
        )
    )
    brand = await make_brand(db_session)
    drop = await make_drop(db_session, brand)
    application = await make_application(
        db_session, drop, org, decision=ApplicationDecision.ACCEPTED
    )
    await make_post_link(db_session, post, application)
    await db_session.flush()

    detail = await build_brand_drop_detail(db_session, brand, drop)
    applicant = next(item for item in detail.applications if item.org_id == org.id)
    assert len(applicant.posts) == 1
    brand_post = applicant.posts[0]
    assert brand_post.metrics_stale is True
    assert brand_post.likes == 500
    assert brand_post.model_dump(by_alias=True)["metricsStale"] is True
