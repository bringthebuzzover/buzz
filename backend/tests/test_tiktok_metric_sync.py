"""TikTok post sync: discovery, refresh, and roll-up behavior."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app import errors
from app.exceptions import BuzzAPIException
from app.jobs.tiktok_metric_sync import _MAX_PAGES, sync_tiktok_metrics
from app.models.enums import Platform
from app.models.org_tiktok_connection import OrgTiktokConnection
from app.models.social_post import SocialPost
from app.models.user import User
from app.security.token_crypto import encrypt_token
from app.services.tiktok import TiktokRotatedRefreshError, TiktokVideo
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


_FULL_SCOPES = "user.info.basic,user.info.profile,user.info.stats,video.list"


async def _connected_org(db_session, *, scopes: str = _FULL_SCOPES):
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
@pytest.mark.parametrize(
    ("stamp_offset", "response_delay"),
    [(-1, 0), (0, 0), (1, 0), (1, 2)],
    ids=["requested-later", "equal", "requested-earlier", "delayed-response"],
)
async def test_request_start_orders_metric_snapshots(
    db_session, fake_tiktok: FakeTikTokClient, monkeypatch, stamp_offset, response_delay
) -> None:
    from app.jobs import tiktok_metric_sync as job

    org = await _connected_org(db_session)
    fake_tiktok.videos = [_video(likes=200)]
    await sync_tiktok_metrics(db_session, fake_tiktok)
    post = await db_session.scalar(select(SocialPost).where(SocialPost.org_id == org.id))
    real_list = fake_tiktok.list_videos
    run_started = utcnow()
    request_started_at = run_started + timedelta(seconds=2)
    stored_at = request_started_at + timedelta(seconds=stamp_offset)
    fetch_finished = False

    class RunClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return (
                request_started_at + timedelta(seconds=response_delay)
                if fetch_finished
                else request_started_at
            )

    monkeypatch.setattr(job, "datetime", RunClock)

    async def list_then_commit_newer_metrics(*args, **kwargs):
        nonlocal fetch_finished
        snapshot = await real_list(*args, **kwargs)
        # A competing run commits while this request is in flight.
        post.likes = 100
        post.metrics_updated_at = stored_at
        await db_session.commit()
        fetch_finished = True
        return snapshot

    monkeypatch.setattr(fake_tiktok, "list_videos", list_then_commit_newer_metrics)
    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    await db_session.refresh(post)
    assert post.likes == (200 if stamp_offset < 0 else 100)
    assert post.metrics_updated_at == max(request_started_at, stored_at)
    assert stats["tiktok_posts_refreshed"] == int(stamp_offset < 0)


@pytest.mark.asyncio
async def test_each_page_orders_its_own_metric_snapshots(
    db_session, fake_tiktok: FakeTikTokClient, monkeypatch
) -> None:
    from app.jobs import tiktok_metric_sync as job

    org = await _connected_org(db_session)
    fake_tiktok.videos = [_video("v1"), _video("v2")]
    await sync_tiktok_metrics(db_session, fake_tiktok)
    posts = {
        post.external_id: post
        for post in await db_session.scalars(select(SocialPost).where(SocialPost.org_id == org.id))
    }
    fake_tiktok.video_pages = [[_video("v1", likes=10)], [_video("v2", likes=30), _video("v3")]]
    real_list = fake_tiktok.list_videos
    run_started = utcnow()
    first_page_at = run_started + timedelta(seconds=1)
    competing_at = run_started + timedelta(seconds=2)
    second_page_at = run_started + timedelta(seconds=3)
    clock_time = first_page_at

    class PageClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock_time

    monkeypatch.setattr(job, "datetime", PageClock)

    async def list_with_competing_write(*args, **kwargs):
        nonlocal clock_time
        snapshot = await real_list(*args, **kwargs)
        if kwargs["cursor"] is None:
            clock_time = second_page_at
        else:
            # Another run commits between the two page reads, in this session.
            for post in posts.values():
                post.likes = 20
                post.metrics_updated_at = competing_at
            await db_session.commit()
            clock_time = second_page_at + timedelta(seconds=1)
        return snapshot

    monkeypatch.setattr(fake_tiktok, "list_videos", list_with_competing_write)
    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    for post in posts.values():
        await db_session.refresh(post)
    assert posts["v1"].likes == 20
    assert posts["v1"].metrics_updated_at == competing_at
    assert posts["v2"].likes == 30
    assert posts["v2"].metrics_updated_at == second_page_at
    new_post = await db_session.scalar(
        select(SocialPost).where(SocialPost.org_id == org.id, SocialPost.external_id == "v3")
    )
    assert new_post is not None
    assert new_post.metrics_updated_at == second_page_at
    assert stats["tiktok_posts_refreshed"] == 1
    assert stats["tiktok_posts_discovered"] == 1


@pytest.mark.asyncio
async def test_video_fetch_has_no_open_transaction(
    db_session, fake_tiktok: FakeTikTokClient, monkeypatch
) -> None:
    await _connected_org(db_session)
    fake_tiktok.video_pages = [[_video("v1")], [_video("v2")]]
    real_list = fake_tiktok.list_videos

    async def list_without_lock(*args, **kwargs):
        assert not db_session.in_transaction()
        return await real_list(*args, **kwargs)

    monkeypatch.setattr(fake_tiktok, "list_videos", list_without_lock)
    stats = await sync_tiktok_metrics(db_session, fake_tiktok)
    assert stats["tiktok_posts_discovered"] == 2


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("code", "status", "reconnect"),
    [(errors.OAUTH_STATE_INVALID, 401, True), (errors.HTTP_ERROR, 502, False)],
)
async def test_video_list_error_marks_only_authorization_failures_for_reconnect(
    db_session, fake_tiktok: FakeTikTokClient, code, status, reconnect
) -> None:
    org = await _connected_org(db_session)
    fake_tiktok.list_videos_error = BuzzAPIException(code, "test failure", status_code=status)

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    connection = await db_session.get(OrgTiktokConnection, org.id)
    await db_session.refresh(connection)
    assert connection.reconnect_required is reconnect
    assert stats["tiktok_failures"] == int(not reconnect)
    assert stats["tiktok_skipped_token"] == int(reconnect)


@pytest.mark.asyncio
async def test_video_auth_failure_does_not_flag_replaced_grant(
    db_session, fake_tiktok: FakeTikTokClient, monkeypatch
) -> None:
    from sqlalchemy import update

    org = await _connected_org(db_session)
    connection = await db_session.get(OrgTiktokConnection, org.id)

    async def replace_grant_then_reject(access_token, **kwargs):
        assert access_token == "access"
        await db_session.execute(
            update(OrgTiktokConnection)
            .where(OrgTiktokConnection.org_id == org.id)
            .values(access_token=encrypt_token("replacement-access"))
            .execution_options(synchronize_session=False)
        )
        await db_session.commit()
        raise BuzzAPIException(errors.OAUTH_STATE_INVALID, "expired", status_code=401)

    monkeypatch.setattr(fake_tiktok, "list_videos", replace_grant_then_reject)

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    await db_session.refresh(connection)
    assert connection.reconnect_required is False
    assert stats["tiktok_failures"] == 0
    assert stats["tiktok_skipped_token"] == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("scope", [("user.info.basic",), (), None])
async def test_partial_rotation_persists_valid_metadata(
    db_session, fake_tiktok: FakeTikTokClient, scope
) -> None:
    from app.security.token_crypto import decrypt_token

    org = await _connected_org(db_session)
    connection = await db_session.get(OrgTiktokConnection, org.id)
    connection.access_token_expires_at = utcnow() - timedelta(minutes=5)
    old_deadline = connection.refresh_token_expires_at
    fake_tiktok.refresh_error = TiktokRotatedRefreshError(
        "TikTok token response was incomplete.",
        rotated_refresh_token="rotated-refresh",
        rotated_scope=scope,
        rotated_refresh_expires_in=3600,
        status_code=401,
    )
    before_refresh = utcnow()

    await sync_tiktok_metrics(db_session, fake_tiktok)

    await db_session.refresh(connection)
    assert decrypt_token(connection.refresh_token) == "rotated-refresh"
    # A body that omits `scope` did not shrink the grant, so the stored
    # all-scopes value survives; a body that names a smaller grant replaces it.
    assert connection.granted_scopes == (_FULL_SCOPES if scope is None else ",".join(scope) or None)
    assert connection.reconnect_required is (scope is not None)
    assert before_refresh + timedelta(hours=1) <= connection.refresh_token_expires_at
    assert connection.refresh_token_expires_at <= utcnow() + timedelta(hours=1)
    assert connection.refresh_token_expires_at < old_deadline
    assert fake_tiktok.list_videos_calls == 0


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


@pytest.mark.asyncio
async def test_erasure_between_lock_and_insert_creates_no_post(
    db_session, fake_tiktok: FakeTikTokClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An erasure that commits after the user lock must not be undone by a new row."""

    from sqlalchemy import update

    from app.models.enums import OrgUserStatus, SocialMediaProductType, SocialMediaType

    org = await _connected_org(db_session)
    user = await db_session.get(User, org.user_id)
    assert user is not None
    connection = await db_session.get(OrgTiktokConnection, org.id)
    assert connection is not None
    connection.access_token_expires_at = utcnow() - timedelta(minutes=5)
    fake_tiktok.open_id = connection.open_id
    post_id = uuid.uuid4()
    frozen_likes = 7
    live = SocialPost(
        id=post_id,
        org_id=org.id,
        platform=Platform.TIKTOK.value,
        external_id="v-live",
        url="https://www.tiktok.com/@club/video/v-live",
        caption="still live",
        media_type=SocialMediaType.VIDEO.value,
        media_product_type=SocialMediaProductType.FEED.value,
        posted_at=datetime.now(timezone.utc) - timedelta(days=1),
        likes=frozen_likes,
        comments=1,
    )
    db_session.add(live)
    await db_session.flush()
    fake_tiktok.videos = [_video("v-live", likes=999)]

    real_commit = db_session.commit
    erased = False

    async def _commit_then_erase():
        nonlocal erased
        await real_commit()
        if erased:
            return
        erased = True
        # Another transaction committed the erasure. Leave this session's
        # identity map stale, which is what expire_on_commit=False does.
        frozen_at = utcnow()
        await db_session.execute(
            update(User)
            .where(User.id == user.id)
            .values(status=OrgUserStatus.ERASED.value)
            .execution_options(synchronize_session=False)
        )
        await db_session.execute(
            update(SocialPost)
            .where(SocialPost.id == live.id)
            .values(
                external_id=f"frozen-{live.id}",
                caption="",
                url="",
                metrics_frozen_at=frozen_at,
            )
            .execution_options(synchronize_session=False)
        )
        await real_commit()

    monkeypatch.setattr(db_session, "commit", _commit_then_erase)

    org_id = org.id
    stats = await sync_tiktok_metrics(db_session, fake_tiktok)
    db_session.expire_all()

    posts = list(
        await db_session.scalars(
            select(SocialPost).where(
                SocialPost.org_id == org_id, SocialPost.platform == Platform.TIKTOK.value
            )
        )
    )
    assert stats["tiktok_posts_discovered"] == 0
    assert len(posts) == 1
    assert posts[0].id == post_id
    assert posts[0].external_id == f"frozen-{post_id}"
    assert posts[0].caption == ""
    assert posts[0].url == ""
    assert posts[0].likes == frozen_likes
    assert posts[0].metrics_frozen_at is not None


@pytest.mark.asyncio
async def test_stale_cached_refresh_token_does_not_kill_a_rotated_grant(
    db_session, fake_tiktok: FakeTikTokClient
) -> None:
    """A locked re-read must see a refresh another writer already committed."""

    from sqlalchemy import update

    from app import errors
    from app.exceptions import BuzzAPIException
    from app.security.token_crypto import decrypt_token

    org = await _connected_org(db_session)
    connection = await db_session.get(OrgTiktokConnection, org.id)
    assert connection is not None
    connection.access_token = encrypt_token("stale-access")
    connection.refresh_token = encrypt_token("stale-refresh")
    connection.access_token_expires_at = utcnow() - timedelta(minutes=5)
    await db_session.flush()

    peer_refresh = encrypt_token("peer-refresh")
    await db_session.execute(
        update(OrgTiktokConnection)
        .where(OrgTiktokConnection.org_id == org.id)
        .values(
            access_token=encrypt_token("peer-access"),
            refresh_token=peer_refresh,
            access_token_expires_at=utcnow() + timedelta(hours=2),
        )
        .execution_options(synchronize_session=False)
    )
    fake_tiktok.refresh_error = BuzzAPIException(
        errors.OAUTH_STATE_INVALID, "rotated out", status_code=401
    )
    fake_tiktok.videos = [_video("v1")]

    await sync_tiktok_metrics(db_session, fake_tiktok)

    await db_session.refresh(connection)
    assert connection.reconnect_required is False
    assert decrypt_token(connection.refresh_token) == "peer-refresh"
    assert fake_tiktok.refresh_calls == 0


@pytest.mark.asyncio
async def test_video_scan_stops_when_a_page_is_outside_the_window(
    db_session, fake_tiktok: FakeTikTokClient
) -> None:
    await _connected_org(db_session)
    fake_tiktok.video_pages = [
        [_video("old-a", days_ago=40), _video("old-b", days_ago=45)],
        [_video("newer", days_ago=1)],
    ]

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    assert fake_tiktok.list_videos_calls == 1
    assert stats["tiktok_posts_discovered"] == 0
    assert stats["tiktok_truncated"] == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("extra_pages", [0, 1])
async def test_video_scan_reports_truncation_only_with_more_pages(
    db_session, fake_tiktok: FakeTikTokClient, extra_pages: int
) -> None:
    await _connected_org(db_session)
    fake_tiktok.video_pages = [
        [_video(f"video-{index}")] for index in range(_MAX_PAGES + extra_pages)
    ]

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    assert fake_tiktok.list_videos_calls == _MAX_PAGES
    assert stats["tiktok_posts_discovered"] == _MAX_PAGES
    assert stats["tiktok_truncated"] == extra_pages
    assert stats["tiktok_failures"] == 0


@pytest.mark.asyncio
async def test_unparseable_refresh_does_not_require_reconnect(
    db_session, fake_tiktok: FakeTikTokClient
) -> None:
    from app import errors
    from app.exceptions import BuzzAPIException

    org = await _connected_org(db_session)
    connection = await db_session.get(OrgTiktokConnection, org.id)
    assert connection is not None
    connection.access_token_expires_at = utcnow() - timedelta(minutes=5)
    connection.granted_scopes = "user.info.basic,video.list"
    await db_session.flush()
    fake_tiktok.refresh_error = BuzzAPIException(
        errors.OAUTH_TOKEN_RESPONSE_INVALID,
        "TikTok token response was incomplete.",
        status_code=401,
    )

    await sync_tiktok_metrics(db_session, fake_tiktok)

    await db_session.refresh(connection)
    assert connection.reconnect_required is False
    assert connection.granted_scopes == "user.info.basic,video.list"


@pytest.mark.asyncio
async def test_disconnect_before_write_leaves_posts_unchanged(
    db_session, fake_tiktok: FakeTikTokClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A connection deleted after the org query must not insert or refresh posts."""

    from sqlalchemy import delete

    from app.jobs import tiktok_metric_sync as job

    org = await _connected_org(db_session)
    org_id = org.id
    kept = SocialPost(
        org_id=org.id,
        platform=Platform.TIKTOK.value,
        external_id="v-keep",
        source_account=f"open-{org.id}",
        url="https://www.tiktok.com/@club/video/v-keep",
        caption="keep me",
        media_type="VIDEO",
        media_product_type="FEED",
        posted_at=datetime.now(timezone.utc) - timedelta(days=1),
        likes=15,
        comments=1,
    )
    db_session.add(kept)
    await db_session.flush()
    fake_tiktok.videos = [_video("v-keep", likes=999), _video("v-new")]

    real_lock = job.lock_user

    async def lock_and_disconnect(db, user_id):
        user = await real_lock(db, user_id)
        await db.execute(delete(OrgTiktokConnection).where(OrgTiktokConnection.org_id == org_id))
        await db.flush()
        return user

    monkeypatch.setattr(job, "lock_user", lock_and_disconnect)

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)
    db_session.expire_all()

    posts = list(await db_session.scalars(select(SocialPost).where(SocialPost.org_id == org_id)))
    assert stats["tiktok_posts_discovered"] == 0
    assert stats["tiktok_posts_refreshed"] == 0
    assert fake_tiktok.list_videos_calls == 0
    assert len(posts) == 1
    assert posts[0].external_id == "v-keep"
    assert posts[0].likes == 15


@pytest.mark.asyncio
async def test_does_not_overwrite_metrics_from_another_source_account(
    db_session, fake_tiktok: FakeTikTokClient
) -> None:
    org = await _connected_org(db_session)
    org_id = org.id
    connection = await db_session.get(OrgTiktokConnection, org_id)
    assert connection is not None
    locked_open_id = connection.open_id
    other = SocialPost(
        org_id=org.id,
        platform=Platform.TIKTOK.value,
        external_id="v-old",
        source_account="someone-else",
        url="https://www.tiktok.com/@club/video/v-old",
        caption="other account",
        media_type="VIDEO",
        media_product_type="FEED",
        posted_at=datetime.now(timezone.utc) - timedelta(days=1),
        likes=15,
        comments=1,
    )
    db_session.add(other)
    await db_session.flush()
    fake_tiktok.videos = [_video("v-old", likes=999), _video("v-new")]

    await sync_tiktok_metrics(db_session, fake_tiktok)
    db_session.expire_all()

    posts = {
        post.external_id: post
        for post in await db_session.scalars(select(SocialPost).where(SocialPost.org_id == org_id))
    }
    assert posts["v-old"].likes == 15
    assert posts["v-old"].source_account == "someone-else"
    assert posts["v-new"].source_account == locked_open_id


@pytest.mark.asyncio
async def test_legacy_post_without_source_account_still_refreshes(
    db_session, fake_tiktok: FakeTikTokClient
) -> None:
    org = await _connected_org(db_session)
    legacy = SocialPost(
        org_id=org.id,
        platform=Platform.TIKTOK.value,
        external_id="v1",
        source_account=None,
        url="https://www.tiktok.com/@club/video/v1",
        caption="legacy",
        media_type="VIDEO",
        media_product_type="FEED",
        posted_at=datetime.now(timezone.utc) - timedelta(days=1),
        likes=15,
        comments=1,
    )
    db_session.add(legacy)
    await db_session.flush()
    fake_tiktok.videos = [_video("v1", likes=99)]

    await sync_tiktok_metrics(db_session, fake_tiktok)

    await db_session.refresh(legacy)
    assert legacy.likes == 99
    assert legacy.source_account is None


@pytest.mark.asyncio
async def test_refresh_without_video_list_updates_scope_and_skips(
    db_session, fake_tiktok: FakeTikTokClient
) -> None:
    """A refresh that drops video.list must be stored and must not list videos.

    video.list is required now, so a grant that loses it is no longer a quiet
    scope skip: the org is told to reconnect. The token skip count reflects
    that, and the scope-skip counter stays at zero.
    """

    org = await _connected_org(db_session)
    connection = await db_session.get(OrgTiktokConnection, org.id)
    assert connection is not None
    connection.access_token_expires_at = utcnow() - timedelta(minutes=5)
    await db_session.flush()
    fake_tiktok.open_id = connection.open_id
    fake_tiktok.refresh_scope = ("user.info.basic", "user.info.profile", "user.info.stats")
    fake_tiktok.videos = [_video("v1")]

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    await db_session.refresh(connection)
    assert connection.granted_scopes == "user.info.basic,user.info.profile,user.info.stats"
    assert connection.reconnect_required is True
    assert stats["tiktok_skipped_scope"] == 0
    assert stats["tiktok_skipped_token"] == 1
    assert stats["tiktok_posts_discovered"] == 0
    assert fake_tiktok.refresh_calls == 1
    assert fake_tiktok.list_videos_calls == 0


@pytest.mark.asyncio
async def test_scope_skip_still_reported_for_a_stored_identity_only_grant(
    db_session, fake_tiktok: FakeTikTokClient
) -> None:
    """A row stored without video.list reports as a scope skip, not a token skip.

    This is the path for rows written before video.list was required: the
    pre-refresh branch still labels them precisely instead of blaming the token.
    """

    await _connected_org(db_session, scopes="user.info.basic,user.info.profile,user.info.stats")
    fake_tiktok.videos = [_video("v1")]

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    assert stats["tiktok_skipped_scope"] == 1
    assert stats["tiktok_posts_discovered"] == 0
    assert fake_tiktok.list_videos_calls == 0


@pytest.mark.asyncio
async def test_video_list_without_identity_scopes_reports_a_scope_skip(
    db_session, fake_tiktok: FakeTikTokClient
) -> None:
    """A grant that holds video.list but misses an identity scope is a scope skip.

    It cannot sync until the org reconnects, but its token is healthy, so
    reporting it as a token failure would put a false alert on ops dashboards.
    """

    await _connected_org(db_session, scopes="user.info.basic,video.list")
    fake_tiktok.videos = [_video("v1")]

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    assert stats["tiktok_skipped_scope"] == 1
    assert stats["tiktok_skipped_token"] == 0
    assert fake_tiktok.list_videos_calls == 0


@pytest.mark.asyncio
async def test_skips_sync_when_flag_is_off(
    db_session, fake_tiktok: FakeTikTokClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.config import settings

    org = await _connected_org(db_session)
    fake_tiktok.videos = [_video("v1")]
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")

    stats = await sync_tiktok_metrics(db_session, fake_tiktok)

    assert stats == {
        "tiktok_orgs": 0,
        "tiktok_posts_discovered": 0,
        "tiktok_posts_refreshed": 0,
        "tiktok_failures": 0,
        "tiktok_truncated": 0,
        "tiktok_skipped_token": 0,
        "tiktok_skipped_scope": 0,
    }
    assert fake_tiktok.list_videos_calls == 0
    posts = list(await db_session.scalars(select(SocialPost).where(SocialPost.org_id == org.id)))
    assert posts == []
