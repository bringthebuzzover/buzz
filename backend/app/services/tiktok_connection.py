"""Org TikTok profile OAuth — bind, callback, disconnect, profile projection."""

from __future__ import annotations

import hashlib
import logging
import uuid
from datetime import datetime, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import errors
from app.exceptions import BuzzAPIException
from app.models.enums import OrgUserStatus
from app.models.org_tiktok_connection import OrgTiktokConnection
from app.models.organization import Organization
from app.models.user import User
from app.schemas.orgs import OrgTiktokProfileResponse
from app.security.session import lock_user
from app.security.token_crypto import TokenDecryptionError, decrypt_token, encrypt_token
from app.services.instagram import canonical_instagram_handle
from app.services.tiktok import (
    EXPECTED_TIKTOK_SCOPES,
    TikTokClient,
    TiktokProfile,
    TiktokRotatedRefreshError,
    TiktokScopeError,
    TiktokTokenBundle,
    expiry_from_now,
    tiktok_configured,
)
from app.services.tiktok_link import (
    access_token_still_valid,
    connection_needs_reconnect,
    get_connection_for_org,
    org_has_active_tiktok_link,
    project_tiktok_profile,
    refresh_token_still_valid,
)

logger = logging.getLogger(__name__)

__all__ = [
    "clear_tiktok_oauth_pending",
    "revoke_tiktok_connection",
    "tiktok_bind_start",
    "tiktok_callback",
    "tiktok_discard_unconfirmed",
    "tiktok_disconnect",
    "tiktok_oauth_state_digest",
    "tiktok_refresh_profile",
    "verify_tiktok_oauth_pending",
]


def tiktok_oauth_state_digest(jti: str) -> str:
    return hashlib.sha256(jti.encode()).hexdigest()


def clear_tiktok_oauth_pending(org: Organization) -> None:
    org.tiktok_oauth_pending_digest = None


def verify_tiktok_oauth_pending(org: Organization, *, jti: str) -> None:
    expected = org.tiktok_oauth_pending_digest
    digest = tiktok_oauth_state_digest(jti)
    if not expected or expected != digest:
        raise BuzzAPIException(
            errors.OAUTH_STATE_INVALID,
            "Invalid or expired OAuth state.",
            status_code=401,
        )


def _reject_view_as(user: User) -> None:
    from app.deps.auth import impersonated_by

    if impersonated_by(user):
        raise BuzzAPIException(
            errors.FORBIDDEN,
            "Exit View as before changing TikTok connection.",
            status_code=403,
        )


async def _lock_active_org_row(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    org_id: uuid.UUID | None = None,
) -> tuple[User, Organization]:
    locked_user = await lock_user(db, user_id)
    if locked_user is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization profile not found.", status_code=404)
    if locked_user.status != OrgUserStatus.ACTIVE.value:
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Only active organizations can manage TikTok.",
            status_code=400,
        )
    stmt = select(Organization).with_for_update().execution_options(populate_existing=True)
    if org_id is not None:
        stmt = stmt.where(Organization.id == org_id, Organization.user_id == locked_user.id)
    else:
        stmt = stmt.where(Organization.user_id == locked_user.id)
    org = await db.scalar(stmt)
    if org is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization profile not found.", status_code=404)
    return locked_user, org


def _store_scopes(scopes: tuple[str, ...] | None) -> str | None:
    if not scopes:
        return None
    return ",".join(scopes)


def _apply_initial_tokens(
    row: OrgTiktokConnection,
    bundle: TiktokTokenBundle,
    *,
    username: str,
    open_id: str,
) -> None:
    row.open_id = open_id
    row.provider_username = canonical_instagram_handle(username) or username
    row.granted_scopes = _store_scopes(bundle.scope)
    row.access_token = encrypt_token(bundle.access_token)
    row.refresh_token = encrypt_token(bundle.refresh_token) if bundle.refresh_token else None
    row.access_token_expires_at = expiry_from_now(bundle.expires_in)
    row.refresh_token_expires_at = (
        expiry_from_now(bundle.refresh_expires_in) if bundle.refresh_expires_in else None
    )
    row.reconnect_required = False


def _decrypt_access_quiet(row: OrgTiktokConnection) -> str | None:
    try:
        return decrypt_token(row.access_token)
    except TokenDecryptionError:
        return None


def _apply_rotated_refresh(row: OrgTiktokConnection, exc: TiktokRotatedRefreshError) -> None:
    row.refresh_token = encrypt_token(exc.rotated_refresh_token)
    if exc.rotated_scope is not None:
        row.granted_scopes = _store_scopes(exc.rotated_scope)
        row.reconnect_required = not EXPECTED_TIKTOK_SCOPES.issubset(exc.rotated_scope)
    if exc.rotated_refresh_expires_in is not None:
        row.refresh_token_expires_at = expiry_from_now(exc.rotated_refresh_expires_in)


def _apply_token_bundle(row: OrgTiktokConnection, bundle: TiktokTokenBundle) -> None:
    # A refresh body that omits ``scope`` did not revoke the stored grant.
    if bundle.scope is not None:
        row.granted_scopes = _store_scopes(bundle.scope)
        row.reconnect_required = not EXPECTED_TIKTOK_SCOPES.issubset(bundle.scope)
    row.access_token = encrypt_token(bundle.access_token)
    # A refresh body that omits ``refresh_token`` leaves the stored one live.
    if bundle.refresh_token:
        row.refresh_token = encrypt_token(bundle.refresh_token)
    row.access_token_expires_at = expiry_from_now(bundle.expires_in)
    # A refresh response may omit ``refresh_expires_in``; keep the stored
    # deadline instead of erasing it, which would force a false reconnect.
    if bundle.refresh_expires_in:
        row.refresh_token_expires_at = expiry_from_now(bundle.refresh_expires_in)


def _apply_profile_snapshot(row: OrgTiktokConnection, profile: TiktokProfile) -> None:
    if profile.username:
        row.provider_username = canonical_instagram_handle(profile.username) or profile.username
    row.avatar_url = profile.avatar_url
    row.display_name = profile.display_name
    row.bio_description = profile.bio_description
    row.profile_deep_link = profile.profile_deep_link
    row.is_verified = profile.is_verified
    row.follower_count = profile.follower_count
    row.following_count = profile.following_count
    row.likes_count = profile.likes_count
    row.video_count = profile.video_count
    row.profile_synced_at = datetime.now(timezone.utc)


async def _obtain_access_token(
    row: OrgTiktokConnection,
    tt: TikTokClient,
    db: AsyncSession,
) -> tuple[str, TiktokTokenBundle | None]:
    """Return a usable access token, refreshing and persisting rotation.

    ``reconnect_required`` is committed before the error is raised: the request
    session rolls back on exceptions, so an uncommitted flag would vanish and
    the org would keep seeing a connected card backed by a dead token.
    """

    access = _decrypt_access_quiet(row)
    if access and access_token_still_valid(row):
        return access, None

    async def _expire() -> None:
        row.reconnect_required = True
        await db.commit()

    refresh_plain: str | None = None
    if row.refresh_token:
        try:
            refresh_plain = decrypt_token(row.refresh_token)
        except TokenDecryptionError:
            refresh_plain = None
    if not refresh_plain or not refresh_token_still_valid(row):
        await _expire()
        raise BuzzAPIException(
            errors.OAUTH_STATE_INVALID,
            "TikTok authorization expired; reconnect TikTok.",
            status_code=401,
        )
    try:
        bundle = await tt.refresh_access_token(refresh_plain)
    except BuzzAPIException as exc:
        # TikTok rotated the token even though the rest of the body was
        # unusable; the one we sent is dead, so keep the new one.
        if isinstance(exc, TiktokRotatedRefreshError):
            _apply_rotated_refresh(row, exc)
            await db.commit()
        # Only a provider rejection means the grant is dead. An unparseable
        # body (OAUTH_TOKEN_RESPONSE_INVALID) or a transient outage must leave
        # the stored tokens usable.
        if exc.code == errors.OAUTH_STATE_INVALID:
            await _expire()
        raise
    if bundle.open_id != row.open_id:
        await _expire()
        raise BuzzAPIException(
            errors.OAUTH_STATE_INVALID,
            "TikTok authorization expired; reconnect TikTok.",
            status_code=401,
        )
    return bundle.access_token, bundle


async def _revoke_quiet(tt: TikTokClient, access_token: str) -> bool:
    """Best-effort revoke for a grant BUZZ is about to discard.

    TikTok already issued tokens for this code, so failing the bind without
    revoking would leave a live grant the user cannot see in BUZZ. Returns
    whether the revoke actually landed so the caller can tell the org to remove
    the app themselves when it did not.
    """

    try:
        return bool(await tt.revoke(access_token))
    except Exception:  # noqa: BLE001 — provider best-effort; the bind still fails
        return False


def _zombie_grant_error(
    code: str,
    message: str,
    *,
    status_code: int = 400,
    details: dict[str, object] | None = None,
) -> BuzzAPIException:
    """A failed connect whose grant is still live at TikTok.

    BUZZ stores nothing, so the org is the only one who can clear it. Always
    say so: a silent zombie grant is one they cannot see and would not think
    to revoke. Callers keep their own code and status so an upstream 401 or 502
    is not flattened into a 400.
    """

    return BuzzAPIException(
        code,
        f"{message} TikTok still lists BUZZ in this account's authorized apps, "
        "so remove it there: open TikTok, go to Settings and privacy → Security "
        "and permissions → Apps and services permissions, find BUZZ, and remove "
        "access. Then try connecting again.",
        status_code=status_code,
        details=details,
    )


async def tiktok_bind_start(db: AsyncSession, user: User) -> str:
    _reject_view_as(user)
    if not tiktok_configured():
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "TikTok connection is not available.",
            status_code=400,
        )
    locked_user, org = await _lock_active_org_row(db, user.id)
    connection = await get_connection_for_org(db, org.id)
    if org_has_active_tiktok_link(connection):
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "Disconnect TikTok before connecting a different account.",
            status_code=409,
        )
    from app.security import jwt

    state = jwt.create_tiktok_oauth_state_token(bind_user_id=locked_user.id, bind_org_id=org.id)
    payload = jwt.decode_token(state, expected_type=jwt.TIKTOK_OAUTH_STATE_TOKEN_TYPE)
    org.tiktok_oauth_pending_digest = tiktok_oauth_state_digest(payload.jti)
    await db.flush()
    return state


async def tiktok_callback(
    db: AsyncSession,
    user: User,
    tt: TikTokClient,
    *,
    code: str,
    bind_user_id: uuid.UUID,
    bind_org_id: uuid.UUID,
    state_jti: str,
) -> tuple[str, str]:
    """Store the TikTok grant and report how it landed.

    Returns ``(mode, open_id)`` where ``mode`` is ``"new"`` for a first link and
    ``"reconnect"`` when an existing row was refreshed. The caller echoes this
    back so the UI can ask the org to confirm a brand-new account.
    """

    _reject_view_as(user)
    if user.id != bind_user_id:
        raise BuzzAPIException(
            errors.OAUTH_STATE_INVALID,
            "OAuth bind does not match the signed-in account.",
            status_code=401,
        )

    locked_user = await lock_user(db, bind_user_id)
    if locked_user is None:
        raise BuzzAPIException(
            errors.OAUTH_STATE_INVALID,
            "OAuth bind does not match the signed-in account.",
            status_code=401,
        )
    if locked_user.status != OrgUserStatus.ACTIVE.value:
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Only active organizations can connect TikTok.",
            status_code=400,
        )

    org = await db.scalar(
        select(Organization)
        .where(Organization.id == bind_org_id, Organization.user_id == locked_user.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if org is None:
        raise BuzzAPIException(
            errors.OAUTH_STATE_INVALID,
            "OAuth bind does not match the active organization.",
            status_code=401,
        )
    verify_tiktok_oauth_pending(org, jti=state_jti)
    clear_tiktok_oauth_pending(org)
    await db.flush()

    existing = await db.scalar(
        select(OrgTiktokConnection).where(OrgTiktokConnection.org_id == org.id).with_for_update()
    )
    if org_has_active_tiktok_link(existing):
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "Disconnect TikTok before connecting a different account.",
            status_code=409,
        )

    try:
        bundle = await tt.exchange_code(code)
    except TiktokScopeError as exc:
        # A partial grant on a brand-new account leaves a live authorization at
        # TikTok that BUZZ will not store, so revoke it. An account already
        # linked to another org is left alone: revoking would kill that org's
        # working connection too.
        taken = await db.scalar(
            select(OrgTiktokConnection.org_id).where(
                OrgTiktokConnection.open_id == exc.bundle.open_id,
                OrgTiktokConnection.org_id != org.id,
            )
        )
        if taken is None:
            revoked = await _revoke_quiet(tt, exc.bundle.access_token)
            if revoked:
                raise
            # The grant is still live at TikTok and BUZZ stores nothing, so the
            # org has to remove it themselves.
            raise _zombie_grant_error(
                exc.code,
                "TikTok approved without all the required permissions, so BUZZ "
                "did not link this account.",
            ) from exc
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "That TikTok account is already linked to another organization.",
            status_code=409,
        )
    taken = await db.scalar(
        select(OrgTiktokConnection.org_id).where(
            OrgTiktokConnection.open_id == bundle.open_id,
            OrgTiktokConnection.org_id != org.id,
        )
    )
    if taken is not None:
        # Never revoke here: TikTok's /revoke/ revokes the app's grant for
        # this open_id across all orgs, which would kill the other org's link.
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "That TikTok account is already linked to another organization.",
            status_code=409,
        )

    if existing is not None and existing.open_id != bundle.open_id:
        if not await _revoke_quiet(tt, bundle.access_token):
            # The grant for the account they just approved is still live at
            # TikTok even though BUZZ keeps the old link.
            raise _zombie_grant_error(
                errors.VALIDATION_ERROR,
                "Reconnect TikTok with the same account that was linked before, "
                "so BUZZ kept the old link.",
                status_code=409,
            )
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "Reconnect TikTok with the same account that was linked before.",
            status_code=409,
        )

    try:
        profile = await tt.fetch_profile(bundle.access_token, bundle.open_id)
    except BuzzAPIException as exc:
        # Tokens exist at TikTok even though the profile call failed. Revoke
        # them so the failed connect leaves no live grant.
        if not await _revoke_quiet(tt, bundle.access_token):
            # Keep the original code and status: a 401 means TikTok already
            # refused the token, so "BUZZ is still authorized" would be a claim
            # we cannot back up. Only say it when a live grant is plausible.
            logger.warning(
                "tiktok callback: profile fetch failed and revoke did not land code=%s",
                exc.code,
            )
            if exc.code == errors.OAUTH_STATE_INVALID:
                raise
            raise _zombie_grant_error(
                exc.code,
                "BUZZ could not finish connecting TikTok.",
                status_code=exc.status_code,
                details=exc.details,
            ) from exc
        raise
    was_new = existing is None
    try:
        async with db.begin_nested():
            if existing is None:
                existing = OrgTiktokConnection(
                    org_id=org.id, open_id=bundle.open_id, access_token=""
                )
                db.add(existing)
            _apply_initial_tokens(
                existing, bundle, username=profile.username or "", open_id=bundle.open_id
            )
            _apply_profile_snapshot(existing, profile)
            await db.flush()
    except Exception as exc:
        if isinstance(exc, IntegrityError) and "uq_org_tiktok_connections_open_id" in str(exc):
            # Another org won the race to bind this open_id; do not revoke their grant.
            raise BuzzAPIException(
                errors.VALIDATION_ERROR,
                "That TikTok account is already linked to another organization.",
                status_code=409,
            ) from exc
        # TikTok already issued this grant. If BUZZ cannot store it, revoke it
        # so the user is not left with a live authorization we cannot see.
        logger.exception("tiktok callback: could not store the connection")
        if not await _revoke_quiet(tt, bundle.access_token):
            raise _zombie_grant_error(
                errors.HTTP_ERROR,
                "BUZZ could not save the TikTok connection.",
                status_code=500,
            ) from exc
        raise

    return ("new" if was_new else "reconnect"), bundle.open_id


async def revoke_tiktok_connection(row: OrgTiktokConnection, tt: TikTokClient) -> bool:
    """Best-effort provider revoke for a connection about to be deleted.

    TikTok's ``/revoke/`` endpoint requires an ``access_token``, not a
    ``refresh_token``. When the stored access token is missing or expired,
    refresh first to obtain a valid access token; if refreshing or revoking
    fails, return ``False`` so local disconnect/erasure still proceeds.
    """

    if not tiktok_configured():
        return False

    access = _decrypt_access_quiet(row)
    if not (access and access_token_still_valid(row)):
        access = None
        if row.refresh_token and refresh_token_still_valid(row):
            try:
                refresh_plain = decrypt_token(row.refresh_token)
            except TokenDecryptionError:
                refresh_plain = None
            if refresh_plain:
                try:
                    bundle = await tt.refresh_access_token(refresh_plain)
                    access = bundle.access_token
                except Exception:  # noqa: BLE001 — provider best-effort; still clear local row
                    return False

    if not access:
        return False

    try:
        return bool(await tt.revoke(access))
    except Exception:  # noqa: BLE001 — provider best-effort; still clear local row
        return False


async def tiktok_refresh_profile(
    db: AsyncSession,
    user: User,
    tt: TikTokClient,
) -> OrgTiktokProfileResponse:
    """Pull a fresh profile from TikTok and store it on the connection row."""

    request_started_at = datetime.now(timezone.utc)
    _reject_view_as(user)
    _user, org = await _lock_active_org_row(db, user.id)

    locked = await db.scalar(
        select(func.pg_try_advisory_xact_lock(func.hashtext(f"tiktok-profile:{org.id}")))
    )
    if not locked:
        raise BuzzAPIException(
            errors.RATE_LIMITED,
            "TikTok profile refresh is already in progress. Try again shortly.",
            status_code=429,
        )

    row = await db.scalar(
        select(OrgTiktokConnection)
        .where(OrgTiktokConnection.org_id == org.id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if row is None:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "Connect TikTok before refreshing profile.",
            status_code=400,
        )
    if connection_needs_reconnect(row):
        raise BuzzAPIException(
            errors.OAUTH_STATE_INVALID,
            "TikTok authorization expired; reconnect TikTok.",
            status_code=401,
        )

    # Captured before the profile fetch. A disconnect-and-reconnect in that
    # gap replaces this row; comparing afterwards must use the account we
    # actually refreshed, not whatever is now stored.
    refreshed_open_id = row.open_id
    org_id = org.id
    access, refreshed = await _obtain_access_token(row, tt, db)
    if refreshed is not None:
        # Commit the rotation before anything that can fail: TikTok already
        # invalidated the previous refresh token.
        _apply_token_bundle(row, refreshed)
        await db.commit()
        if row.reconnect_required:
            raise BuzzAPIException(
                errors.OAUTH_STATE_INVALID,
                "TikTok authorization expired; reconnect TikTok.",
                status_code=401,
            )
    try:
        profile = await tt.fetch_profile(access, refreshed_open_id)
    except BuzzAPIException as exc:
        if exc.code == errors.OAUTH_STATE_INVALID:
            await _lock_active_org_row(db, user.id, org_id=org_id)
            current = await db.scalar(
                select(OrgTiktokConnection)
                .where(OrgTiktokConnection.org_id == org_id)
                .execution_options(populate_existing=True)
                .with_for_update()
            )
            if current is not None and _decrypt_access_quiet(current) == access:
                current.reconnect_required = True
            await db.commit()
        raise

    # A refresh commits and drops the locks before this fetch. Re-acquire them
    # and apply only to the same account, unless a newer request already synced.
    await _lock_active_org_row(db, user.id, org_id=org_id)
    current = await db.scalar(
        select(OrgTiktokConnection)
        .where(OrgTiktokConnection.org_id == org_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if (
        current is None
        or current.open_id != refreshed_open_id
        or (
            current.profile_synced_at is not None
            and current.profile_synced_at >= request_started_at
        )
    ):
        if current is None:
            raise BuzzAPIException(
                errors.VALIDATION_ERROR,
                "Connect TikTok before refreshing profile.",
                status_code=400,
            )
        wire = project_tiktok_profile(current)
        assert wire is not None
        return wire
    _apply_profile_snapshot(current, profile)
    # Match metric sync: order snapshots by request start, not response arrival.
    current.profile_synced_at = request_started_at
    await db.flush()
    wire = project_tiktok_profile(current)
    assert wire is not None
    return wire


async def tiktok_disconnect(
    db: AsyncSession,
    user: User,
    tt: TikTokClient,
) -> bool:
    """Drop the local row; attempt provider revoke without touching other orgs."""

    _reject_view_as(user)
    _user, org = await _lock_active_org_row(db, user.id)

    row = await db.scalar(
        select(OrgTiktokConnection).where(OrgTiktokConnection.org_id == org.id).with_for_update()
    )
    if row is None:
        clear_tiktok_oauth_pending(org)
        await db.flush()
        # Nothing left to revoke, and reporting a revoke would hide the
        # finish-in-TikTok notice from a user whose token we could not cancel.
        return False

    revoked = await revoke_tiktok_connection(row, tt)

    await db.execute(delete(OrgTiktokConnection).where(OrgTiktokConnection.org_id == org.id))
    clear_tiktok_oauth_pending(org)
    await db.flush()
    return revoked


async def tiktok_discard_unconfirmed(
    db: AsyncSession,
    user: User,
    tt: TikTokClient,
    *,
    open_id: str,
) -> bool:
    """Undo a connect the org just declined to confirm.

    Bound to one ``open_id`` so a stale tab or a retried request can never
    remove a different account, and it deliberately leaves the pending OAuth
    digest alone: clearing it here would let a stray discard cancel a newer
    in-flight connect.
    """

    _reject_view_as(user)
    _user, org = await _lock_active_org_row(db, user.id)

    row = await db.scalar(
        select(OrgTiktokConnection).where(OrgTiktokConnection.org_id == org.id).with_for_update()
    )
    if row is None:
        return False
    if row.open_id != open_id:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "That TikTok account changed. Nothing was removed.",
            status_code=409,
        )

    revoked = await revoke_tiktok_connection(row, tt)
    await db.execute(delete(OrgTiktokConnection).where(OrgTiktokConnection.org_id == org.id))
    await db.flush()
    return revoked
