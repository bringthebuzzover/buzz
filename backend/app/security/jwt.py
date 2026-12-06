"""Buzz-issued JWT encode/decode (buzz-ops engineering/architecture.md §5.3).

Four token *types*, all signed with ``settings.SECRET_KEY`` /
``settings.JWT_ALGORITHM`` and carrying an explicit ``type`` claim so none
can be replayed as another:

* ``access``      — short-lived bearer for ``Authorization: Bearer`` (1h).
* ``refresh``     — long-lived, ridden in the httpOnly cookie (7d).
* ``oauth_state`` — short-lived CSRF token for the Instagram OAuth round-trip.
* ``view_as``     — httpOnly intent naming the admin and the target. Not a bearer.

The ``type`` claim on the *access* token intentionally extends §5.3 (which
lists it only on refresh); the symmetry is what makes a refresh/state token
presented as a bearer detectable.
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta
from typing import Any

import jwt
from pydantic import BaseModel

from app.config import settings
from app.timeutils import utcnow

ACCESS_TOKEN_TYPE = "access"
REFRESH_TOKEN_TYPE = "refresh"
OAUTH_STATE_TOKEN_TYPE = "oauth_state"
TIKTOK_OAUTH_STATE_TOKEN_TYPE = "tiktok_oauth_state"
VIEW_AS_TOKEN_TYPE = "view_as"

# Instagram OAuth ``state.next``: public drop page only (PRODUCT §6.3.4).
_PUBLIC_DROP_NEXT = re.compile(
    r"^/d/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$"
)


class TokenError(Exception):
    """Base for decode failures."""


class TokenExpiredError(TokenError):
    """The token's ``exp`` is in the past (caller maps to ``TOKEN_EXPIRED``)."""


class TokenInvalidError(TokenError):
    """Bad signature, malformed, or wrong ``type`` (caller maps to ``UNAUTHORIZED``)."""


class TestOrgSession(BaseModel):
    """Signed provenance and absolute deadline, preserved through refresh rotation."""

    admin_id: uuid.UUID
    admin_token_version: int
    expires_at: int


class TokenPayload(BaseModel):
    """Decoded claim set. ``role``/``status`` are present only on access tokens."""

    sub: str
    type: str
    jti: str
    iat: int
    exp: int
    role: str | None = None
    status: str | None = None
    nonce: str | None = None
    ver: int | None = None  # users.token_version at mint time (access + refresh)
    imp: str | None = None  # admin user id when this is an impersonation token
    imp_ver: int | None = None  # admin token_version at impersonation mint
    imp_readonly: bool | None = None  # impersonation session may not mutate
    bind: str | None = None  # user id for Connect Instagram OAuth bind
    bind_org: str | None = None  # org id for TikTok profile OAuth bind
    next: str | None = None  # allowlisted post-OAuth SPA path (public drop)
    prefill: str | None = None
    test_org: TestOrgSession | None = None


def _encode(claims: dict[str, Any]) -> str:
    return jwt.encode(claims, settings.SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def create_access_token(
    user_id: uuid.UUID | str,
    role: str,
    status: str,
    *,
    token_version: int = 0,
    impersonated_by: uuid.UUID | str | None = None,
    impersonator_token_version: int = 0,
    readonly: bool = False,
    test_org: TestOrgSession | None = None,
) -> str:
    """Mint a short-lived access token carrying role + status (§5.3).

    When ``impersonated_by`` is set the token is an *impersonation* token: it
    acts as ``user_id`` but records the admin behind it in ``imp`` and uses the
    shorter ``IMPERSONATION_TOKEN_TTL_MINUTES`` lifetime. ``readonly`` stamps
    ``imp_readonly``, which the auth dependency enforces on mutating requests.
    ``impersonator_token_version`` is stamped as ``imp_ver`` so admin logout /
    revoke kills outstanding View-as sessions.

    ``token_version`` is stamped as ``ver`` so logout / deny / re-login can
    revoke outstanding access tokens the same way refresh tokens already are.
    """

    issued = utcnow()
    ttl_minutes = (
        settings.IMPERSONATION_TOKEN_TTL_MINUTES
        if impersonated_by is not None
        else settings.ACCESS_TOKEN_TTL_MINUTES
    )
    claims: dict[str, Any] = {
        "sub": str(user_id),
        "type": ACCESS_TOKEN_TYPE,
        "role": role,
        "status": status,
        "iat": issued,
        "exp": issued + timedelta(minutes=ttl_minutes),
        "jti": uuid.uuid4().hex,
        "ver": token_version,
    }
    if impersonated_by is not None:
        claims["imp"] = str(impersonated_by)
        claims["imp_ver"] = impersonator_token_version
        claims["imp_readonly"] = readonly
    if test_org is not None:
        claims["test_org"] = test_org.model_dump(mode="json")
        claims["exp"] = min(int(claims["exp"].timestamp()), test_org.expires_at)
    return _encode(claims)


def create_view_as_intent_token(
    admin_id: uuid.UUID | str,
    target_id: uuid.UUID | str,
    role: str,
    *,
    impersonator_token_version: int,
    expires_at: datetime | None = None,
) -> str:
    """Mint the httpOnly View-as intent.

    ``sub`` is the target user, ``imp`` is the admin, and ``imp_ver`` is that
    admin's ``token_version``. ``type`` is ``view_as`` so the value cannot be
    presented as an access or refresh token. Resume still requires a live
    admin access token.

    ``expires_at`` keeps the original deadline when a refresh rewrites
    ``imp_ver``. Omit it on the first mint so the cap is 8h from then.
    """

    issued = utcnow()
    exp = (
        expires_at
        if expires_at is not None
        else (issued + timedelta(hours=settings.VIEW_AS_INTENT_TTL_HOURS))
    )
    claims: dict[str, Any] = {
        "sub": str(target_id),
        "type": VIEW_AS_TOKEN_TYPE,
        "imp": str(admin_id),
        "imp_ver": impersonator_token_version,
        "role": role,
        "iat": issued,
        "exp": exp,
        "jti": uuid.uuid4().hex,
    }
    return _encode(claims)


def create_refresh_token(
    user_id: uuid.UUID | str,
    token_version: int = 0,
    *,
    test_org: TestOrgSession | None = None,
) -> str:
    """Mint a long-lived refresh token (no role/status; reload on use).

    Carries the user's ``token_version`` so a server-side bump (logout / admin
    revoke) invalidates every outstanding refresh token at once (§11.1).
    """

    issued = utcnow()
    claims: dict[str, Any] = {
        "sub": str(user_id),
        "type": REFRESH_TOKEN_TYPE,
        "iat": issued,
        "exp": issued + timedelta(days=settings.REFRESH_TOKEN_TTL_DAYS),
        "jti": uuid.uuid4().hex,
        "ver": token_version,
    }
    if test_org is not None:
        claims["test_org"] = test_org.model_dump(mode="json")
        claims["exp"] = min(int(claims["exp"].timestamp()), test_org.expires_at)
    return _encode(claims)


def allowlisted_oauth_next(raw: str | None) -> str | None:
    """Return ``/d/<uuid>`` when ``raw`` is that path; otherwise ``None``."""

    if not raw:
        return None
    match = _PUBLIC_DROP_NEXT.fullmatch(raw.strip())
    if match is None:
        return None
    try:
        uuid.UUID(match.group(1))
    except ValueError:
        return None
    return f"/d/{match.group(1).lower()}"


def create_oauth_state_token(
    *,
    bind_user_id: uuid.UUID | str | None = None,
    next_path: str | None = None,
    prefill: str | None = None,
) -> str:
    """Mint a signed, short-lived CSRF ``state`` for the OAuth round-trip.

    When ``bind_user_id`` is set, the callback binds Instagram to that existing
    user instead of inserting (the org Connect step). ``next_path`` must
    already be allowlisted (``/d/<uuid>``); other values are dropped.
    """

    issued = utcnow()
    claims: dict[str, Any] = {
        "sub": "oauth",
        "type": OAUTH_STATE_TOKEN_TYPE,
        "nonce": uuid.uuid4().hex,
        "iat": issued,
        "exp": issued + timedelta(minutes=settings.OAUTH_STATE_TTL_MINUTES),
        "jti": uuid.uuid4().hex,
    }
    if bind_user_id is not None:
        claims["bind"] = str(bind_user_id)
    allowed_next = allowlisted_oauth_next(next_path)
    if allowed_next is not None:
        claims["next"] = allowed_next
    if prefill and re.fullmatch(r"[A-Za-z0-9_-]{1,256}", prefill):
        claims["prefill"] = prefill
    return _encode(claims)


def create_tiktok_oauth_state_token(
    *,
    bind_user_id: uuid.UUID | str,
    bind_org_id: uuid.UUID | str,
) -> str:
    """Signed CSRF ``state`` for the optional TikTok profile OAuth bind."""

    issued = utcnow()
    claims: dict[str, Any] = {
        "sub": "tiktok_oauth",
        "type": TIKTOK_OAUTH_STATE_TOKEN_TYPE,
        "nonce": uuid.uuid4().hex,
        "iat": issued,
        "exp": issued + timedelta(minutes=settings.OAUTH_STATE_TTL_MINUTES),
        "jti": uuid.uuid4().hex,
        "bind": str(bind_user_id),
        "bind_org": str(bind_org_id),
    }
    return _encode(claims)


def decode_token(token: str, *, expected_type: str) -> TokenPayload:
    """Verify signature + ``exp`` + ``type``; return the typed payload.

    Raises ``TokenExpiredError`` on expiry and ``TokenInvalidError`` on a bad
    signature, malformed token, or a ``type`` mismatch.
    """

    try:
        raw: dict[str, Any] = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
        )
    except jwt.ExpiredSignatureError as exc:
        raise TokenExpiredError(str(exc)) from exc
    except jwt.PyJWTError as exc:
        raise TokenInvalidError(str(exc)) from exc

    if raw.get("type") != expected_type:
        raise TokenInvalidError(f"expected token type {expected_type!r}, got {raw.get('type')!r}")

    try:
        return TokenPayload.model_validate(raw)
    except ValueError as exc:  # pragma: no cover - malformed claims
        raise TokenInvalidError(str(exc)) from exc
