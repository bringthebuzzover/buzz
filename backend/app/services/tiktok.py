"""TikTok OAuth client — testable external I/O seam for org profile linking."""

from __future__ import annotations

import logging
from collections.abc import Awaitable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Protocol, runtime_checkable
from urllib.parse import urlencode, urlparse

import httpx

from app import errors
from app.config import settings
from app.exceptions import BuzzAPIException

logger = logging.getLogger(__name__)

EXPECTED_TIKTOK_SCOPES = frozenset(
    {"user.info.basic", "user.info.profile", "user.info.stats", "video.list"}
)
# All four scopes are required at connect time, so a stored grant is expected to
# include this one. The metric job still checks it before listing videos as
# defense in depth for rows written before the requirement existed.
VIDEO_SYNC_SCOPE = "video.list"

_PROFILE_FIELDS = (
    "open_id,username,display_name,avatar_url,bio_description,profile_deep_link,"
    "is_verified,follower_count,following_count,likes_count,video_count"
)
_FORM_HEADERS = {"Content-Type": "application/x-www-form-urlencoded"}


class TiktokRotatedRefreshError(BuzzAPIException):
    """An incomplete refresh body that still rotated the refresh token.

    TikTok invalidated the token that was sent, so callers must persist
    the rotation and any valid metadata before reporting the failure. These
    stay out of ``details``, which the API error handler echoes to clients.
    """

    def __init__(
        self,
        message: str,
        *,
        rotated_refresh_token: str,
        status_code: int,
        rotated_scope: tuple[str, ...] | None = None,
        rotated_refresh_expires_in: int | None = None,
    ) -> None:
        super().__init__(errors.OAUTH_TOKEN_RESPONSE_INVALID, message, status_code=status_code)
        self.rotated_refresh_token = rotated_refresh_token
        self.rotated_scope = rotated_scope
        self.rotated_refresh_expires_in = rotated_refresh_expires_in


@dataclass(frozen=True)
class TiktokTokenBundle:
    access_token: str
    refresh_token: str | None
    open_id: str
    scope: tuple[str, ...] | None
    expires_in: int
    refresh_expires_in: int | None


class TiktokScopeError(BuzzAPIException):
    """Partial consent on an initial grant.

    Carries the bundle so the caller can check whether this ``open_id`` belongs
    to another org before revoking anything: TikTok's ``/revoke/`` kills the
    app's grant for that ``open_id`` across all orgs.
    """

    def __init__(self, bundle: TiktokTokenBundle, code: str, message: str) -> None:
        super().__init__(code, message, status_code=400)
        self.bundle = bundle


@dataclass(frozen=True)
class TiktokProfile:

    open_id: str
    username: str | None
    display_name: str | None
    avatar_url: str | None = None
    bio_description: str | None = None
    profile_deep_link: str | None = None
    is_verified: bool | None = None
    follower_count: int | None = None
    following_count: int | None = None
    likes_count: int | None = None
    video_count: int | None = None


# ``video_description`` is the creator's caption and is what carries brand
# mentions and campaign hashtags; ``title`` is a separate short title. Autolink
# matches against the caption, so both are requested and the description wins.
_VIDEO_FIELDS = (
    "id,title,video_description,create_time,share_url,cover_image_url,duration,"
    "like_count,comment_count,share_count,view_count"
)


@dataclass(frozen=True)
class TiktokVideo:
    """One public video from ``/v2/video/list/``.

    TikTok exposes no unique-reach metric, so ``reach`` stays unset; views are
    plays, not people.
    """

    id: str
    title: str
    create_time: datetime | None
    share_url: str | None
    cover_image_url: str | None
    duration: int | None
    video_description: str = ""
    like_count: int | None = None
    comment_count: int | None = None
    share_count: int | None = None
    view_count: int | None = None


def _parse_video(row: dict[str, object]) -> TiktokVideo:
    """Tolerate any missing field; absent counts stay ``None``, not zero."""

    created: datetime | None = None
    raw_time = row.get("create_time")
    if isinstance(raw_time, int) and raw_time > 0:
        try:
            created = datetime.fromtimestamp(raw_time, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            created = None
    return TiktokVideo(
        id=str(row.get("id") or ""),
        title=str(row.get("title") or ""),
        video_description=str(row.get("video_description") or ""),
        create_time=created,
        share_url=_optional_str(row.get("share_url")),
        cover_image_url=_optional_str(row.get("cover_image_url")),
        duration=_optional_nonneg_int(row.get("duration")),
        like_count=_optional_nonneg_int(row.get("like_count")),
        comment_count=_optional_nonneg_int(row.get("comment_count")),
        share_count=_optional_nonneg_int(row.get("share_count")),
        view_count=_optional_nonneg_int(row.get("view_count")),
    )


def _optional_str(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    stripped = value.strip()
    return stripped or None


def _optional_bool(value: object) -> bool | None:
    if isinstance(value, bool):
        return value
    return None


def _optional_nonneg_int(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int) and value >= 0:
        return value
    return None


def tiktok_configured() -> bool:
    if not (settings.TIKTOK_CLIENT_KEY and settings.TIKTOK_CLIENT_SECRET):
        return False
    redirect = settings.TIKTOK_REDIRECT_URI.strip()
    if not redirect:
        return False
    try:
        parsed = urlparse(redirect)
    except (TypeError, ValueError):
        return False
    if not parsed.hostname:
        return False
    return parsed.scheme == "https" and not parsed.query and not parsed.fragment


def _scope_tuple(raw: str | None) -> tuple[str, ...]:
    if not raw:
        return ()
    seen: list[str] = []
    for part in raw.replace(",", " ").split():
        name = part.strip()
        if name and name not in seen:
            seen.append(name)
    return tuple(seen)


def _oauth_form(**fields: str) -> dict[str, str]:
    return {
        "client_key": settings.TIKTOK_CLIENT_KEY,
        "client_secret": settings.TIKTOK_CLIENT_SECRET,
        **fields,
    }


# TikTok names these when the refresh grant itself is dead. Everything else
# (rate limits, client config, 5xx, unreadable bodies) can be retried with the
# tokens already stored.
_DEAD_GRANT_ERRORS = frozenset({"invalid_grant", "access_denied"})


def _provider_error_code(body: object) -> str | None:
    """Return a non-ok provider error code, or ``None`` when the body is fine."""

    if not isinstance(body, dict):
        return None
    err = body.get("error")
    code: object
    if isinstance(err, str):
        code = err
    elif isinstance(err, dict):
        code = err.get("code") if err.get("code") is not None else err.get("error_code")
    else:
        return None
    if not isinstance(code, str):
        return None
    stripped = code.strip().lower()
    if not stripped or stripped == "ok":
        return None
    return stripped


def _refresh_failure(code: str | None, *, status: int) -> BuzzAPIException:
    if code in _DEAD_GRANT_ERRORS:
        logger.warning("tiktok token_refresh rejected status=%s error=%s", status, code)
        return BuzzAPIException(
            errors.OAUTH_STATE_INVALID,
            "TikTok authorization expired; reconnect TikTok.",
            status_code=401,
        )
    logger.warning("tiktok token_refresh transient status=%s error=%s", status, code or "")
    return BuzzAPIException(
        errors.HTTP_ERROR,
        "TikTok is unavailable. Try again shortly.",
        status_code=502,
    )


def _coerce_positive_int(value: object) -> int | None:
    """A positive int, or a base-10 integer string. Anything else is ``None``."""

    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        parsed = value
    elif isinstance(value, float):
        if not value.is_integer():
            return None
        parsed = int(value)
    elif isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return None
        try:
            parsed = int(stripped)
        except ValueError:
            return None
    else:
        return None
    if parsed <= 0:
        return None
    return parsed


def _provider_error_code_ok(code: object) -> bool:
    return isinstance(code, str) and code.strip().lower() == "ok"


def _body_has_provider_error(body: dict[str, object]) -> bool:
    err = body.get("error")
    if err is None:
        return False
    if isinstance(err, str):
        stripped = err.strip()
        return bool(stripped) and stripped.lower() != "ok"
    if isinstance(err, dict):
        code = err.get("code") if err.get("code") is not None else err.get("error_code")
        if _provider_error_code_ok(code):
            return False
        msg = err.get("message") or err.get("description") or err.get("error_description")
        if isinstance(code, str) and code.strip():
            return True
        if isinstance(msg, str) and msg.strip():
            return True
        return False
    return True


async def _tiktok_json(
    resp_coro: Awaitable[httpx.Response],
    *,
    op: str,
    error_code: str,
    message: str,
    status_code: int,
) -> dict[str, object]:
    try:
        resp = await resp_coro
        body = resp.json()
        if _provider_error_code(body) in {
            "access_token_invalid",
            "scope_not_authorized",
            "scope_permission_missed",
            "permission_denied",
        }:
            raise BuzzAPIException(
                errors.OAUTH_STATE_INVALID,
                "TikTok authorization expired; reconnect TikTok.",
                status_code=401,
            )
        resp.raise_for_status()
    except httpx.HTTPError as exc:
        if isinstance(exc, httpx.HTTPStatusError):
            logger.warning("tiktok %s failed status=%s", op, exc.response.status_code)
        else:
            logger.warning("tiktok %s transport error type=%s", op, type(exc).__name__)
        raise BuzzAPIException(error_code, message, status_code=status_code) from exc
    except ValueError as exc:
        logger.warning("tiktok %s response was not valid JSON", op)
        raise BuzzAPIException(error_code, message, status_code=status_code) from exc
    if not isinstance(body, dict):
        raise BuzzAPIException(error_code, message, status_code=status_code)
    if _body_has_provider_error(body):
        logger.warning("tiktok %s provider error", op)
        raise BuzzAPIException(error_code, message, status_code=status_code)
    return body


def _revoke_body_confirms_success(body: object) -> bool:
    if body is None:
        return True
    if not isinstance(body, dict):
        return False
    if not body:
        return True
    return not _body_has_provider_error(body)


@runtime_checkable
class TikTokClient(Protocol):
    def build_authorize_url(self, state: str) -> str: ...

    async def exchange_code(self, code: str) -> TiktokTokenBundle: ...

    async def fetch_profile(self, access_token: str, open_id: str) -> TiktokProfile: ...

    async def refresh_access_token(self, refresh_token: str) -> TiktokTokenBundle: ...

    async def revoke(self, token: str, *, token_type_hint: str = "access_token") -> bool: ...

    async def list_videos(
        self,
        access_token: str,
        *,
        cursor: int | None = None,
        max_count: int = 20,
    ) -> tuple[list[TiktokVideo], int | None]: ...


class HttpTikTokClient:
    def __init__(self, http: httpx.AsyncClient | None = None) -> None:
        self._http = http
        self._owns_client = http is None
        self._lazy: httpx.AsyncClient | None = None

    async def _client(self) -> httpx.AsyncClient:
        if self._http is not None:
            return self._http
        if self._lazy is None:
            self._lazy = httpx.AsyncClient(timeout=30.0)
        return self._lazy

    async def aclose(self) -> None:
        if self._owns_client and self._lazy is not None:
            await self._lazy.aclose()
            self._lazy = None

    def build_authorize_url(self, state: str) -> str:
        if not tiktok_configured():
            raise BuzzAPIException(
                errors.INVALID_ONBOARDING_STATE,
                "TikTok connection is not available.",
                status_code=400,
            )
        params = {
            "client_key": settings.TIKTOK_CLIENT_KEY,
            "response_type": "code",
            "scope": settings.TIKTOK_SCOPES,
            "redirect_uri": settings.TIKTOK_REDIRECT_URI,
            "state": state,
        }
        base = settings.TIKTOK_AUTHORIZE_URL.rstrip("/")
        return f"{base}/?{urlencode(params)}"

    async def exchange_code(self, code: str) -> TiktokTokenBundle:
        client = await self._client()
        body = await _tiktok_json(
            client.post(
                settings.TIKTOK_TOKEN_URL,
                headers=_FORM_HEADERS,
                data=_oauth_form(
                    code=code,
                    grant_type="authorization_code",
                    redirect_uri=settings.TIKTOK_REDIRECT_URI,
                ),
            ),
            op="code_exchange",
            error_code=errors.OAUTH_STATE_INVALID,
            message="TikTok authorization failed.",
            status_code=400,
        )
        bundle = _parse_token_response(body, initial_grant=True, error_status=400)
        if not bundle.scope:
            raise TiktokScopeError(
                bundle,
                errors.OAUTH_TOKEN_RESPONSE_INVALID,
                "TikTok did not return the required permissions.",
            )
        if not EXPECTED_TIKTOK_SCOPES.issubset(set(bundle.scope)):
            # Do not revoke here. The caller knows which org owns this open_id,
            # and a revoke would also kill another org's working link.
            raise TiktokScopeError(
                bundle,
                errors.OAUTH_STATE_INVALID,
                "TikTok did not return the required permissions.",
            )
        return bundle

    async def fetch_profile(self, access_token: str, open_id: str) -> TiktokProfile:
        client = await self._client()
        body = await _tiktok_json(
            client.get(
                settings.TIKTOK_USER_INFO_URL,
                headers={"Authorization": f"Bearer {access_token}"},
                params={"fields": _PROFILE_FIELDS},
            ),
            op="profile_fetch",
            error_code=errors.HTTP_ERROR,
            message="TikTok profile fetch failed.",
            status_code=502,
        )
        data = body.get("data")
        if not isinstance(data, dict):
            raise BuzzAPIException(
                errors.HTTP_ERROR,
                "TikTok profile response was invalid.",
                status_code=502,
            )
        user = data.get("user")
        if not isinstance(user, dict):
            raise BuzzAPIException(
                errors.HTTP_ERROR,
                "TikTok profile response was incomplete.",
                status_code=502,
            )
        profile_open_id = user.get("open_id")
        username = user.get("username")
        if not isinstance(profile_open_id, str) or not profile_open_id.strip():
            raise BuzzAPIException(
                errors.HTTP_ERROR,
                "TikTok profile response was incomplete.",
                status_code=502,
            )
        if not isinstance(username, str) or not username.strip():
            raise BuzzAPIException(
                errors.HTTP_ERROR,
                "TikTok profile response was incomplete.",
                status_code=502,
            )
        profile_open_id = profile_open_id.strip()
        if profile_open_id != open_id:
            raise BuzzAPIException(
                errors.HTTP_ERROR,
                "TikTok profile did not match the authorized account.",
                status_code=502,
            )
        display_name = _optional_str(user.get("display_name"))
        return TiktokProfile(
            open_id=profile_open_id,
            username=username.strip(),
            display_name=display_name,
            avatar_url=_optional_str(user.get("avatar_url")),
            bio_description=_optional_str(user.get("bio_description")),
            profile_deep_link=_optional_str(user.get("profile_deep_link")),
            is_verified=_optional_bool(user.get("is_verified")),
            follower_count=_optional_nonneg_int(user.get("follower_count")),
            following_count=_optional_nonneg_int(user.get("following_count")),
            likes_count=_optional_nonneg_int(user.get("likes_count")),
            video_count=_optional_nonneg_int(user.get("video_count")),
        )

    async def refresh_access_token(self, refresh_token: str) -> TiktokTokenBundle:
        client = await self._client()
        try:
            resp = await client.post(
                settings.TIKTOK_TOKEN_URL,
                headers=_FORM_HEADERS,
                data=_oauth_form(
                    grant_type="refresh_token",
                    refresh_token=refresh_token,
                ),
            )
        except httpx.HTTPError as exc:
            # The request never completed. The grant may still be fine.
            logger.warning("tiktok token_refresh transport error type=%s", type(exc).__name__)
            raise BuzzAPIException(
                errors.HTTP_ERROR,
                "TikTok is unavailable. Try again shortly.",
                status_code=502,
            ) from exc
        try:
            parsed = resp.json()
        except ValueError:
            parsed = None
        body = parsed if isinstance(parsed, dict) else None
        code = _provider_error_code(body)
        # Classify from the body. A 4xx is not itself proof the grant is dead:
        # rate limits and client-config errors must leave the stored tokens usable.
        failed = resp.status_code < 200 or resp.status_code >= 300
        if body is not None and _body_has_provider_error(body):
            failed = True
        if failed or body is None:
            raise _refresh_failure(code, status=resp.status_code)
        return _parse_token_response(body, initial_grant=False, error_status=401)

    async def revoke(self, token: str, *, token_type_hint: str = "access_token") -> bool:
        del token_type_hint  # Protocol compatibility; TikTok revoke body omits the hint.
        client = await self._client()
        try:
            resp = await client.post(
                settings.TIKTOK_REVOKE_URL,
                headers=_FORM_HEADERS,
                data=_oauth_form(token=token),
            )
        except httpx.HTTPError:
            return False
        if resp.status_code < 200 or resp.status_code >= 300:
            return False
        text = (resp.text or "").strip()
        if not text:
            return True
        try:
            body = resp.json()
        except ValueError:
            return False
        return _revoke_body_confirms_success(body)

    async def list_videos(
        self,
        access_token: str,
        *,
        cursor: int | None = None,
        max_count: int = 20,
    ) -> tuple[list[TiktokVideo], int | None]:
        """One page of the account's public videos, newest first.

        Returns ``(videos, next_cursor)``; ``next_cursor`` is ``None`` when there
        are no more pages.
        """

        client = await self._client()
        payload: dict[str, object] = {"max_count": max(1, min(max_count, 20))}
        if cursor is not None:
            payload["cursor"] = cursor
        body = await _tiktok_json(
            client.post(
                settings.TIKTOK_VIDEO_LIST_URL,
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Content-Type": "application/json",
                },
                params={"fields": _VIDEO_FIELDS},
                json=payload,
            ),
            op="video_list",
            error_code=errors.HTTP_ERROR,
            message="TikTok video sync failed.",
            status_code=502,
        )
        data = body.get("data")
        if not isinstance(data, dict):
            raise BuzzAPIException(
                errors.HTTP_ERROR,
                "TikTok video response was invalid.",
                status_code=502,
            )
        rows = data.get("videos")
        videos = [
            _parse_video(row)
            for row in (rows if isinstance(rows, list) else [])
            if isinstance(row, dict)
        ]
        next_cursor = data.get("cursor")
        has_more = data.get("has_more") is True
        return videos, (next_cursor if has_more and isinstance(next_cursor, int) else None)


def _parse_token_response(
    body: dict[str, object], *, initial_grant: bool, error_status: int
) -> TiktokTokenBundle:
    data = body.get("data") if isinstance(body.get("data"), dict) else body
    if not isinstance(data, dict):
        raise BuzzAPIException(
            errors.OAUTH_TOKEN_RESPONSE_INVALID,
            "TikTok token response was invalid.",
            status_code=error_status,
        )
    # Read first: a refresh body that rotated the token but is otherwise
    # incomplete must still hand the new token back to the caller.
    refresh = data.get("refresh_token")
    refresh_token = str(refresh).strip() if isinstance(refresh, str) and refresh.strip() else None
    raw_scope = data.get("scope")
    scope = _scope_tuple(raw_scope) if isinstance(raw_scope, str) else None
    refresh_expires_raw = data.get("refresh_expires_in")
    refresh_expires_in = _coerce_positive_int(refresh_expires_raw)

    access = data.get("access_token")
    open_id = data.get("open_id")
    if (
        not isinstance(access, str)
        or not access.strip()
        or not isinstance(open_id, str)
        or not open_id.strip()
    ):
        if refresh_token and not initial_grant:
            raise TiktokRotatedRefreshError(
                "TikTok token response was incomplete.",
                rotated_refresh_token=refresh_token,
                rotated_scope=scope,
                rotated_refresh_expires_in=refresh_expires_in,
                status_code=error_status,
            )
        raise BuzzAPIException(
            errors.OAUTH_TOKEN_RESPONSE_INVALID,
            "TikTok token response was incomplete.",
            status_code=error_status,
        )
    open_id = open_id.strip()

    if initial_grant and not refresh_token:
        raise BuzzAPIException(
            errors.OAUTH_TOKEN_RESPONSE_INVALID,
            "TikTok token response was incomplete.",
            status_code=error_status,
        )

    # Once both tokens are present, a non-integer expiry must not discard the
    # rotated refresh token. Callers persist that token before anything else.
    expires_in = _coerce_positive_int(data.get("expires_in"))
    rotatable = refresh_token is not None and not initial_grant
    if expires_in is None:
        if rotatable:
            expires_in = 0
        else:
            raise BuzzAPIException(
                errors.OAUTH_TOKEN_RESPONSE_INVALID,
                "TikTok token response was incomplete.",
                status_code=error_status,
            )
    if refresh_expires_raw is None:
        if initial_grant:
            raise BuzzAPIException(
                errors.OAUTH_TOKEN_RESPONSE_INVALID,
                "TikTok token response was incomplete.",
                status_code=error_status,
            )
    elif refresh_expires_in is None and not rotatable:
        raise BuzzAPIException(
            errors.OAUTH_TOKEN_RESPONSE_INVALID,
            "TikTok token response was incomplete.",
            status_code=error_status,
        )

    # Initial-grant scope enforcement runs in exchange_code after parsing so the
    # caller can check which org owns this open_id before revoking anything.
    # Refreshes that narrow the grant return the rotated bundle so the caller
    # persists it.
    return TiktokTokenBundle(
        access_token=access,
        refresh_token=refresh_token,
        open_id=open_id,
        scope=scope,
        expires_in=expires_in,
        refresh_expires_in=refresh_expires_in,
    )


def expiry_from_now(seconds: int) -> datetime:
    return datetime.now(timezone.utc) + timedelta(seconds=max(seconds, 0))


_default_client = HttpTikTokClient()


def get_tiktok_client() -> TikTokClient:
    return _default_client


async def close_tiktok_client() -> None:
    await _default_client.aclose()
