"""Feature flag semantics.

These tests pin the behavior the rest of the app relies on: the environment
decides, a missing credential turns a flag off rather than half-on, and the
public payload the SPA reads always states a value.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from app import flags
from app.flags import Flag


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch):
    """Set environment + credentials together, as a deploy would.

    Patches the settings object the flags module reads, rather than the real
    Settings: the TikTok settings live on the branch that ships the feature, and
    a flag must still evaluate correctly on a branch that does not define them.
    """

    def _set(environment: str, *, configured: bool = True) -> None:
        fake = SimpleNamespace(
            ENVIRONMENT=environment,
            TIKTOK_CLIENT_KEY="key" if configured else "",
            TIKTOK_CLIENT_SECRET="secret" if configured else "",
            TIKTOK_REDIRECT_URI=("https://example.com/auth/tiktok/callback" if configured else ""),
        )
        monkeypatch.setattr(flags, "settings", fake)

    return _set


def test_enabled_where_the_commit_enables_it(env) -> None:
    env("staging")
    assert flags.is_enabled(Flag.TIKTOK_IDENTITY) is True

    env("development")
    assert flags.is_enabled(Flag.TIKTOK_IDENTITY) is True


def test_off_in_production_until_flipped(env) -> None:
    """The flag is the switch; production stays off until a commit says otherwise."""

    env("production")
    assert flags.is_enabled(Flag.TIKTOK_IDENTITY) is False


def test_missing_credentials_turn_the_flag_off(env) -> None:
    """Enabled-but-unconfigured must not half-exist: routes would fail confusingly."""

    env("staging", configured=False)
    assert flags.is_enabled(Flag.TIKTOK_IDENTITY) is False
    assert flags.misconfigured_flags() == [Flag.TIKTOK_IDENTITY]


def test_configured_and_enabled_reports_no_misconfiguration(env) -> None:
    env("staging")
    assert flags.misconfigured_flags() == []


def test_off_on_purpose_is_not_misconfiguration(env) -> None:
    """Production being off is a decision, not a broken deploy."""

    env("production", configured=False)
    assert flags.misconfigured_flags() == []


def test_public_payload_always_states_a_value(env) -> None:
    env("staging")
    payload = flags.public_flags()
    assert payload == {"tiktok_identity": True}

    env("staging", configured=False)
    assert flags.public_flags() == {"tiktok_identity": True}
    assert flags.is_enabled(Flag.TIKTOK_IDENTITY) is False

    env("production")
    assert flags.public_flags() == {"tiktok_identity": False}

    env("production", configured=False)
    assert flags.public_flags() == {"tiktok_identity": False}


def test_per_org_flag_targets_nobody_until_targeting_exists(
    env, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A per_org flag must not leak to everyone when targeting is unimplemented."""

    env("staging")
    monkeypatch.setitem(
        flags._REGISTRY,
        Flag.TIKTOK_IDENTITY,
        flags.FlagSpec(
            key=Flag.TIKTOK_IDENTITY,
            description="test",
            environments={"staging": True},
            per_org=True,
        ),
    )
    assert flags.is_enabled(Flag.TIKTOK_IDENTITY) is False


def test_staging_test_org_login_is_staging_only_and_not_public(env) -> None:
    env("development")
    assert flags.is_enabled(Flag.STAGING_TEST_ORG_LOGIN) is False
    assert "staging_test_org_login" not in flags.public_flags()

    env("staging")
    assert flags.is_enabled(Flag.STAGING_TEST_ORG_LOGIN) is True
    assert "staging_test_org_login" not in flags.public_flags()

    env("production")
    assert flags.is_enabled(Flag.STAGING_TEST_ORG_LOGIN) is False
    assert "staging_test_org_login" not in flags.public_flags()
