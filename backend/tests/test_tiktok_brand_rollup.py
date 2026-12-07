"""A synced TikTok post must behave like an Instagram post in campaigns.

The point of the TikTok sync is not just storage: a brand's Engagement total is
``likes + comments`` over linked posts with no platform filter, so a TikTok post
has to be discoverable, suggested by autolink, and countable once confirmed.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.jobs.tiktok_metric_sync import sync_tiktok_metrics
from app.models.enums import ApplicationDecision, Platform
from app.models.org_tiktok_connection import OrgTiktokConnection
from app.models.post_suggestion import PostCampaignSuggestion
from app.models.social_post import SocialPost
from app.security.token_crypto import encrypt_token
from app.services.brands import compute_brand_aggregate
from app.services.posts import get_campaign_aggregate
from app.services.tiktok import TiktokVideo
from app.timeutils import utcnow
from tests.conftest import (
    FakeTikTokClient,
    make_application,
    make_brand,
    make_drop,
    make_org,
    make_post_link,
    make_social_post,
    make_user,
    persist,
)

BRAND_HANDLE = "testbrand"


async def _org_with_tiktok(db_session):
    user = await persist(db_session, make_user())
    org = await make_org(db_session, user, org_name="TikTok Campaign Org")
    await db_session.flush()
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id=f"open-{org.id}",
            provider_username="campaignclub",
            granted_scopes="user.info.basic,user.info.profile,user.info.stats,video.list",
            access_token=encrypt_token("access"),
            refresh_token=encrypt_token("refresh"),
            access_token_expires_at=utcnow() + timedelta(hours=1),
            refresh_token_expires_at=utcnow() + timedelta(days=30),
        )
    )
    await db_session.flush()
    return org, user


@pytest.mark.asyncio
@pytest.mark.parametrize("clear_caption", [False, True], ids=["mentioned", "cleared"])
async def test_synced_video_is_suggested_for_the_campaign(
    db_session, fake_tiktok: FakeTikTokClient, clear_caption: bool
) -> None:
    org, _user = await _org_with_tiktok(db_session)
    brand = await make_brand(db_session)
    brand.instagram_handle = BRAND_HANDLE
    drop = await make_drop(db_session, brand)
    await make_application(db_session, drop, org, decision=ApplicationDecision.ACCEPTED)
    await db_session.flush()

    fake_tiktok.videos = [
        TiktokVideo(
            id="tt-post-1",
            title=f"Loving the @{BRAND_HANDLE} drop #buzz",
            create_time=datetime.now(timezone.utc) - timedelta(hours=6),
            share_url="https://www.tiktok.com/@campaignclub/video/tt-post-1",
            cover_image_url=None,
            duration=20,
            like_count=500,
            comment_count=40,
            share_count=12,
            view_count=9000,
        )
    ]

    from app.jobs.autolink_scan import scan_autolink

    await sync_tiktok_metrics(db_session, fake_tiktok)
    post = await db_session.scalar(
        select(SocialPost).where(
            SocialPost.org_id == org.id, SocialPost.platform == Platform.TIKTOK.value
        )
    )
    assert post is not None
    assert post.caption == f"Loving the @{BRAND_HANDLE} drop #buzz"

    if clear_caption:
        fake_tiktok.videos = [replace(fake_tiktok.videos[0], title="", video_description="")]
        await sync_tiktok_metrics(db_session, fake_tiktok)
        await db_session.refresh(post)
        assert post.caption == ""

    await scan_autolink(db_session, drop_id=drop.id)

    suggestion = await db_session.scalar(
        select(PostCampaignSuggestion).where(PostCampaignSuggestion.post_id == post.id)
    )
    assert (suggestion is None) is clear_caption


@pytest.mark.asyncio
async def test_engagement_counts_tiktok_once_linked(db_session) -> None:
    """Brand engagement is platform-blind, so TikTok likes/comments add in."""

    org, user = await _org_with_tiktok(db_session)
    brand = await make_brand(db_session)
    brand.instagram_handle = BRAND_HANDLE
    drop = await make_drop(db_session, brand)
    application = await make_application(
        db_session, drop, org, decision=ApplicationDecision.ACCEPTED
    )
    await db_session.flush()

    ig_reach = 12_000
    ig_post = await make_social_post(db_session, org, likes=100, comments=10, reach=ig_reach)
    tt_post = await make_social_post(db_session, org, likes=500, comments=40)
    tt_post.platform = Platform.TIKTOK.value
    tt_post.external_id = "tt-linked-1"
    tt_post.reach = None
    tt_post.views = 9000
    await db_session.flush()
    for post in (ig_post, tt_post):
        await make_post_link(db_session, post, application)

    aggregate = await compute_brand_aggregate(db_session, brand)
    assert aggregate["total_engagement"] == 650
    assert aggregate["total_reach"] == ig_reach

    campaign = await get_campaign_aggregate(db_session, user, application.id)
    assert campaign.estimated_reach == ig_reach
