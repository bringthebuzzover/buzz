"""Feature flags, declared in code and versioned in git.

A flag is a decision we make about a feature that is already built but not
ready to be visible everywhere. The toggle is a commit: changing a flag's
value here, merging it, and deploying is the switch. Nothing evaluates
differently between deploys, and the frontend never decides on its own.

Why git rather than an environment variable or a hosted service:

- **Frontend and backend cannot disagree.** The SPA is built from the same
  commit as the API it talks to, so one commit pins both sides of a flag.
- **Every toggle has a review, an author and a revert.** "Who turned this on
  in production, and what else shipped with it?" is answerable with git log.
- **A deploy is the only way to change behavior.** There is no drift between
  what the repository says and what a running process believes.

The one remaining window is a half-finished deploy: the new SPA is live but the
old API is still serving. That is why the resolved value is *published* by the
API through ``GET /api/config`` — see ``app.routes.health`` — and the frontend
renders what the server reports instead of reading this table itself.

Usage
-----
Server-side gating (the only thing that decides whether a feature works)::

    from app.flags import Flag, is_enabled

    if is_enabled(Flag.TIKTOK_IDENTITY, org=org):
        ...

Public exposure to the SPA (``GET /api/config``)::

    public_flags()

Adding a flag
-------------
1. Add the member and its ``FlagSpec`` to ``_REGISTRY``.
2. Gate the route or service on the server with ``is_enabled``.
3. If the UI needs it, list it in ``_PUBLIC`` so ``/api/config`` carries it.

Keep the registry small. A flag that has been on for months in every
environment is not a flag any more; delete it and its gating.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum
from typing import TYPE_CHECKING, Final, Literal

from app.config import settings

if TYPE_CHECKING:  # pragma: no cover - import cycle for type checkers only
    from app.models.organization import Organization

Environment = Literal["development", "staging", "production"]


class Flag(StrEnum):
    """Every flag, by key. Keys are stable: they appear in API payloads."""

    TIKTOK_IDENTITY = "tiktok_identity"
    STAGING_TEST_ORG_LOGIN = "staging_test_org_login"


@dataclass(frozen=True, slots=True)
class FlagSpec:
    """One flag: what it is, and where it is on.

    ``environments`` is the authoritative switch. ``False`` (or absent) means
    the feature is off there: routes refuse and the UI renders the "not
    available" state.

    ``requires`` lists settings that must be configured for the flag to count
    as enabled. This separates two states that used to look identical:

    - *Off on purpose* — a product decision. Calm, expected, no alerting.
    - *On, but the server cannot serve it* — a misconfiguration. Reported
      loudly by ``misconfigured_flags`` and by the health check, because a
      flag flipped on without its credentials is a deploy bug, not a choice.

    ``per_org`` is reserved for flags that ship to a subset of organizations.
    Nothing uses it yet; it exists so a per-org launch does not require a new
    mechanism. A flag with ``per_org`` on targets nobody rather than
    everybody, so enabling it by accident cannot expose it broadly.
    """

    key: Flag
    description: str
    environments: dict[Environment, bool] = field(default_factory=dict)
    requires: tuple[str, ...] = ()
    public_requires_configured: bool = True
    per_org: bool = False
    owner: str = "engineering"


_REGISTRY: Final[dict[Flag, FlagSpec]] = {
    Flag.TIKTOK_IDENTITY: FlagSpec(
        key=Flag.TIKTOK_IDENTITY,
        description=(
            "Optional TikTok identity for organizations: connect an account, "
            "sync videos into campaign metrics, and attribute posts by platform. "
            "Off in production until the TikTok app review is approved."
        ),
        # On everywhere we can exercise it; off in production until the app
        # passes review. Flipping production is a one-line commit.
        environments={"development": True, "staging": True, "production": False},
        requires=(
            "TIKTOK_CLIENT_KEY",
            "TIKTOK_CLIENT_SECRET",
            "TIKTOK_REDIRECT_URI",
        ),
        # Manual TikTok handle editing and the TikTok tab still work when the
        # environment enables the flag without OAuth credentials; OAuth routes
        # and sync still check is_enabled() (which enforces requires).
        public_requires_configured=False,
    ),
    Flag.STAGING_TEST_ORG_LOGIN: FlagSpec(
        key=Flag.STAGING_TEST_ORG_LOGIN,
        description=(
            "Allow admins to start a capped 15-minute session for the fixed "
            "synthetic test organization on staging."
        ),
        environments={"development": False, "staging": True, "production": False},
        public_requires_configured=False,
        owner="engineering",
    ),
}

# Flags the unauthenticated SPA needs before it can render. Keep this to
# non-sensitive product switches; anything customer-specific is served after
# login instead.
_PUBLIC: Final[tuple[Flag, ...]] = (Flag.TIKTOK_IDENTITY,)


def _setting_present(name: str) -> bool:
    """True when a required setting has a usable value, not just a key name."""

    value = getattr(settings, name, None)
    if not isinstance(value, str):
        return value is not None
    return bool(value.strip())


def spec(flag: Flag) -> FlagSpec:
    return _REGISTRY[flag]


def environment() -> Environment:
    return settings.ENVIRONMENT


def is_configured(flag: Flag) -> bool:
    """Whether every setting the flag depends on has a value.

    Independent of environment: used to tell "off on purpose" apart from
    "switched on but broken".
    """

    return all(_setting_present(name) for name in spec(flag).requires)


def is_enabled(
    flag: Flag,
    *,
    org: Organization | None = None,
    require_configured: bool = True,
) -> bool:
    """Evaluate a flag for this process and, when relevant, this organization.

    This is the server-side authority. Call it in routes and services; never
    trust a client's claim about a flag.

    ``org`` is ignored unless the flag is declared ``per_org``. Passing it
    everywhere keeps call sites honest if a flag later becomes per-org.
    """

    rule = spec(flag)
    if not rule.environments.get(environment(), False):
        return False
    if require_configured and not is_configured(flag):
        # A missing credential means the feature cannot work, so it must not
        # half-exist. Surfaced by misconfigured_flags() rather than failing
        # silently.
        return False
    if not rule.per_org:
        return True
    # No per-org targeting is implemented yet. Until one exists, a per_org
    # flag is off for everyone rather than accidentally on for everyone.
    return False


def enabled_flags(*, org: Organization | None = None) -> dict[Flag, bool]:
    """Every flag's value. Used by the admin view and by tests."""

    return {flag: is_enabled(flag, org=org) for flag in _REGISTRY}


def public_flags(*, org: Organization | None = None) -> dict[str, bool]:
    """The subset of flags the SPA may read, keyed by wire name.

    ``api/config`` publishes this so the frontend renders the server's answer.
    A flag missing from the payload is off: clients default to disabled.
    """

    return {
        flag.value: is_enabled(
            flag,
            org=org,
            require_configured=spec(flag).public_requires_configured,
        )
        for flag in _PUBLIC
    }


def misconfigured_flags() -> list[Flag]:
    """Flags switched on for this environment whose settings are missing.

    Empty in a healthy deploy. Non-empty means someone enabled a feature
    without wiring its credentials — loud enough for the health check to
    report, because the alternative is a feature that silently does nothing.
    """

    broken: list[Flag] = []
    for flag, rule in _REGISTRY.items():
        if rule.environments.get(environment(), False) and not is_configured(flag):
            broken.append(flag)
    return broken
