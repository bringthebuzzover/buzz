"""Deterministic profile-response interleavings without a database or provider."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app import errors
from app.exceptions import BuzzAPIException
from app.models.org_tiktok_connection import OrgTiktokConnection
from app.services import tiktok_connection as service
from app.services.tiktok import TiktokProfile


@pytest.fixture
def refresh_context(monkeypatch):
    started = datetime(2026, 1, 1, tzinfo=timezone.utc)

    class Clock:
        value = started

        @classmethod
        def now(cls, tz):
            return cls.value

    user = SimpleNamespace(id="user-1")
    org = SimpleNamespace(id="org-1")
    row = OrgTiktokConnection(
        open_id="account-1",
        provider_username="club",
        follower_count=10,
        profile_synced_at=started - timedelta(hours=1),
    )
    monkeypatch.setattr(service, "datetime", Clock)
    monkeypatch.setattr(service, "_reject_view_as", lambda user: None)
    monkeypatch.setattr(service, "_lock_active_org_row", AsyncMock(return_value=(user, org)))
    monkeypatch.setattr(service, "connection_needs_reconnect", lambda row: False)
    # Rotation must be committed before the interleaving; no real tokens needed.
    monkeypatch.setattr(service, "_apply_token_bundle", lambda row, bundle: None)
    return user, row, Clock


async def test_older_profile_response_cannot_overwrite_newer_request(refresh_context, monkeypatch):
    user, row, clock = refresh_context
    started = clock.value
    older_db = AsyncMock()
    older_db.scalar.side_effect = [True, row, row]
    newer_db = AsyncMock()
    newer_db.scalar.side_effect = [True, row, row]
    monkeypatch.setattr(
        service,
        "_obtain_access_token",
        AsyncMock(side_effect=[("fake-access", object()), ("fake-access", None)]),
    )

    async def newer_fetch(*args):
        # Arrival time differs from start time; persisted ordering must use start.
        clock.value = started + timedelta(seconds=3)
        return TiktokProfile(
            open_id="account-1", username="newclub", display_name="New club", follower_count=200
        )

    async def older_fetch(*args):
        older_db.commit.assert_awaited_once()  # Rotation released the transaction locks.
        clock.value = started + timedelta(seconds=1)
        newer = await service.tiktok_refresh_profile(
            newer_db, user, SimpleNamespace(fetch_profile=newer_fetch)
        )
        assert newer.follower_count == 200
        clock.value = started + timedelta(seconds=4)
        return TiktokProfile(
            open_id="account-1", username="oldclub", display_name="Old club", follower_count=100
        )

    result = await service.tiktok_refresh_profile(
        older_db, user, SimpleNamespace(fetch_profile=older_fetch)
    )

    assert result.follower_count == row.follower_count == 200
    assert result.handle == row.provider_username == "newclub"
    assert row.profile_synced_at == started + timedelta(seconds=1)
    older_db.flush.assert_not_awaited()
    newer_db.flush.assert_awaited_once()


@pytest.mark.parametrize("replacement", ["other-account", "same-account", "equal-start", "deleted"])
async def test_profile_fetch_does_not_replace_current_connection(
    refresh_context, monkeypatch, replacement
):
    user, row, clock = refresh_context
    started = clock.value
    current = (
        None
        if replacement == "deleted"
        else OrgTiktokConnection(
            open_id="account-2" if replacement == "other-account" else row.open_id,
            provider_username="currentclub",
            follower_count=300,
            profile_synced_at=(
                None
                if replacement == "other-account"
                else started + timedelta(seconds=0 if replacement == "equal-start" else 1)
            ),
        )
    )
    db = AsyncMock()
    db.scalar.side_effect = [True, row, current]
    monkeypatch.setattr(
        service, "_obtain_access_token", AsyncMock(return_value=("fake-access", object()))
    )

    async def fetch(*args):
        db.commit.assert_awaited_once()
        clock.value = started + timedelta(seconds=2)
        return TiktokProfile(
            open_id="account-1", username="oldclub", display_name="Old club", follower_count=100
        )

    if current is None:
        with pytest.raises(BuzzAPIException) as exc:
            await service.tiktok_refresh_profile(db, user, SimpleNamespace(fetch_profile=fetch))
        assert exc.value.code == errors.VALIDATION_ERROR
    else:
        synced_at = current.profile_synced_at
        result = await service.tiktok_refresh_profile(
            db, user, SimpleNamespace(fetch_profile=fetch)
        )
        assert result.follower_count == current.follower_count == 300
        assert result.handle == current.provider_username == "currentclub"
        assert current.profile_synced_at == synced_at
    db.flush.assert_not_awaited()
