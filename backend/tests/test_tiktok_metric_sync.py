"""TikTok post sync: discovery, refresh, and roll-up behavior."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.jobs.tiktok_metric_sync import sync_tiktok_metrics
from app.models.enums import Platform
from app.models.org_tiktok_connection import OrgTiktokConnection
from app.models.social_post import SocialPost
from app.security.token_crypto import encrypt_token
from app.services.tiktok import TiktokVideo
from app.timeutils import utcnow
from tests.conftest import FakeTikTokClient, make_org, make_user, persist


def _video(
    video_id: str = "v1",
    *,
    days_ago: int = 1,
    likes: int | None = 10,
    comments: int | None = 2,
    shares: int | None = 3,
    views: int | None = 100,
) -> TiktokVideo:
    return TiktokVideo(
        id=video_id,
        title=f"Video {video_id}",
        create_time=datetime.now(timezone.utc) - timedelta(days=days_ago),
        share_url=f"https://www.tiktok.com/@club/video/{video_id}",
        cover_image_url=f"https://cdn.test/{video_id}.jpg",
        duration=15,
        like_count=likes,
        comment_count=comments,
        share_count=shares,
        view_count=views,
    )


async def _connected_org(db_session, *, scopes: str = "user.info.basic,video.list"):
    user = await persist(db_session, make_user())
    org = await make_org(db_session, user, org_name="TikTok Sync Org")
    await db_session.flush()
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id=f"open-{org.id}",
            provider_username="syncclub",
            granted_scopes=scopes,
            access_token=encrypt_token("access"),
            refresh_token=encrypt_token("refresh"),
            access_token_expires_at=utcnow() + timedelta(hours=1),
            refresh_token_expires_at=utcnow() + timedelta(days=30),
        )
    )
    await db_session.flush()
    return org


@pytest.mark.asyncio
async def test_discovers_videos_as_tiktok_posts(db_session, fake_tiktok: FakeTikTokClient) -> None:
    org = await _connected_org(db_session)
    fake_tiktok.videos = [_video("v1")]

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    assert stats["tiktok_posts_discovered"] == 1
    post = await db_session.scalar(
        select(SocialPost).where(
            SocialPost.org_id == org.id, SocialPost.platform == Platform.TIKTOK.value
        )
    )
    assert post is not None
    assert post.external_id == "v1"
    assert post.likes == 10
    assert post.comments == 2
    assert post.shares == 3
    assert post.views == 100
    # TikTok exposes no unique reach; the column must stay empty.
    assert post.reach is None
    assert post.metrics_updated_at is not None


@pytest.mark.asyncio
async def test_refreshes_existing_video_without_duplicating(
    db_session, fake_tiktok: FakeTikTokClient
) -> None:
    org = await _connected_org(db_session)
    fake_tiktok.videos = [_video("v1", likes=10)]
    await sync_tiktok_metrics(db_session, fake_tiktok)

    fake_tiktok.videos = [_video("v1", likes=99)]
    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    assert stats["tiktok_posts_refreshed"] == 1
    posts = list(
        await db_session.scalars(
            select(SocialPost).where(
                SocialPost.org_id == org.id, SocialPost.platform == Platform.TIKTOK.value
            )
        )
    )
    assert len(posts) == 1
    assert posts[0].likes == 99


@pytest.mark.asyncio
async def test_omitted_counts_keep_stored_values(db_session, fake_tiktok: FakeTikTokClient) -> None:
    """An omitted field must not zero a good number."""

    org = await _connected_org(db_session)
    fake_tiktok.videos = [_video("v1", likes=40, shares=7)]
    await sync_tiktok_metrics(db_session, fake_tiktok)

    fake_tiktok.videos = [_video("v1", likes=None, shares=None)]
    await sync_tiktok_metrics(db_session, fake_tiktok)

    post = await db_session.scalar(
        select(SocialPost).where(
            SocialPost.org_id == org.id, SocialPost.platform == Platform.TIKTOK.value
        )
    )
    assert post is not None
    assert post.likes == 40
    assert post.shares == 7


@pytest.mark.asyncio
async def test_skips_videos_outside_the_window(db_session, fake_tiktok: FakeTikTokClient) -> None:
    org = await _connected_org(db_session)
    fake_tiktok.videos = [_video("old", days_ago=60)]

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    assert stats["tiktok_posts_discovered"] == 0
    posts = list(
        await db_session.scalars(
            select(SocialPost).where(
                SocialPost.org_id == org.id, SocialPost.platform == Platform.TIKTOK.value
            )
        )
    )
    assert posts == []


@pytest.mark.asyncio
async def test_skips_org_without_video_scope(db_session, fake_tiktok: FakeTikTokClient) -> None:
    """An identity-only grant has no post access; report it, do not fail."""

    await _connected_org(db_session, scopes="user.info.basic,user.info.profile")
    fake_tiktok.videos = [_video("v1")]

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    assert stats["tiktok_skipped_scope"] == 1
    assert stats["tiktok_posts_discovered"] == 0
    assert fake_tiktok.list_videos_calls == 0


@pytest.mark.asyncio
async def test_provider_failure_does_not_raise(db_session, fake_tiktok: FakeTikTokClient) -> None:
    await _connected_org(db_session)
    fake_tiktok.list_videos_error = RuntimeError("boom")

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    assert stats["tiktok_failures"] == 1
