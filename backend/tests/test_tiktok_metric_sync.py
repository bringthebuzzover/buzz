"""TikTok post sync: discovery, refresh, and roll-up behavior."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.jobs.tiktok_metric_sync import sync_tiktok_metrics
from app.models.enums import Platform
from app.models.org_tiktok_connection import OrgTiktokConnection
from app.models.social_post import SocialPost
from app.models.user import User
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


@pytest.mark.asyncio
async def test_caption_comes_from_video_description(
    db_session, fake_tiktok: FakeTikTokClient
) -> None:
    """The creator's caption lives in ``video_description``, not ``title``.

    Autolink scans the caption for brand handles and campaign hashtags, so
    storing only the title would make TikTok posts unsuggestable.
    """

    org = await _connected_org(db_session)
    fake_tiktok.videos = [
        TiktokVideo(
            id="v-cap",
            title="Short title",
            video_description="obsessed with the @nike drop",
            create_time=datetime.now(timezone.utc) - timedelta(hours=2),
            share_url="https://www.tiktok.com/@club/video/v-cap",
            cover_image_url=None,
            duration=12,
            like_count=1,
        )
    ]

    await sync_tiktok_metrics(db_session, fake_tiktok)

    post = await db_session.scalar(
        select(SocialPost).where(
            SocialPost.org_id == org.id, SocialPost.platform == Platform.TIKTOK.value
        )
    )
    assert post is not None
    assert post.caption == "obsessed with the @nike drop"


@pytest.mark.asyncio
async def test_caption_added_later_is_picked_up(db_session, fake_tiktok: FakeTikTokClient) -> None:
    """A mention added after posting must become visible on the next run."""

    org = await _connected_org(db_session)
    fake_tiktok.videos = [_video("v1")]
    await sync_tiktok_metrics(db_session, fake_tiktok)

    fake_tiktok.videos = [
        TiktokVideo(
            id="v1",
            title="",
            video_description="now with @nike",
            create_time=datetime.now(timezone.utc) - timedelta(days=1),
            share_url="https://www.tiktok.com/@club/video/v1",
            cover_image_url=None,
            duration=15,
            like_count=10,
        )
    ]
    await sync_tiktok_metrics(db_session, fake_tiktok)

    post = await db_session.scalar(
        select(SocialPost).where(
            SocialPost.org_id == org.id, SocialPost.platform == Platform.TIKTOK.value
        )
    )
    assert post is not None
    assert post.caption == "now with @nike"


@pytest.mark.asyncio
async def test_dead_refresh_token_marks_reconnect(
    db_session, fake_tiktok: FakeTikTokClient
) -> None:
    """A provider rejection must persist the flag, not retry the same token."""

    from app import errors
    from app.exceptions import BuzzAPIException

    org = await _connected_org(db_session)
    connection = await db_session.get(OrgTiktokConnection, org.id)
    connection.access_token_expires_at = utcnow() - timedelta(minutes=5)
    await db_session.flush()
    fake_tiktok.refresh_error = BuzzAPIException(
        errors.OAUTH_STATE_INVALID, "expired", status_code=401
    )

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    assert stats["tiktok_skipped_token"] == 1
    await db_session.refresh(connection)
    assert connection.reconnect_required is True


@pytest.mark.asyncio
async def test_transient_refresh_error_leaves_connection_usable(
    db_session, fake_tiktok: FakeTikTokClient
) -> None:
    from app import errors
    from app.exceptions import BuzzAPIException

    org = await _connected_org(db_session)
    connection = await db_session.get(OrgTiktokConnection, org.id)
    connection.access_token_expires_at = utcnow() - timedelta(minutes=5)
    await db_session.flush()
    fake_tiktok.refresh_error = BuzzAPIException(errors.HTTP_ERROR, "unavailable", status_code=502)

    await sync_tiktok_metrics(db_session, fake_tiktok)

    await db_session.refresh(connection)
    assert connection.reconnect_required is False


@pytest.mark.asyncio
async def test_erased_org_gets_no_new_posts(db_session, fake_tiktok: FakeTikTokClient) -> None:
    from app.models.enums import OrgUserStatus

    org = await _connected_org(db_session)
    user = await db_session.get(User, org.user_id)
    user.status = OrgUserStatus.ERASED.value
    await db_session.flush()
    fake_tiktok.videos = [_video("v1")]

    await sync_tiktok_metrics(db_session, fake_tiktok)

    posts = list(
        await db_session.scalars(
            select(SocialPost).where(
                SocialPost.org_id == org.id, SocialPost.platform == Platform.TIKTOK.value
            )
        )
    )
    assert posts == []


@pytest.mark.asyncio
async def test_frozen_post_is_not_modified(db_session, fake_tiktok: FakeTikTokClient) -> None:
    org = await _connected_org(db_session)
    fake_tiktok.videos = [_video("v1", likes=10)]
    await sync_tiktok_metrics(db_session, fake_tiktok)

    post = await db_session.scalar(
        select(SocialPost).where(
            SocialPost.org_id == org.id, SocialPost.platform == Platform.TIKTOK.value
        )
    )
    post.metrics_frozen_at = utcnow()
    await db_session.flush()

    fake_tiktok.videos = [_video("v1", likes=999)]
    await sync_tiktok_metrics(db_session, fake_tiktok)

    await db_session.refresh(post)
    assert post.likes == 10
