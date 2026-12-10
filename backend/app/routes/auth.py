"""Auth routes — ``/api/auth/*`` (buzz-ops engineering/architecture.md §5.1).

Covers the org Instagram OAuth handshake plus the shared session surface
(``/refresh``, ``/logout``, ``/me``). All JSON responses use the standard
``{ data, meta, error }`` envelope; the refresh token rides an httpOnly cookie.
"""

from __future__ import annotations

import logging
import uuid
from urllib.parse import urlsplit

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
)
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import errors
from app.config import settings
from app.constants import TEST_ORG_USER_ID
from app.deps.auth import CurrentAdmin, CurrentBrand, get_current_user, impersonated_by
from app.deps.db import get_db
from app.exceptions import BuzzAPIException
from app.flags import Flag, is_enabled
from app.models.admin_audit_event import AdminAuditEvent
from app.models.enums import OrgUserStatus, PortalRole
from app.models.user import User
from app.response import APIResponse, DataResponse, api_error_response, api_response
from app.schemas.acks import (
    CancelPendingEduEmailResponse,
    InstagramBindStartResponse,
    InstagramDeauthorizeResponse,
    OkResponse,
    ResendVerificationResponse,
    RotateEduEmailResponse,
    TiktokBindStartResponse,
    VerifyEmailResponse,
)
from app.schemas.auth import (
    DevLoginRequest,
    InstagramCallbackRequest,
    RefreshResponse,
    TestOrgLoginRequest,
    TiktokCallbackRequest,
    TiktokCallbackResponse,
    TokenResponse,
    UserResponse,
)
from app.schemas.onboarding import (
    AdminLoginRequest,
    BrandChangePasswordRequest,
    BrandLoginRequest,
    BrandSetPasswordRequest,
    CancelPendingEduEmailRequest,
    ForgotPasswordRequest,
    OrgConnectRedeemRequest,
    PublicResendVerificationRequest,
    ResendVerificationRequest,
    ResetPasswordRequest,
    RotateEduEmailRequest,
    VerifyEmailRequest,
)
from app.security import jwt
from app.security.rate_limit import enforce_account_limit, rate_limited
from app.security.session import bump_token_version, commit_revocation
from app.security.signed_request import SignedRequestError, parse_signed_request
from app.security.view_as import clear_view_as_cookie, rebind_view_as_cookie
from app.services.admin_auth import login_admin
from app.services.auth import (
    StaleRefreshToken,
    build_user_response,
    handle_instagram_callback,
    issue_token_pair,
    revoke_instagram_authorization,
)
from app.services.brand_auth import change_brand_password, login_brand, set_brand_password
from app.services.brands import _require_brand
from app.services.email import (
    KIND_PASSWORD_CHANGED,
    build_idempotency_key,
    send_brand_password_changed_email,
)
from app.services.email_tasks import schedule_email
from app.services.instagram import InstagramClient, get_instagram_client
from app.services.onboarding import (
    cancel_pending_edu_email,
    resend_verification_email,
    resend_verification_from_token,
    resend_verification_public,
    rotate_edu_email,
    verify_email,
)
from app.services.org_connect import org_may_connect_instagram
from app.services.password_reset import request_password_reset, reset_password
from app.services.test_org_session import (
    TEST_ORG_SESSION_SECONDS,
    get_test_org_session,
    require_test_org_fixture,
    set_test_org_session,
    validate_test_org_session,
)
from app.services.tiktok import TikTokClient, get_tiktok_client
from app.services.tiktok_connection import tiktok_bind_start, tiktok_callback
from app.timeutils import utcnow

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])


def _set_refresh_cookie(response: Response, token: str, *, max_age: int | None = None) -> None:
    response.set_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        value=token,
        max_age=max_age if max_age is not None else settings.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60,
        httponly=True,
        secure=settings.REFRESH_COOKIE_SECURE,
        samesite=settings.REFRESH_COOKIE_SAMESITE,
        path=settings.REFRESH_COOKIE_PATH,
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        httponly=True,
        secure=settings.REFRESH_COOKIE_SECURE,
        samesite=settings.REFRESH_COOKIE_SAMESITE,
        path=settings.REFRESH_COOKIE_PATH,
    )


def _set_state_cookie(response: Response, state: str) -> None:
    response.set_cookie(
        key=settings.OAUTH_STATE_COOKIE_NAME,
        value=state,
        max_age=settings.OAUTH_STATE_TTL_MINUTES * 60,
        httponly=True,
        secure=settings.REFRESH_COOKIE_SECURE,
        samesite=settings.REFRESH_COOKIE_SAMESITE,
        path=settings.REFRESH_COOKIE_PATH,
    )


def _clear_state_cookie(response: Response) -> None:
    response.delete_cookie(
        key=settings.OAUTH_STATE_COOKIE_NAME,
        httponly=True,
        secure=settings.REFRESH_COOKIE_SECURE,
        samesite=settings.REFRESH_COOKIE_SAMESITE,
        path=settings.REFRESH_COOKIE_PATH,
    )


def _set_tiktok_state_cookie(response: Response, state: str) -> None:
    response.set_cookie(
        key=settings.TIKTOK_OAUTH_STATE_COOKIE_NAME,
        value=state,
        max_age=settings.OAUTH_STATE_TTL_MINUTES * 60,
        httponly=True,
        secure=settings.REFRESH_COOKIE_SECURE,
        samesite=settings.REFRESH_COOKIE_SAMESITE,
        path=settings.REFRESH_COOKIE_PATH,
    )


def _clear_tiktok_state_cookie(response: Response) -> None:
    response.delete_cookie(
        key=settings.TIKTOK_OAUTH_STATE_COOKIE_NAME,
        httponly=True,
        secure=settings.REFRESH_COOKIE_SECURE,
        samesite=settings.REFRESH_COOKIE_SAMESITE,
        path=settings.REFRESH_COOKIE_PATH,
    )


@router.get("/instagram/login")
async def instagram_login(
    ig: InstagramClient = Depends(get_instagram_client),
    next_path: str | None = Query(default=None, alias="next"),
    prefill: str | None = Query(default=None, max_length=256, pattern=r"^[A-Za-z0-9_-]+$"),
) -> RedirectResponse:
    """Redirect (302) to the Instagram OAuth authorize URL (§3.4 Phase 1).

    For Connect-after-Approve, use ``POST /api/auth/instagram/bind-start`` first
    (authenticated) which returns an authorize URL with bind state.
    """

    state = jwt.create_oauth_state_token(next_path=next_path, prefill=prefill)
    redirect = RedirectResponse(ig.build_authorize_url(state), status_code=302)
    _set_state_cookie(redirect, state)
    return redirect


@router.post("/instagram/bind-start", response_model=DataResponse[InstagramBindStartResponse])
async def instagram_bind_start(
    response: Response,
    user: User = Depends(get_current_user),
    ig: InstagramClient = Depends(get_instagram_client),
    next_path: str | None = Query(default=None, alias="next"),
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Mint OAuth state with bind claim for any org that must connect Instagram.

    Two cohorts may bind: an active org whose approved account switch released
    its credentials, and an unbound org still awaiting approval that never
    connected Instagram. A bind never activates the latter — ``approve_org``
    stays the only path to ``active``.
    """

    if get_test_org_session(user) is not None:
        raise BuzzAPIException(
            errors.FORBIDDEN,
            "Sign in normally before connecting Instagram.",
            status_code=403,
        )
    if user.portal_role != PortalRole.ORG.value or not await org_may_connect_instagram(db, user):
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Only organizations waiting to connect Instagram can start a bind login.",
            status_code=400,
        )
    state = jwt.create_oauth_state_token(bind_user_id=user.id, next_path=next_path)
    _set_state_cookie(response, state)
    return api_response(
        data=InstagramBindStartResponse(authorize_url=ig.build_authorize_url(state))
    )


@router.post("/tiktok/bind-start", response_model=DataResponse[TiktokBindStartResponse])
async def tiktok_bind_start_route(
    response: Response,
    user: User = Depends(get_current_user),
    tt: TikTokClient = Depends(get_tiktok_client),
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Mint TikTok OAuth state for the signed-in active org (profile link only)."""

    if not is_enabled(Flag.TIKTOK_IDENTITY):
        raise HTTPException(status_code=404, detail="Not found.")
    state = await tiktok_bind_start(db, user)
    _set_tiktok_state_cookie(response, state)
    authorize_url = tt.build_authorize_url(state)
    return api_response(data=TiktokBindStartResponse(authorize_url=authorize_url))


@router.post(
    "/tiktok/callback",
    response_model=DataResponse[TiktokCallbackResponse],
    dependencies=[Depends(rate_limited("tiktok_callback", limit=20, window=60))],
)
async def tiktok_callback_route(
    payload: TiktokCallbackRequest,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    tt: TikTokClient = Depends(get_tiktok_client),
) -> APIResponse | JSONResponse:
    """Complete TikTok profile bind for the authenticated org (no session mint)."""

    if not is_enabled(Flag.TIKTOK_IDENTITY):
        raise HTTPException(status_code=404, detail="Not found.")
    cookie_state = request.cookies.get(settings.TIKTOK_OAUTH_STATE_COOKIE_NAME)
    state_ok = bool(cookie_state) and cookie_state == payload.state
    bind_user_id: uuid.UUID | None = None
    bind_org_id: uuid.UUID | None = None
    state_jti: str | None = None
    if state_ok:
        try:
            state_payload = jwt.decode_token(
                payload.state, expected_type=jwt.TIKTOK_OAUTH_STATE_TOKEN_TYPE
            )
            state_jti = state_payload.jti
            if state_payload.bind:
                bind_user_id = uuid.UUID(state_payload.bind)
            if state_payload.bind_org:
                bind_org_id = uuid.UUID(state_payload.bind_org)
        except (jwt.TokenError, ValueError):
            state_ok = False
            bind_user_id = None
            bind_org_id = None
            state_jti = None
    if not state_ok or bind_user_id is None or bind_org_id is None or not state_jti:
        raise BuzzAPIException(
            code=errors.OAUTH_STATE_INVALID,
            message="Invalid or expired OAuth state.",
            status_code=401,
        )

    try:
        mode, open_id = await tiktok_callback(
            db,
            user,
            tt,
            code=payload.code,
            bind_user_id=bind_user_id,
            bind_org_id=bind_org_id,
            state_jti=state_jti,
        )
    except BuzzAPIException as exc:
        body = api_error_response(code=exc.code, message=exc.message, details=exc.details)
        failure = JSONResponse(status_code=exc.status_code, content=body.model_dump())
        # Drop the one-time state cookie even on failure; the digest already
        # blocks replay, and leaving it set only confuses the next attempt.
        _clear_tiktok_state_cookie(failure)
        return failure

    _clear_tiktok_state_cookie(response)
    return api_response(data=TiktokCallbackResponse(mode=mode, open_id=open_id))


@router.post(
    "/instagram/callback",
    response_model=DataResponse[TokenResponse],
    dependencies=[Depends(rate_limited("ig_callback", limit=20, window=60))],
)
async def instagram_callback(
    payload: InstagramCallbackRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
    ig: InstagramClient = Depends(get_instagram_client),
) -> APIResponse:
    """Exchange the OAuth code, upsert the org user, issue Buzz tokens."""

    # Bind the state to this browser: the cookie set at /login must be present
    # and exactly match the submitted state, AND the state must verify (sig +
    # type + not expired). Either failure → 401, never partially trusting one.
    cookie_state = request.cookies.get(settings.OAUTH_STATE_COOKIE_NAME)
    state_ok = bool(cookie_state) and cookie_state == payload.state
    bind_user_id: uuid.UUID | None = None
    oauth_next: str | None = None
    oauth_prefill: str | None = None
    if state_ok:
        try:
            state_payload = jwt.decode_token(
                payload.state, expected_type=jwt.OAUTH_STATE_TOKEN_TYPE
            )
            oauth_next = jwt.allowlisted_oauth_next(state_payload.next)
            oauth_prefill = state_payload.prefill
            if state_payload.bind:
                try:
                    bind_user_id = uuid.UUID(state_payload.bind)
                except ValueError:
                    bind_user_id = None
        except jwt.TokenError:
            state_ok = False
    if not state_ok:
        _clear_state_cookie(response)
        raise BuzzAPIException(
            code=errors.OAUTH_STATE_INVALID,
            message="Invalid or expired OAuth state.",
            status_code=401,
        )
    _clear_state_cookie(response)

    user = await handle_instagram_callback(db, ig, payload.code, bind_user_id=bind_user_id)
    # Don't mint fresh credentials for a terminally-denied account — symmetric
    # with the refresh boundary. New users are pending_org_profile, so signup
    # is unaffected. Distinct code so the SPA can land on /onboarding/denied.
    if user.status == OrgUserStatus.DENIED.value:
        raise BuzzAPIException(
            code=errors.ACCOUNT_DENIED,
            message="This organization's application was not approved.",
            status_code=403,
        )
    if user.status == OrgUserStatus.ERASED.value:
        raise BuzzAPIException(
            code=errors.ACCOUNT_DENIED,
            message="This account has been deleted.",
            status_code=403,
        )
    access, refresh = await issue_token_pair(db, user)
    _set_refresh_cookie(response, refresh)
    _clear_tiktok_state_cookie(response)
    return api_response(
        data=TokenResponse(
            access_token=access,
            user=await build_user_response(db, user),
            next=oauth_next,
            prefill=oauth_prefill,
        )
    )


@router.post(
    "/instagram/deauthorize",
    response_model=DataResponse[InstagramDeauthorizeResponse],
    dependencies=[Depends(rate_limited("ig_deauth", limit=60, window=60))],
)
async def instagram_deauthorize(
    signed_request: str = Form(default=""),
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Meta deauthorize webhook (public, unauthenticated, HMAC-verified).

    Meta POSTs ``signed_request`` (application/x-www-form-urlencoded) when a
    user removes our app from their Instagram. We verify the signature with
    ``INSTAGRAM_CLIENT_SECRET`` and, if the payload's ``user_id`` matches a
    known org user (Graph ``/me.id`` or token-exchange id), drop their token
    and bump ``token_version`` to kill any live sessions. Unknown ids return
    a distinct acknowledged-noop (HTTP 200, ``revoked: false``) so operators
    can detect mismatches without Meta retry storms. The user row itself is
    preserved — account deletion is a separate flow (see ``/data-deletion``).
    """

    if not signed_request:
        raise BuzzAPIException(
            code=errors.VALIDATION_ERROR,
            message="Missing signed_request.",
            status_code=400,
        )
    try:
        payload = parse_signed_request(signed_request, settings.INSTAGRAM_CLIENT_SECRET)
    except SignedRequestError as exc:
        raise BuzzAPIException(
            code=errors.UNAUTHORIZED,
            message="Invalid signed_request.",
            status_code=401,
        ) from exc

    user_id = payload.get("user_id")
    if not user_id:
        return api_response(
            data=InstagramDeauthorizeResponse(revoked=False, reason="missing_user_id")
        )

    revoked = await revoke_instagram_authorization(db, str(user_id))
    if not revoked:
        logger.warning(
            "instagram deauthorize: no user matched Meta user_id=%s",
            user_id,
        )
        return api_response(data=InstagramDeauthorizeResponse(revoked=False, reason="unknown_user"))
    return api_response(data=InstagramDeauthorizeResponse(revoked=True))


@router.post(
    "/refresh",
    response_model=DataResponse[RefreshResponse],
    dependencies=[Depends(rate_limited("refresh", limit=60, window=60))],
)
async def refresh(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> APIResponse | JSONResponse:
    """Issue a new access token from the refresh cookie; rotate the cookie.

    Successful refresh bumps ``token_version`` and mints a new pair.
    Concurrent refreshes with the same cookie are compare-and-swap: one 200,
    the loser 401s without bumping so it cannot revoke the winner
    (auth.refresh-rotation-not-compare-and-swap).

    Cookie-clear policy on 401 (load-bearing under concurrent refresh/login):

    - Missing cookie → do **not** clear. A ``Max-Age=0`` can race a concurrent
      login ``Set-Cookie`` and wipe the new session.
    - ``ver`` mismatch (superseded rotation) → do **not** clear. Two in-flight
      refreshes with the same cookie (common across a full page navigation:
      the old document's HTTP may still complete after the new document's
      bootstrap refresh) leave the winner's cookie intact only if the loser
      does not emit ``Max-Age=0``. Logout / deny still revoke via version bump
      and clear on their own endpoints.
    - Garbage / expired / unknown user / denied → clear (credential is dead).
    """

    def _unauthorized(message: str, *, clear_cookie: bool) -> JSONResponse:
        body = api_error_response(code=errors.UNAUTHORIZED, message=message)
        resp = JSONResponse(status_code=401, content=body.model_dump())
        if clear_cookie:
            _clear_refresh_cookie(resp)
            # The intent is bound to this admin session. A dead refresh
            # credential must not leave View as remintable.
            clear_view_as_cookie(resp)
        return resp

    cookie = request.cookies.get(settings.REFRESH_COOKIE_NAME)
    if not cookie:
        return _unauthorized("Missing refresh token.", clear_cookie=False)
    try:
        payload = jwt.decode_token(cookie, expected_type=jwt.REFRESH_TOKEN_TYPE)
    except jwt.TokenError:
        return _unauthorized("Invalid or expired refresh token.", clear_cookie=True)

    try:
        user_id = uuid.UUID(payload.sub)
    except ValueError:
        return _unauthorized("Invalid refresh token.", clear_cookie=True)

    user = await db.get(User, user_id)
    if user is None:
        return _unauthorized("User no longer exists.", clear_cookie=True)

    # Cut off terminal accounts at the refresh boundary (defense-in-depth).
    # Onboarding states (pending_*) are intentionally allowed — those users
    # are non-active but still need a live session to finish onboarding.
    if user.status in (OrgUserStatus.DENIED.value, OrgUserStatus.ERASED.value):
        return _unauthorized(
            "This account can no longer refresh its session.",
            clear_cookie=True,
        )

    # Revocation: a refresh token is only valid while its `ver` matches the
    # user's current token_version. Logout / admin-deny / prior login-or-refresh
    # bump the version, invalidating every outstanding refresh token (§11.1).
    # Tokens minted before this field existed carry no `ver`; treat that as 0.
    # Do not clear the cookie here — see docstring (concurrent rotation race).
    if (payload.ver or 0) != (user.token_version or 0):
        logger.info(
            "refresh token version mismatch user=%s token_ver=%s row_ver=%s",
            user.id,
            payload.ver or 0,
            user.token_version or 0,
        )
        return _unauthorized(
            "This session has been revoked. Please sign in again.",
            clear_cookie=False,
        )

    # expected_version is load-bearing: omitting it reopens dual-200 rotation.
    if payload.test_org is not None:
        try:
            await validate_test_org_session(db, user, payload.test_org)
        except BuzzAPIException:
            return _unauthorized("Test organization session has ended.", clear_cookie=True)
    set_test_org_session(user, payload.test_org)
    previous_version = payload.ver or 0
    try:
        access, new_refresh = await issue_token_pair(
            db, user, expected_version=previous_version, test_org=payload.test_org
        )
    except StaleRefreshToken:
        return _unauthorized(
            "This session has been revoked. Please sign in again.",
            clear_cookie=False,
        )
    except BuzzAPIException as exc:
        if exc.status_code == 401:
            return _unauthorized(exc.message, clear_cookie=True)
        raise
    _set_refresh_cookie(
        response,
        new_refresh,
        max_age=(
            max(0, payload.test_org.expires_at - int(utcnow().timestamp()))
            if payload.test_org is not None
            else None
        ),
    )
    if user.portal_role == PortalRole.ADMIN.value:
        rebind_view_as_cookie(
            request,
            response,
            admin_id=str(user.id),
            previous_version=previous_version,
            new_version=user.token_version or 0,
        )
    # Return user in the same response as the mint so the SPA bootstrap can
    # skip a follow-up /me. That /me was the mint-then-read race window in
    # buzz-ops engineering/gaps/archive/auth.ci-session-restore-flake.md — same
    # UserResponse fields as
    # /me, same transaction, so token_version can't drift between them.
    return api_response(
        data=RefreshResponse(access_token=access, user=await build_user_response(db, user))
    )


@router.post("/view-as/end", response_model=DataResponse[OkResponse])
async def end_view_as(request: Request, response: Response) -> APIResponse:
    """Drop the View-as intent cookie without touching the admin refresh cookie.

    Exit cannot clear an httpOnly cookie from script. SameSite=Lax keeps a
    cross-site POST from sending the cookie. Idempotent when it is already gone.
    """

    if settings.VIEW_AS_COOKIE_NAME in request.cookies:
        clear_view_as_cookie(response)
        logger.info("view-as end")
    return api_response(data=OkResponse())


@router.post("/logout", response_model=DataResponse[OkResponse])
async def logout(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Log out: revoke outstanding sessions when the caller is known, clear cookie.

    Prefer a valid Bearer access token (signature + type + exp; ``ver`` need not
    match so a just-revoked access can still identify the user). Else use a
    decodable refresh cookie. Bumping ``token_version`` invalidates every access
    and refresh token the user holds.

    Impersonation access tokens (``imp`` claim) must not bump the *target*
    ``sub`` — that would kick the real user. Cookie is cleared only when a bump
    succeeded or the request actually carried the refresh cookie (avoids
    cookieless cross-site POSTs blanking an unrelated session cookie jar).
    """

    bumped = False
    had_refresh_cookie = settings.REFRESH_COOKIE_NAME in request.cookies
    had_view_as_cookie = settings.VIEW_AS_COOKIE_NAME in request.cookies

    authorization = request.headers.get("Authorization")
    if authorization and authorization.startswith("Bearer "):
        token = authorization[len("Bearer ") :].strip()
        try:
            payload = jwt.decode_token(token, expected_type=jwt.ACCESS_TOKEN_TYPE)
            if not payload.imp:
                user = await db.get(User, uuid.UUID(payload.sub))
                if user is not None:
                    bump_token_version(user)
                    await db.flush()
                    bumped = True
        except (jwt.TokenError, ValueError):
            pass

    if not bumped and had_refresh_cookie:
        cookie = request.cookies.get(settings.REFRESH_COOKIE_NAME)
        if cookie:
            try:
                payload = jwt.decode_token(cookie, expected_type=jwt.REFRESH_TOKEN_TYPE)
                user = await db.get(User, uuid.UUID(payload.sub))
                if user is not None:
                    bump_token_version(user)
                    await db.flush()
                    bumped = True
            except (jwt.TokenError, ValueError):
                pass  # nothing valid to revoke; still clear cookie below

    if bumped:
        await commit_revocation(db)
    if bumped or had_refresh_cookie:
        _clear_refresh_cookie(response)
        _clear_tiktok_state_cookie(response)
    # Same browser jar as the admin session. Clear only when this request
    # actually carried a session cookie, matching the refresh-cookie rule so a
    # cookieless cross-site POST cannot blank someone else's View as.
    if had_view_as_cookie and (bumped or had_refresh_cookie):
        clear_view_as_cookie(response)
    return api_response(data=OkResponse())


@router.get("/me", response_model=DataResponse[UserResponse])
async def me(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> APIResponse:
    """Return the current user (no status gate; onboarding pages call this)."""

    return api_response(data=await build_user_response(db, user))


@router.post(
    "/dev-login",
    response_model=DataResponse[TokenResponse],
    dependencies=[Depends(rate_limited("dev_login", limit=20, window=60))],
)
async def dev_login(
    payload: DevLoginRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Dev-only shortcut to mint a real session without the Instagram flow.

    Local dev has no Meta credentials and the SPA has no login UI yet (Stage 6),
    so the Stage 4 vertical slice needs a way to obtain a token. This issues the
    same token pair + refresh cookie as the real flow, but only when
    ``ENVIRONMENT == "development"`` — outside dev it 404s (invisible).
    """

    if settings.ENVIRONMENT != "development":
        raise BuzzAPIException(code=errors.NOT_FOUND, message="Not found.", status_code=404)

    if payload.user_id is not None:
        user = await db.get(User, payload.user_id)
    elif payload.instagram_user_id is not None:
        user = await db.scalar(
            select(User).where(User.instagram_user_id == payload.instagram_user_id)
        )
    else:
        # Prefer an active org that has an IG token — that's the seed_dev default
        # used by local DX and Playwright. ``upsert_test_accounts`` also inserts
        # an active but tokenless org (View-as only); it must not win the default
        # session via created_at ordering. The seed writes every user in one
        # transaction, so created_at ties are normal; the id tiebreaker keeps
        # the default session stable (E2E tests assume the seeded active org).
        user = await db.scalar(
            select(User)
            .where(
                User.portal_role == PortalRole.ORG.value,
                User.status == OrgUserStatus.ACTIVE.value,
                User.instagram_access_token.isnot(None),
            )
            .order_by(User.created_at.asc(), User.id.asc())
        )
        if user is None:
            user = await db.scalar(
                select(User)
                .where(
                    User.portal_role == PortalRole.ORG.value,
                    User.status == OrgUserStatus.ACTIVE.value,
                )
                .order_by(User.created_at.asc(), User.id.asc())
            )

    if user is None:
        raise BuzzAPIException(code=errors.NOT_FOUND, message="No matching user.", status_code=404)

    access, refresh = await issue_token_pair(db, user)
    _set_refresh_cookie(response, refresh)
    _clear_tiktok_state_cookie(response)
    return api_response(
        data=TokenResponse(access_token=access, user=await build_user_response(db, user))
    )


# ── Org onboarding (Stage 7) ────────────────────────────────────────────────


@router.post(
    "/verify-email",
    response_model=DataResponse[VerifyEmailResponse],
    dependencies=[Depends(rate_limited("verify_email", limit=20, window=60))],
)
async def verify_email_endpoint(
    payload: VerifyEmailRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Consume a one-time .edu verification token (rate-limited: token guessing).

    Onboarding success mints a session (apply-first has no prior IG cookie).
    Rotate success keeps the existing session and returns status only.
    """
    result = await verify_email(db, payload.token)
    if result.get("session_minted"):
        user = result["user"]
        access, refresh = await issue_token_pair(db, user)
        _set_refresh_cookie(response, refresh)
        _clear_tiktok_state_cookie(response)
        ur = await build_user_response(db, user)
        return api_response(
            data=VerifyEmailResponse(
                status=user.status,
                access_token=access,
                token_type="bearer",
                user=ur.model_dump(mode="json"),
            )
        )
    return api_response(data=VerifyEmailResponse(status=result["status"]))


@router.post(
    "/verify-email/resend-public",
    response_model=DataResponse[ResendVerificationResponse],
    dependencies=[Depends(rate_limited("verify_resend_public", limit=3, window=60))],
)
async def resend_verification_public_endpoint(
    background_tasks: BackgroundTasks,
    payload: PublicResendVerificationRequest,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Public resend after apply (no session). Enumerate-safe: always 200-shaped."""
    result = await resend_verification_public(
        db, payload.edu_email, background_tasks=background_tasks
    )
    return api_response(data=ResendVerificationResponse.model_validate(result))


@router.post(
    "/verify-email/resend-from-token",
    response_model=DataResponse[ResendVerificationResponse],
    dependencies=[Depends(rate_limited("verify_resend_from_token", limit=3, window=60))],
)
async def resend_verification_from_token_endpoint(
    background_tasks: BackgroundTasks,
    payload: VerifyEmailRequest,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Sessionless resend using the unused/expired token from the email link."""
    result = await resend_verification_from_token(
        db, payload.token, background_tasks=background_tasks
    )
    return api_response(data=ResendVerificationResponse.model_validate(result))


@router.post(
    "/org-connect/redeem",
    response_model=DataResponse[TokenResponse],
    dependencies=[Depends(rate_limited("org_connect_redeem", limit=10, window=60))],
)
async def redeem_org_connect_endpoint(
    payload: OrgConnectRedeemRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Redeem approval connect-email token → session → connect page."""
    from app.services.org_connect import redeem_org_connect_token

    user = await redeem_org_connect_token(db, payload.token)
    access, refresh = await issue_token_pair(db, user)
    _set_refresh_cookie(response, refresh)
    _clear_tiktok_state_cookie(response)
    return api_response(
        data=TokenResponse(access_token=access, user=await build_user_response(db, user))
    )


@router.post(
    "/verify-email/resend",
    response_model=DataResponse[ResendVerificationResponse],
    dependencies=[Depends(rate_limited("verify_resend", limit=3, window=60))],
)
async def resend_verification_endpoint(
    background_tasks: BackgroundTasks,
    _payload: ResendVerificationRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Re-send the .edu verification email (rate-limited, auth required)."""
    result = await resend_verification_email(db, user, background_tasks=background_tasks)
    return api_response(data=ResendVerificationResponse.model_validate(result))


@router.post(
    "/verify-email/rotate",
    response_model=DataResponse[RotateEduEmailResponse],
    dependencies=[Depends(rate_limited("verify_rotate", limit=5, window=60))],
)
async def rotate_edu_email_endpoint(
    background_tasks: BackgroundTasks,
    payload: RotateEduEmailRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Start a pending-swap .edu rotate (approved orgs only; awaiting approval is locked)."""
    result = await rotate_edu_email(db, user, payload.edu_email, background_tasks=background_tasks)
    return api_response(data=RotateEduEmailResponse.model_validate(result))


@router.post(
    "/verify-email/cancel",
    response_model=DataResponse[CancelPendingEduEmailResponse],
    dependencies=[Depends(rate_limited("verify_cancel", limit=10, window=60))],
)
async def cancel_pending_edu_email_endpoint(
    _payload: CancelPendingEduEmailRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Cancel a pending-swap .edu rotate (clear latch + unused tokens)."""
    result = await cancel_pending_edu_email(db, user)
    return api_response(data=CancelPendingEduEmailResponse.model_validate(result))


# ── Brand auth (Stage 7) ────────────────────────────────────────────────────


@router.post("/brand/set-password", response_model=DataResponse[TokenResponse])
async def brand_set_password(
    payload: BrandSetPasswordRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Consume a brand invite token, set the password, and start a session.

    Returns the same ``TokenResponse`` as login so the SPA lands the brand in
    their portal without a separate login step.
    """
    user, user_resp = await set_brand_password(db, payload.token, payload.password)
    access, refresh = await issue_token_pair(db, user)
    _set_refresh_cookie(response, refresh)
    _clear_tiktok_state_cookie(response)
    return api_response(data=TokenResponse(access_token=access, user=user_resp))


@router.post(
    "/brand/login",
    response_model=DataResponse[TokenResponse],
    dependencies=[Depends(rate_limited("brand_login", limit=10, window=60))],
)
async def brand_login(
    payload: BrandLoginRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Brand email + password login. Issues JWT tokens on success.

    Rate-limited per-IP (decorator) and per-account (below) — the per-account cap
    runs *before* the bcrypt verify so credential-stuffing across rotating IPs
    can't burn CPU. The cap is generous so a third party can't easily lock out a
    brand by hammering its email.
    """
    enforce_account_limit("brand_login", payload.email.strip().lower(), limit=20, window=300)
    user, user_resp = await login_brand(db, payload.email, payload.password)
    access, refresh = await issue_token_pair(db, user)
    _set_refresh_cookie(response, refresh)
    _clear_tiktok_state_cookie(response)
    return api_response(data=TokenResponse(access_token=access, user=user_resp))


@router.post(
    "/brand/forgot-password",
    response_model=DataResponse[OkResponse],
    dependencies=[Depends(rate_limited("brand_forgot", limit=5, window=60))],
)
async def brand_forgot_password(
    background_tasks: BackgroundTasks,
    payload: ForgotPasswordRequest,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Enumerate-safe brand password-reset request."""
    enforce_account_limit("brand_forgot", payload.email.strip().lower(), limit=5, window=300)
    result = await request_password_reset(
        db, email=payload.email, background_tasks=background_tasks
    )
    return api_response(data=OkResponse.model_validate(result))


@router.post(
    "/brand/reset-password",
    response_model=DataResponse[OkResponse],
    dependencies=[Depends(rate_limited("brand_reset", limit=10, window=60))],
)
async def brand_reset_password(
    payload: ResetPasswordRequest,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Consume a brand password-reset token and set a new password."""
    result = await reset_password(db, token=payload.token, password=payload.password)
    return api_response(data=OkResponse.model_validate(result))


@router.post(
    "/brand/change-password",
    response_model=DataResponse[TokenResponse],
    dependencies=[Depends(rate_limited("brand_change_pw", limit=5, window=60))],
)
async def brand_change_password(
    background_tasks: BackgroundTasks,
    payload: BrandChangePasswordRequest,
    response: Response,
    user: CurrentBrand,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Change the signed-in brand's password and keep this session.

    Per-IP limit is the route dependency. Per-account limit, the current
    password check, and the View-as refusal live in ``change_brand_password``.
    ``issue_token_pair`` bumps ``token_version`` (other sessions die) and
    commits before the notice email.
    """
    brand = await _require_brand(db, user)
    await change_brand_password(
        db,
        user,
        current_password=payload.current_password,
        new_password=payload.new_password,
    )
    access, refresh = await issue_token_pair(db, user)
    _set_refresh_cookie(response, refresh)
    _clear_tiktok_state_cookie(response)
    email_queued = await schedule_email(
        background_tasks,
        send_brand_password_changed_email,
        brand.company_email,
        idempotency_key=build_idempotency_key(
            KIND_PASSWORD_CHANGED, user.id, user.token_version or 0
        ),
    )
    logger.info(
        "brand_password_changed user_id=%s email_queued=%s",
        user.id,
        email_queued,
    )
    user_resp = UserResponse(
        id=user.id,
        portal_role=user.portal_role,
        status=user.status,
        instagram_username=user.instagram_username,
        email=brand.company_email,
    )
    return api_response(data=TokenResponse(access_token=access, user=user_resp))


# ── Admin auth ──────────────────────────────────────────────────────────────


@router.post(
    "/admin/test-org-login",
    response_model=DataResponse[TokenResponse],
    dependencies=[Depends(rate_limited("test_org_login", limit=5, window=60))],
)
async def start_test_org_session(
    _payload: TestOrgLoginRequest,
    request: Request,
    response: Response,
    admin: CurrentAdmin,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Replace the admin session with a fixed, audited, 15-minute org session."""

    if not is_enabled(Flag.STAGING_TEST_ORG_LOGIN):
        raise BuzzAPIException(errors.NOT_FOUND, "Not found.", status_code=404)
    frontend = urlsplit(settings.FRONTEND_URL)
    expected_origin = f"{frontend.scheme}://{frontend.netloc}"
    if (
        request.headers.get("origin") != expected_origin
        or request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
        != "application/json"
        or request.query_params
        or impersonated_by(admin) is not None
    ):
        raise BuzzAPIException(errors.FORBIDDEN, "Invalid test login request.", status_code=403)
    user = await db.get(User, TEST_ORG_USER_ID, populate_existing=True)
    if user is None:
        raise BuzzAPIException(
            errors.NOT_FOUND, "Test organization is unavailable.", status_code=404
        )
    org = await require_test_org_fixture(db, user, for_login=True)
    scope = jwt.TestOrgSession(
        admin_id=admin.id,
        admin_token_version=admin.token_version or 0,
        expires_at=int(utcnow().timestamp()) + TEST_ORG_SESSION_SECONDS,
    )
    db.add(
        AdminAuditEvent(
            actor_user_id=admin.id,
            action="test_org_login",
            org_id=org.id,
            detail={"user_id": str(user.id), "expires_at": scope.expires_at},
        )
    )
    # issue_token_pair commits both the audit and revocation before issuing tokens.
    access, refresh = await issue_token_pair(db, user, test_org=scope)
    set_test_org_session(user, scope)
    _set_refresh_cookie(
        response, refresh, max_age=max(0, scope.expires_at - int(utcnow().timestamp()))
    )
    clear_view_as_cookie(response)
    _clear_state_cookie(response)
    _clear_tiktok_state_cookie(response)
    response.headers["Cache-Control"] = "no-store"
    return api_response(
        data=TokenResponse(access_token=access, user=await build_user_response(db, user))
    )


@router.post(
    "/admin/login",
    response_model=DataResponse[TokenResponse],
    dependencies=[Depends(rate_limited("admin_login", limit=10, window=60))],
)
async def admin_login(
    payload: AdminLoginRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Admin email + password login — the only admin session entry point.

    Admins have neither an Instagram identity nor an invite flow, so without
    this they are unreachable outside local dev (``dev-login`` 404s off-dev).
    Rate-limited per-IP and per-account like the brand path.
    """
    enforce_account_limit("admin_login", payload.email.strip().lower(), limit=20, window=300)
    user, user_resp = await login_admin(db, payload.email, payload.password)
    access, refresh = await issue_token_pair(db, user)
    _set_refresh_cookie(response, refresh)
    _clear_tiktok_state_cookie(response)
    return api_response(data=TokenResponse(access_token=access, user=user_resp))
