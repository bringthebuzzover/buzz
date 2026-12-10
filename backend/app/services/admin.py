"""Admin orchestration (buzz-ops engineering/architecture.md §8.5, §9.2).

Pure service functions (no FastAPI types) the route layer calls.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any
from uuid import UUID, uuid4

from fastapi import BackgroundTasks
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import errors
from app.config import settings
from app.exceptions import BuzzAPIException
from app.jobs.autolink_scan import scan_autolink
from app.jobs.metric_sync import sync_metrics_for_orgs
from app.models.application import DropApplication
from app.models.brand import Brand
from app.models.drop import Drop
from app.models.drop_request import DropRequest
from app.models.enums import (
    ApplicationDecision,
    BrandStatus,
    DropStage,
    OrgUserStatus,
    PortalRole,
)
from app.models.organization import Organization
from app.models.tracker_event import DropTrackerEvent
from app.models.user import User
from app.schemas.admin import AdminDropConfigPatch, AdminDropCreateRequest
from app.security.session import bump_token_version, commit_revocation, lock_user
from app.services.brand_ig_change_requests import brands_with_pending_ig_change
from app.services.drop_apply_intents import (
    expire_open_intents_for_org,
    promote_drop_apply_intents,
)
from app.services.drop_image import validate_https_image
from app.services.drop_notices import notify_canceled, notify_wrapped
from app.services.drop_requests import touch_updated_at
from app.services.email import (
    KIND_BRAND_INVITE,
    KIND_DROP_PUBLISHED,
    KIND_IG_SWITCH_CONNECT,
    KIND_LATE_ADD_BRAND,
    KIND_LATE_ADD_ORG,
    KIND_ORG_APPROVED_BOUND,
    KIND_ORG_CONNECT_BEFORE_APPROVAL,
    _ops_cc,
    build_idempotency_key,
    send_admin_compose_email,
    send_brand_denied_email,
    send_brand_invite_email,
    send_brand_undenied_email,
    send_drop_hidden_email,
    send_drop_published_email,
    send_late_add_brand_email,
    send_late_add_org_email,
    send_org_approved_email,
    send_org_connect_before_approval_email,
    send_org_denied_email,
    send_org_ig_switch_connect_email,
    send_org_undenied_email,
)
from app.services.email_tasks import schedule_email
from app.services.erased_org_participation import TOMBSTONE_ORG_NAME
from app.services.ig_change_requests import latest_approved_switch
from app.services.instagram import InstagramClient
from app.services.instagram_token import clear_unusable_instagram_token
from app.services.lifecycle import (
    ENDED_DECISIONS,
    drop_stage,
    require_drop,
    seat_is_live,
)
from app.services.org_apply import ig_bind_mismatch_open
from app.services.org_connect import (
    create_org_connect_token,
    org_awaits_initial_connect,
    org_connect_action,
    org_connect_actions,
    org_has_instagram_credentials,
    org_owes_instagram_reconnect,
)
from app.services.seats import lock_drop, set_seat_decision
from app.timeutils import utcnow

logger = logging.getLogger(__name__)

_ORG_STATUSES = frozenset(member.value for member in OrgUserStatus)
_BRAND_STATUSES = frozenset(member.value for member in BrandStatus)
_ORG_ATTENTIONS = frozenset({"ig_bind_mismatch"})

# Refusal copy for the pre-approval Connect action. It names the other action so
# an admin who picked the wrong button for a switch holder is told where to go.
_CONNECT_LINK_REFUSAL = (
    "This organization is not waiting to connect Instagram for the first time. "
    "It is either already connected, no longer in a pre-approval state, or waiting "
    "on an approved account switch (use Resend connect email for that case)."
)


async def list_orgs(
    db: AsyncSession, *, status: str | None = None, attention: str | None = None
) -> list[dict[str, Any]]:
    """Org users joined to their profile, oldest first.

    ``Organization`` is **outer**-joined so ``pending_org_profile`` users — who
    abandoned onboarding right after the Instagram handshake and have no
    ``organizations`` row — still appear. Their org-side fields come back
    ``None``, which is why callers rendering the narrow pending-queue schema
    filter on ``id``.
    """

    if status is not None and status not in _ORG_STATUSES and status != "awaiting_connect":
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            f"Unknown organization status: {status}.",
            status_code=400,
        )
    if attention is not None and attention not in _ORG_ATTENTIONS:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            f"Unknown attention filter: {attention}.",
            status_code=400,
        )

    stmt = (
        select(User, Organization)
        .outerjoin(Organization, Organization.user_id == User.id)
        .where(User.portal_role == PortalRole.ORG.value)
        .order_by(User.created_at.asc())
    )
    if status is not None and status != "awaiting_connect":
        stmt = stmt.where(User.status == status)
    else:
        # All filter excludes erased tombstones (PRODUCT §3.1.2); use ?status=erased.
        stmt = stmt.where(User.status != OrgUserStatus.ERASED.value)
    if attention == "ig_bind_mismatch":
        stmt = stmt.where(
            Organization.ig_bind_mismatched_at.is_not(None),
            Organization.ig_bind_mismatch_acked_at.is_(None),
        )

    rows = list(await db.execute(stmt))
    users = [user for user, _ in rows]
    connect_actions = await org_connect_actions(db, users)

    listed = []
    for user, org in rows:
        connect_action = connect_actions[user.id]
        if status == "awaiting_connect" and connect_action != "switch":
            continue
        erased = user.status == OrgUserStatus.ERASED.value
        listed.append(
            {
                "id": org.id if org is not None else None,
                "user_id": user.id,
                "org_name": (
                    (TOMBSTONE_ORG_NAME if erased else org.org_name) if org is not None else None
                ),
                "university": "" if erased else (org.university if org is not None else None),
                "instagram_handle": None if erased else user.instagram_username,
                "instagram_handle_confirmed": (
                    False
                    if erased
                    else (org.instagram_handle_confirmed if org is not None else False)
                ),
                "claimed_instagram_username": (
                    None
                    if erased
                    else (org.claimed_instagram_username if org is not None else None)
                ),
                "ig_bind_graph_username": (
                    None if erased else (org.ig_bind_graph_username if org is not None else None)
                ),
                "ig_bind_mismatched_at": (
                    None if erased else (org.ig_bind_mismatched_at if org is not None else None)
                ),
                "ig_bind_mismatch_acked_at": (
                    None if erased else (org.ig_bind_mismatch_acked_at if org is not None else None)
                ),
                "follower_count": (
                    None if erased else (org.follower_count if org is not None else None)
                ),
                "member_count": None if erased else (org.member_count if org is not None else None),
                "category": None if erased else (org.category if org is not None else None),
                "status": user.status,
                "instagram_reconnect_required": connect_action == "switch",
                "instagram_connect_required": connect_action == "initial",
                "edu_email": None if erased else user.edu_email,
                "email_verified_at": None if erased else user.email_verified_at,
                "approved_at": None if erased else (org.approved_at if org is not None else None),
                "last_login_at": user.last_login_at,
                "instagram_token_expires_at": (None if erased else user.instagram_token_expires_at),
                "impersonatable": user.status == OrgUserStatus.ACTIVE.value,
                "created_at": user.created_at,
            }
        )
    return listed


def _refuse_erased_org(user: User) -> None:
    if user.status == OrgUserStatus.ERASED.value:
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Organization account has been erased.",
            status_code=409,
        )


def _refuse_erased_brand(brand: Brand) -> None:
    if brand.status == BrandStatus.ERASED.value:
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Brand account has been erased.",
            status_code=409,
        )


async def ack_ig_bind_mismatch(db: AsyncSession, org_id: UUID) -> dict[str, Any]:
    """Dismiss an open Connect handle mismatch. Does not change Graph bind."""

    org = await db.get(Organization, org_id)
    if org is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)
    user = await db.get(User, org.user_id)
    if user is None or user.portal_role != PortalRole.ORG.value:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)
    _refuse_erased_org(user)
    if not ig_bind_mismatch_open(org):
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "There is no open Instagram bind mismatch to acknowledge.",
            status_code=400,
        )
    org.ig_bind_mismatch_acked_at = datetime.now(timezone.utc)
    await db.flush()
    return {"ok": True}


async def approve_org(
    db: AsyncSession,
    org_id: UUID,
    *,
    tester_invite_confirmed: bool = False,
    background_tasks: BackgroundTasks | None = None,
) -> dict[str, Any]:
    """Approve a connected pending org into active."""
    org = await db.get(Organization, org_id)
    if org is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)

    user = await db.get(User, org.user_id)
    if user is None or user.portal_role != PortalRole.ORG.value:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)

    _refuse_erased_org(user)
    if user.status != OrgUserStatus.PENDING_APPROVAL.value:
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Organization is not in a pending-approval state.",
            status_code=400,
        )

    # Signup is Instagram-first. Approval must not resurrect the old unbound
    # onboarding path; the org must reconnect before an admin can approve it.
    if not (user.instagram_user_id and user.instagram_access_token):
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Organization must reconnect Instagram before it can be approved.",
            status_code=400,
        )

    org.approved_at = datetime.now(timezone.utc)
    user.status = OrgUserStatus.ACTIVE.value
    await db.flush()
    await promote_drop_apply_intents(db, user)
    await schedule_email(
        background_tasks,
        send_org_approved_email,
        user.edu_email or "",
        org_name=org.org_name,
        idempotency_key=build_idempotency_key(KIND_ORG_APPROVED_BOUND, org.id),
    )

    return {"org_id": str(org.id), "status": user.status}


async def resend_org_connect(
    db: AsyncSession, org_id: UUID, *, background_tasks: BackgroundTasks | None = None
) -> dict[str, Any]:
    """Mint a fresh connect token for an org still owing a reconnect."""
    org = await db.get(Organization, org_id)
    if org is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)

    user = await lock_user(db, org.user_id)
    if user is None or user.portal_role != PortalRole.ORG.value:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)

    _refuse_erased_org(user)
    if not await org_owes_instagram_reconnect(db, user):
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Organization is not waiting to connect Instagram.",
            status_code=400,
        )

    raw, connect_token_id = await create_org_connect_token(db, org, user)
    await db.flush()
    switch = await latest_approved_switch(db, org.id)
    if switch is None:
        # org_owes_instagram_reconnect() reads the same rows, so this is a
        # broken invariant, not an expected state. Raise rather than assert:
        # an ``assert`` disappears under ``python -O``.
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Organization is not waiting to connect Instagram.",
            status_code=400,
        )
    email_queued = await schedule_email(
        background_tasks,
        send_org_ig_switch_connect_email,
        user.edu_email or "",
        org_name=org.org_name,
        connect_token=raw,
        requested_handle=switch.requested_handle,
        idempotency_key=build_idempotency_key(KIND_IG_SWITCH_CONNECT, connect_token_id),
    )
    return {"org_id": str(org.id), "status": user.status, "email_queued": email_queued}


async def send_org_connect_link(
    db: AsyncSession, org_id: UUID, *, background_tasks: BackgroundTasks | None = None
) -> dict[str, Any]:
    """Mint a Connect Instagram link for an unbound org in a pre-approval state.

    Signup is Instagram-first and ``approve_org`` requires live credentials, so
    an org that verified its ``.edu`` under the retired apply-first flow — and
    never did the OAuth handshake — cannot be approved and cannot recover on its
    own: a plain Instagram login collides with the handle already claimed on its
    own row (409), its ``.edu`` is uniquely indexed, and ``bind-start`` needs a
    reconnect ticket it does not have. This is the admin exit: the org connects,
    then approval succeeds.

    Deliberately *not* ``resend_org_connect``: that action describes an approved
    account switch and says so in its email. This one keeps the credential gate
    on approval and mints an ordinary ``org_connect_tokens`` row, which
    ``redeem_org_connect_token`` accepts because the org is unbound and
    pre-approval. Nothing here changes ``user.status``.
    """
    org = await db.get(Organization, org_id)
    if org is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)

    user = await lock_user(db, org.user_id)
    if user is None or user.portal_role != PortalRole.ORG.value:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)

    _refuse_erased_org(user)
    if not org_awaits_initial_connect(user):
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            _CONNECT_LINK_REFUSAL,
            status_code=400,
        )
    if not (user.edu_email or "").strip():
        # The token is emailed; without an address the link would be minted and
        # then silently discarded. Refuse rather than claim success.
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "This organization has no school email on file.",
            status_code=400,
        )

    raw, connect_token_id = await create_org_connect_token(db, org, user)
    await db.flush()
    email_queued = await schedule_email(
        background_tasks,
        send_org_connect_before_approval_email,
        user.edu_email or "",
        org_name=org.org_name,
        connect_token=raw,
        claimed_handle=org.claimed_instagram_username or user.instagram_username or "",
        idempotency_key=build_idempotency_key(KIND_ORG_CONNECT_BEFORE_APPROVAL, connect_token_id),
    )
    return {"org_id": str(org.id), "status": user.status, "email_queued": email_queued}


async def resend_all_awaiting_instagram_connect(
    db: AsyncSession, *, background_tasks: BackgroundTasks | None = None
) -> dict[str, Any]:
    """Email every org that still has to connect Instagram, either cohort.

    Two independent reasons to owe a Connect: an approved account switch on an
    active org, and an unbound org that verified its ``.edu`` under the retired
    apply-first flow and never connected. Both are emailed here, because both
    are stuck without the link and the admin button says "awaiting Instagram".

    Excludes orgs still verifying school email or awaiting a profile (no
    Connect action applies), bound active orgs, and erased tombstones.
    """
    rows = await db.execute(
        select(Organization, User)
        .join(User, User.id == Organization.user_id)
        .where(
            User.portal_role == PortalRole.ORG.value,
            User.status != OrgUserStatus.ERASED.value,
        )
    )
    targeted = 0
    queued = 0
    failed = 0
    skipped = 0
    for org, user in rows.all():
        action = await org_connect_action(db, user)
        if action is None:
            continue
        org_id, edu_email = org.id, user.edu_email
        targeted += 1
        if not (edu_email or "").strip():
            skipped += 1
            continue
        try:
            if action == "switch":
                out = await resend_org_connect(db, org_id, background_tasks=background_tasks)
            else:
                out = await send_org_connect_link(db, org_id, background_tasks=background_tasks)
        except BuzzAPIException:
            logger.warning("Bulk connect email skipped failed org %s", org_id)
            failed += 1
            continue
        if out.get("email_queued"):
            queued += 1
        else:
            failed += 1
    return {
        "targeted": targeted,
        "queued": queued,
        "failed": failed,
        "skipped": skipped,
    }


async def deny_org(
    db: AsyncSession, org_id: UUID, *, background_tasks: BackgroundTasks | None = None
) -> dict[str, Any]:
    """Deny a pending org: set user.status=denied."""
    org = await db.get(Organization, org_id)
    if org is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)

    user = await db.get(User, org.user_id)
    if user is None or user.portal_role != PortalRole.ORG.value:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)

    _refuse_erased_org(user)
    if user.status != OrgUserStatus.PENDING_APPROVAL.value:
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Organization is not in a pending-approval state.",
            status_code=400,
        )

    user.status = OrgUserStatus.DENIED.value
    bump_token_version(user)  # revoke outstanding sessions
    await expire_open_intents_for_org(db, org.id)
    await db.flush()
    await commit_revocation(db)

    await schedule_email(
        background_tasks, send_org_denied_email, user.edu_email or "", org_name=org.org_name
    )

    return {"org_id": str(org.id), "status": user.status}


async def list_brands(db: AsyncSession, *, status: str | None = None) -> list[dict[str, Any]]:
    """Brands joined to their owning user, oldest first.

    ``user_status`` and ``password_set`` are carried separately from
    ``brands.status`` because ``approve_brand`` leaves the user at
    ``pending_approval`` until the invite is redeemed. Pre-fix denies could
    leave an orphaned ``pending_approval`` user; new denies set both to denied.
    """

    if status is not None and status not in _BRAND_STATUSES:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            f"Unknown brand status: {status}.",
            status_code=400,
        )

    stmt = select(Brand, User).join(User, User.id == Brand.user_id).order_by(Brand.created_at.asc())
    if status is not None:
        stmt = stmt.where(Brand.status == status)
    else:
        # All filter excludes erased tombstones (PRODUCT §3.1.3); use ?status=erased.
        stmt = stmt.where(Brand.status != BrandStatus.ERASED.value)

    rows = list(await db.execute(stmt))
    pending_ig = await brands_with_pending_ig_change(db)
    return [
        {
            "id": brand.id,
            "user_id": brand.user_id,
            "brand_name": brand.brand_name,
            "company_email": brand.company_email,
            "contact_name": brand.contact_name,
            "marketing_budget": brand.marketing_budget,
            "intent_message": brand.intent_message,
            "instagram_handle": brand.instagram_handle,
            "status": brand.status,
            "user_status": user.status,
            "password_set": bool(user.password_hash),
            "approved_at": brand.approved_at,
            "last_login_at": user.last_login_at,
            "impersonatable": user.status == OrgUserStatus.ACTIVE.value,
            "ig_change_pending": brand.id in pending_ig,
            "created_at": brand.created_at,
        }
        for brand, user in rows
    ]


async def create_brand(
    db: AsyncSession,
    *,
    brand_name: str,
    company_email: str,
    instagram_handle: str | None,
    intent_message: str | None,
    approve_now: bool = False,
    background_tasks: BackgroundTasks | None = None,
) -> dict[str, Any]:
    """Admin-provision a brand account; optionally approve and send the invite."""
    from app.services.brand_auth import apply_brand

    created = await apply_brand(
        db,
        brand_name=brand_name,
        company_email=company_email,
        instagram_handle=instagram_handle,
        intent_message=intent_message,
    )
    brand_id = UUID(created["brand_id"])
    if approve_now:
        return await approve_brand(db, brand_id, background_tasks=background_tasks)
    return created


async def approve_brand(
    db: AsyncSession, brand_id: UUID, *, background_tasks: BackgroundTasks | None = None
) -> dict[str, Any]:
    """Approve a pending brand, create an invite token, and send the setup email."""
    brand = await db.get(Brand, brand_id)
    if brand is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Brand not found.", status_code=404)

    if brand.status != BrandStatus.PENDING_REVIEW.value:
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Brand is not in a pending-review state.",
            status_code=400,
        )

    user = await db.get(User, brand.user_id)
    if user is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Brand user not found.", status_code=404)

    now = datetime.now(timezone.utc)
    brand.status = BrandStatus.APPROVED.value
    brand.approved_at = now
    await db.flush()

    # Generate invite token and send the setup email (Stage 7).
    from app.services.brand_auth import create_brand_invite

    token, invite_id = await create_brand_invite(db, brand, user)
    email_queued = await schedule_email(
        background_tasks,
        send_brand_invite_email,
        brand.company_email,
        token,
        brand_name=brand.brand_name,
        idempotency_key=build_idempotency_key(KIND_BRAND_INVITE, invite_id),
    )

    return {
        "brand_id": str(brand.id),
        "status": brand.status,
        "email_queued": email_queued,
    }


async def deny_brand(
    db: AsyncSession, brand_id: UUID, *, background_tasks: BackgroundTasks | None = None
) -> dict[str, Any]:
    """Deny a pending brand: set brand + user to denied, then email the brand."""
    brand = await db.get(Brand, brand_id)
    if brand is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Brand not found.", status_code=404)

    if brand.status != BrandStatus.PENDING_REVIEW.value:
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Brand is not in a pending-review state.",
            status_code=400,
        )

    brand.status = BrandStatus.DENIED.value
    user = await db.get(User, brand.user_id)
    if user is not None:
        user.status = OrgUserStatus.DENIED.value
        bump_token_version(user)  # revoke outstanding sessions
    await db.flush()
    await commit_revocation(db)

    await schedule_email(
        background_tasks, send_brand_denied_email, brand.company_email, brand_name=brand.brand_name
    )

    return {"brand_id": str(brand.id), "status": brand.status}


async def undeny_org(
    db: AsyncSession, org_id: UUID, *, background_tasks: BackgroundTasks | None = None
) -> dict[str, Any]:
    """Return a denied org to pending_approval so approve_org can run again."""
    org = await db.get(Organization, org_id)
    if org is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)

    user = await db.get(User, org.user_id)
    if user is None or user.portal_role != PortalRole.ORG.value:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)

    _refuse_erased_org(user)
    if user.status != OrgUserStatus.DENIED.value:
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Organization is not denied.",
            status_code=400,
        )

    user.status = OrgUserStatus.PENDING_APPROVAL.value
    await db.flush()
    await schedule_email(
        background_tasks, send_org_undenied_email, user.edu_email or "", org_name=org.org_name
    )
    return {"org_id": str(org.id), "status": user.status}


async def undeny_brand(
    db: AsyncSession, brand_id: UUID, *, background_tasks: BackgroundTasks | None = None
) -> dict[str, Any]:
    """Return a denied brand to pending_review so approve_brand can run again."""
    brand = await db.get(Brand, brand_id)
    if brand is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Brand not found.", status_code=404)

    if brand.status != BrandStatus.DENIED.value:
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Brand is not denied.",
            status_code=400,
        )

    brand.status = BrandStatus.PENDING_REVIEW.value
    user = await db.get(User, brand.user_id)
    if user is not None:
        user.status = OrgUserStatus.PENDING_APPROVAL.value
    await db.flush()
    await schedule_email(
        background_tasks,
        send_brand_undenied_email,
        brand.company_email,
        brand_name=brand.brand_name,
    )
    return {"brand_id": str(brand.id), "status": brand.status}


async def resend_brand_invite(
    db: AsyncSession, brand_id: UUID, *, background_tasks: BackgroundTasks | None = None
) -> dict[str, Any]:
    """Re-issue a setup invite for an approved brand that never set a password."""
    brand = await db.get(Brand, brand_id)
    if brand is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Brand not found.", status_code=404)

    if brand.status != BrandStatus.APPROVED.value:
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Brand must be approved to resend an invite.",
            status_code=400,
        )

    user = await db.get(User, brand.user_id)
    if user is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Brand user not found.", status_code=404)

    if user.password_hash is not None:
        raise BuzzAPIException(
            errors.INVALID_ONBOARDING_STATE,
            "Brand already set a password; invite is no longer needed.",
            status_code=400,
        )

    from app.services.brand_auth import create_brand_invite

    token, invite_id = await create_brand_invite(db, brand, user)
    email_queued = await schedule_email(
        background_tasks,
        send_brand_invite_email,
        brand.company_email,
        token,
        brand_name=brand.brand_name,
        idempotency_key=build_idempotency_key(KIND_BRAND_INVITE, invite_id),
    )
    if not email_queued:
        raise BuzzAPIException(
            errors.EMAIL_SEND_FAILED,
            "We could not send the invite email. Please try again.",
            status_code=502,
        )
    return {
        "brand_id": str(brand.id),
        "status": brand.status,
        "email_queued": True,
    }


def _require_compose_fields(subject: str, body: str) -> tuple[str, str]:
    subj = subject.strip()
    text = body.strip()
    if not subj or not text:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "Subject and body are required.",
            status_code=400,
        )
    return subj, text


async def compose_org_email(
    db: AsyncSession,
    user_id: UUID,
    subject: str,
    body: str,
    *,
    background_tasks: BackgroundTasks | None = None,
) -> dict[str, Any]:
    """Send a freeform email to an org's .edu (PRODUCT admin compose)."""
    subj, text = _require_compose_fields(subject, body)
    user = await db.get(User, user_id)
    if user is None or user.portal_role != PortalRole.ORG.value:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)
    to_email = (user.edu_email or "").strip()
    if not to_email:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "This organization has no email on file.",
            status_code=400,
        )
    sent = await schedule_email(background_tasks, send_admin_compose_email, to_email, subj, text)
    if not sent:
        raise BuzzAPIException(
            errors.EMAIL_SEND_FAILED,
            "Could not send the email. Try again.",
            status_code=502,
        )
    return {"ok": True, "to": to_email, "cc": _ops_cc(exclude=to_email)}


async def compose_brand_email(
    db: AsyncSession,
    brand_id: UUID,
    subject: str,
    body: str,
    *,
    background_tasks: BackgroundTasks | None = None,
) -> dict[str, Any]:
    """Send a freeform email to a brand's company email (PRODUCT admin compose)."""
    subj, text = _require_compose_fields(subject, body)
    brand = await db.get(Brand, brand_id)
    if brand is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Brand not found.", status_code=404)
    _refuse_erased_brand(brand)
    to_email = (brand.company_email or "").strip()
    if not to_email:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "This brand has no email on file.",
            status_code=400,
        )
    sent = await schedule_email(background_tasks, send_admin_compose_email, to_email, subj, text)
    if not sent:
        raise BuzzAPIException(
            errors.EMAIL_SEND_FAILED,
            "Could not send the email. Try again.",
            status_code=502,
        )
    return {"ok": True, "to": to_email, "cc": _ops_cc(exclude=to_email)}


async def add_org_to_drop(
    db: AsyncSession,
    drop_id: UUID,
    org_id: UUID,
    *,
    allocated_units: int | None,
    email_org: bool,
    email_brand: bool,
    background_tasks: BackgroundTasks | None = None,
) -> dict[str, Any]:
    """Write an accepted, already-sent seat without reopening apply or bumping capacity.

    Any stage once published, wrapped included (a retro add); never hidden or
    canceled. A removed seat or an unsent denial comes back; a withdrawal or a sent
    denial gets a new row.
    """

    drop = await lock_drop(db, drop_id)
    require_drop(drop, published=True, visible=True)

    brand = await db.get(Brand, drop.brand_id)
    if brand is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Brand not found.", status_code=404)
    _refuse_erased_brand(brand)

    org = await db.get(Organization, org_id)
    if org is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)
    org_user = await db.get(User, org.user_id)
    if org_user is None or org_user.portal_role != PortalRole.ORG.value:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)
    _refuse_erased_org(org_user)

    existing_rows = list(
        await db.scalars(
            select(DropApplication).where(
                DropApplication.drop_id == drop.id,
                DropApplication.org_id == org.id,
            )
        )
    )
    never_applied = len(existing_rows) == 0
    # The seat to reuse is any row except a withdrawal or a denial the org was
    # already told about; an unsent denial is still a draft, so it becomes the acceptance
    # (else the next "Send decisions" would email "not selected").
    active = next(
        (
            row
            for row in existing_rows
            if row.decision != ApplicationDecision.WITHDREW.value
            and not (
                row.decision == ApplicationDecision.DENIED.value
                and row.decision_sent_at is not None
            )
        ),
        None,
    )
    if (
        active is not None
        and active.decision == ApplicationDecision.ACCEPTED.value
        and active.decision_sent_at is not None
    ):
        raise BuzzAPIException(
            errors.ALREADY_ACCEPTED,
            "This organization is already accepted on this drop.",
            status_code=409,
        )

    units: int | None
    if drop.total_product_units is None:
        units = None
    else:
        units = 0 if allocated_units is None else allocated_units

    if active is None:
        active = DropApplication(
            id=uuid4(),
            drop_id=drop.id,
            org_id=org.id,
            decision=ApplicationDecision.APPLIED.value,
            applied_at=utcnow(),
            added_by="late_add",
        )
        db.add(active)
        await db.flush()
    elif active.decision in ENDED_DECISIONS:
        # A removed seat comes back (a withdrawal got a new row above).
        active.decision = ApplicationDecision.APPLIED.value
    application = await set_seat_decision(
        db,
        drop,
        active.id,
        decision=ApplicationDecision.ACCEPTED.value,
        allocated_units=units,
        actor="admin",
    )
    # Sent at once: a late-add skips "Send decisions" (its emails are opt-in below).
    application.decision_at = application.decision_sent_at = utcnow()
    await db.flush()

    # An approved switch releases the org's credentials while leaving it active,
    # so status alone would claim a portal that returns 403 on every request.
    portal_ready = org_user.status == OrgUserStatus.ACTIVE.value and (
        org_has_instagram_credentials(org_user)
    )
    org_name = org.org_name or "an organization"
    email_org_queued: bool | None = None
    email_brand_queued: bool | None = None
    if email_org:
        to_org = (org_user.edu_email or "").strip()
        email_org_queued = bool(
            to_org
            and await schedule_email(
                background_tasks,
                send_late_add_org_email,
                to_org,
                org_name=org_name,
                drop_title=drop.title,
                brand_name=brand.brand_name,
                campaign_url=f"{settings.FRONTEND_URL}/org/campaigns/{application.id}",
                idempotency_key=build_idempotency_key(KIND_LATE_ADD_ORG, application.id),
            )
        )
    if email_brand:
        to_brand = (brand.company_email or "").strip()
        email_brand_queued = bool(
            to_brand
            and await schedule_email(
                background_tasks,
                send_late_add_brand_email,
                to_brand,
                org_name=org_name,
                drop_title=drop.title,
                brand_name=brand.brand_name,
                drop_url=f"{settings.FRONTEND_URL}/brand/drops/{drop.id}",
                idempotency_key=build_idempotency_key(KIND_LATE_ADD_BRAND, application.id),
            )
        )

    return {
        "application_id": application.id,
        "org_id": org.id,
        "never_applied": never_applied,
        "portal_ready": portal_ready,
        "email_org_queued": email_org_queued,
        "email_brand_queued": email_brand_queued,
    }


async def sync_and_autolink_drop(
    db: AsyncSession,
    drop_id: UUID,
    ig: InstagramClient,
) -> dict[str, Any]:
    """Graph-sync accepted orgs, then autolink suggestions.

    Any published, visible drop (BUZZ may sync a wrapped drop for a retro).
    """

    drop = await db.get(Drop, drop_id)
    if drop is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Drop not found.", status_code=404)
    require_drop(drop, published=True, visible=True)
    brand = await db.get(Brand, drop.brand_id)
    if brand is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Brand not found.", status_code=404)
    _refuse_erased_brand(brand)

    orgs = list(
        await db.scalars(
            select(Organization)
            .join(DropApplication, DropApplication.org_id == Organization.id)
            .join(User, User.id == Organization.user_id)
            .where(
                DropApplication.drop_id == drop.id,
                seat_is_live(),
                User.status != OrgUserStatus.ERASED.value,
            )
            .distinct()
        )
    )
    media = await sync_metrics_for_orgs(db, ig, orgs)
    auto = await scan_autolink(db, drop_id=drop.id)
    return {**media, **auto}


async def clear_org_instagram_token(db: AsyncSession, user_id: UUID) -> dict[str, Any]:
    """Null an org's IG token so get_current_user no longer raises INSTAGRAM_TOKEN_EXPIRED.

    Same field clears as Meta deauthorize, but keyed by Buzz user id and without
    requiring a matching Graph user_id. Status is left alone so a
    pending_email_verification org can reach resend again after reconnecting.
    """
    user = await lock_user(db, user_id)
    if user is None or user.portal_role != PortalRole.ORG.value:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization user not found.", status_code=404)

    _refuse_erased_org(user)
    clear_unusable_instagram_token(user)
    await db.flush()
    await commit_revocation(db)
    return {"user_id": str(user.id), "instagram_token_cleared": True}


async def wrap_drop(
    db: AsyncSession, drop_id: UUID, *, background_tasks: BackgroundTasks | None = None
) -> dict[str, Any]:
    """Wrap a published drop up: off the feed, reporting period over.

    Not a lock: BUZZ can still late-add and link, orgs keep linking for
    ``ORG_LINK_GRACE``, and metrics keep syncing for a while. Everyone still
    waiting on a decision becomes "not selected" (D-7), and everyone hears
    about it once (``notify_wrapped``). Drafted acceptances must be sent first.
    """

    drop = await lock_drop(db, drop_id)
    # Wrap-up follows Selecting or Live: close applications and unhide first.
    # Wrapping a wrapped drop again is a no-op.
    first_wrap = drop.wrapped_at is None
    require_drop(drop, published=True, visible=first_wrap, applications_closed=first_wrap)
    if drop.wrapped_at is None:
        drafted = await db.scalar(
            select(func.count()).where(
                DropApplication.drop_id == drop.id,
                DropApplication.decision == ApplicationDecision.ACCEPTED.value,
                DropApplication.decision_sent_at.is_(None),
            )
        )
        if drafted:
            # Never turn a chosen org into "not selected" behind anyone's back.
            raise BuzzAPIException(
                errors.VALIDATION_ERROR,
                f"{drafted} acceptance(s) are drafted but not sent. Send decisions (or change"
                " them) before wrapping up.",
                status_code=409,
            )
        now = datetime.now(timezone.utc)
        drop.wrapped_at = now
        not_selected = list(
            await db.scalars(
                select(DropApplication).where(
                    DropApplication.drop_id == drop.id, DropApplication.decision_sent_at.is_(None)
                )
            )
        )
        for application in not_selected:
            application.decision = ApplicationDecision.DENIED.value
            application.allocated_units = None
            application.decision_at = now
            application.decision_sent_at = now
        note = f"wrapped up; {len(not_selected)} not selected" if not_selected else "wrapped up"
        db.add(DropTrackerEvent(drop_id=drop.id, stage="wrapped", note=note))
        await db.flush()
        await notify_wrapped(db, drop, not_selected, background_tasks=background_tasks)
    stage = await drop_stage(db, drop)
    return {"drop_id": drop.id, "stage": stage}


async def unwrap_drop(db: AsyncSession, drop_id: UUID) -> dict[str, Any]:
    """Undo a wrap-up; the stage goes back to whatever the dates and seats say."""

    drop = await lock_drop(db, drop_id)
    require_drop(drop)
    was_wrapped = drop.wrapped_at is not None
    drop.wrapped_at = None
    stage = await drop_stage(db, drop)
    if was_wrapped:
        db.add(DropTrackerEvent(drop_id=drop.id, stage=stage.value, note="unwrapped"))
    return {"drop_id": drop.id, "stage": stage}


async def cancel_drop(
    db: AsyncSession,
    drop_id: UUID,
    *,
    confirm: str,
    background_tasks: BackgroundTasks | None = None,
) -> dict[str, Any]:
    """Cancel a published, unwrapped drop. Final (D-11): duplicate it instead.

    Off the feed and frozen: no new seats, decisions, shipments or links, and
    metric sync stops. Seats, shipments and posts stay for the brand report.
    Orgs still in the running and the brand are emailed once.
    """

    drop = await lock_drop(db, drop_id)
    if confirm.strip() != drop.title.strip():
        raise BuzzAPIException(
            errors.VALIDATION_ERROR, "Type the drop title to confirm.", status_code=400
        )
    require_drop(drop, published=True, unwrapped=True)
    drop.canceled_at = datetime.now(timezone.utc)
    db.add(DropTrackerEvent(drop_id=drop.id, stage=DropStage.CANCELED.value, note="canceled"))
    await db.flush()
    await notify_canceled(db, drop, background_tasks=background_tasks)
    return {"drop_id": drop.id, "stage": await drop_stage(db, drop)}


_CREATIVE_FIELDS = frozenset({"title", "description", "image", "location"})
# Fulfillment guidance is content, not structure: still correctable during the
# post-wrap grace window (B2), even though the mode itself is frozen.
_AFTER_WRAP_FIELDS = _CREATIVE_FIELDS | {"fulfillment_instructions"}


def _normalize_campaign_hashtag(raw: str | None) -> str | None:
    if raw is None:
        return None
    value = raw.strip().lstrip("#").strip().lower()
    if not value:
        return None
    if len(value) > 255:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "campaign_hashtag must be at most 255 characters after normalization.",
            status_code=422,
        )
    return value


async def create_admin_drop(
    db: AsyncSession,
    brand_id: UUID,
    payload: AdminDropCreateRequest,
) -> Drop:
    """Create an unpublished draft drop; optionally promote a ticket."""

    brand = await db.get(Brand, brand_id)
    if brand is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Brand not found.", status_code=404)

    if payload.apply_open_at >= payload.apply_close_at:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "apply_open_at must be before apply_close_at.",
            status_code=400,
        )

    image = validate_https_image(payload.image)
    ticket: DropRequest | None = None
    if payload.drop_request_id is not None:
        ticket = await db.get(DropRequest, payload.drop_request_id)
        if ticket is None or ticket.brand_id != brand.id:
            raise BuzzAPIException(
                errors.NOT_FOUND,
                "Drop request not found for this brand.",
                status_code=404,
            )
        if ticket.status != "received":
            raise BuzzAPIException(
                errors.VALIDATION_ERROR,
                "Drop request is not in received status.",
                status_code=409,
            )

    drop = Drop(
        id=uuid4(),
        brand_id=brand.id,
        title=payload.title.strip(),
        description=payload.description.strip(),
        image=image,
        location=payload.location.strip(),
        capacity_total=payload.capacity_total,
        apply_open_at=payload.apply_open_at,
        apply_close_at=payload.apply_close_at,
        total_product_units=payload.total_product_units,
        campaign_hashtag=_normalize_campaign_hashtag(payload.campaign_hashtag),
        brand_can_edit_creative=payload.brand_can_edit_creative,
        published_at=None,
        drop_request_id=ticket.id if ticket else None,
    )
    # Absent leaves the column default (physical). A seat cannot exist yet, so
    # the "mode locks once a seat exists" rule does not apply on create.
    if payload.fulfillment_mode is not None:
        drop.fulfillment_mode = payload.fulfillment_mode
    db.add(drop)
    await db.flush()

    if ticket is not None:
        ticket.status = "converted"
        ticket.converted_drop_id = drop.id
        touch_updated_at(ticket)
        await db.flush()
    return drop


async def publish_drop(
    db: AsyncSession, drop_id: UUID, *, background_tasks: BackgroundTasks | None = None
) -> Drop:
    """Set published_at, log it, email the brand."""

    drop = await db.get(Drop, drop_id)
    if drop is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Drop not found.", status_code=404)
    if drop.published_at is not None:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "Drop is already published.",
            status_code=409,
        )

    for field, label in (
        (drop.title, "title"),
        (drop.description, "description"),
        (drop.image, "image"),
        (drop.location, "location"),
    ):
        if not field or not str(field).strip():
            raise BuzzAPIException(
                errors.VALIDATION_ERROR,
                f"{label} is required before publish.",
                status_code=400,
            )
    validate_https_image(drop.image)

    now = datetime.now(timezone.utc)
    drop.published_at = now
    db.add(
        DropTrackerEvent(
            drop_id=drop.id,
            stage=(await drop_stage(db, drop)).value,
            note="published",
        )
    )
    await db.flush()

    brand = await db.get(Brand, drop.brand_id)
    if brand is not None and brand.company_email:
        drop_url = f"{settings.FRONTEND_URL}/brand/drops/{drop.id}"
        await schedule_email(
            background_tasks,
            send_drop_published_email,
            brand.company_email,
            brand_name=brand.brand_name,
            drop_title=drop.title,
            drop_url=drop_url,
            idempotency_key=build_idempotency_key(KIND_DROP_PUBLISHED, drop.id),
        )
    return drop


async def hide_drop(
    db: AsyncSession,
    drop_id: UUID,
    *,
    confirm: str,
    notify_brand: bool = False,
    background_tasks: BackgroundTasks | None = None,
) -> Drop:
    """Hide a published drop from consumer portals (PRODUCT §5.2.2)."""

    drop = await db.get(Drop, drop_id)
    if drop is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Drop not found.", status_code=404)
    if drop.published_at is None:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "Only published drops can be hidden.",
            status_code=400,
        )
    if confirm.strip() != drop.title:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "Confirmation does not match this drop's title.",
            status_code=400,
        )
    if drop.hidden_at is not None:
        return drop

    drop.hidden_at = datetime.now(timezone.utc)
    db.add(
        DropTrackerEvent(
            drop_id=drop.id,
            stage=(await drop_stage(db, drop)).value,
            note="hidden",
        )
    )
    await db.flush()

    if notify_brand:
        brand = await db.get(Brand, drop.brand_id)
        if brand is not None and brand.company_email:
            await schedule_email(
                background_tasks,
                send_drop_hidden_email,
                brand.company_email,
                brand_name=brand.brand_name,
                drop_title=drop.title,
            )
    return drop


async def unhide_drop(db: AsyncSession, drop_id: UUID) -> Drop:
    """Restore a hidden drop to consumer portals (PRODUCT §5.2.2)."""

    drop = await db.get(Drop, drop_id)
    if drop is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Drop not found.", status_code=404)
    if drop.hidden_at is None:
        return drop

    drop.hidden_at = None
    db.add(
        DropTrackerEvent(
            drop_id=drop.id,
            stage=(await drop_stage(db, drop)).value,
            note="unhidden",
        )
    )
    await db.flush()
    return drop


async def _drop_has_accepted_seat(db: AsyncSession, drop_id: UUID) -> bool:
    """Any accepted seat or fulfillment record (shipment, kit, delivery) locks mode."""

    from app.models.activation_kit import DropApplicationActivationKit
    from app.models.shipment import DropApplicationShipment

    if (
        await db.scalar(
            select(DropApplication.id)
            .where(
                DropApplication.drop_id == drop_id,
                or_(
                    DropApplication.decision == ApplicationDecision.ACCEPTED.value,
                    DropApplication.delivered_at.is_not(None),
                ),
            )
            .limit(1)
        )
        is not None
    ):
        return True
    if (
        await db.scalar(
            select(DropApplicationShipment.id)
            .join(DropApplication, DropApplication.id == DropApplicationShipment.application_id)
            .where(DropApplication.drop_id == drop_id)
            .limit(1)
        )
        is not None
    ):
        return True
    return (
        await db.scalar(
            select(DropApplicationActivationKit.id)
            .join(
                DropApplication,
                DropApplication.id == DropApplicationActivationKit.application_id,
            )
            .where(DropApplication.drop_id == drop_id)
            .limit(1)
        )
        is not None
    )


async def update_drop_config(
    db: AsyncSession,
    drop_id: UUID,
    payload: AdminDropConfigPatch,
) -> None:
    """Apply admin logistics / draft creative patch fields."""

    drop = await lock_drop(db, drop_id)
    require_drop(drop)

    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        return

    # After wrap-up only copy and fulfillment guidance can change (the matrix);
    # unwrap to change more.
    if drop.wrapped_at is not None and updates.keys() - _AFTER_WRAP_FIELDS:
        raise BuzzAPIException(
            errors.DROP_WRAPPED,
            "Only the copy and fulfillment guidance of a wrapped-up drop can "
            "change. Unwrap it first.",
            status_code=409,
        )

    if "campaign_hashtag" in updates:
        updates["campaign_hashtag"] = _normalize_campaign_hashtag(updates["campaign_hashtag"])

    if "fulfillment_instructions" in updates and isinstance(
        updates["fulfillment_instructions"], str
    ):
        updates["fulfillment_instructions"] = updates["fulfillment_instructions"].strip() or None

    if "image" in updates:
        updates["image"] = validate_https_image(updates["image"])

    for key in ("title", "description", "location"):
        if key in updates and isinstance(updates[key], str):
            updates[key] = updates[key].strip()

    # Fulfillment is structural: flipping it after seats exist would hide real
    # shipments/kits and regress seat progress, so only allow it before that.
    if "fulfillment_mode" in updates and updates["fulfillment_mode"] != drop.fulfillment_mode:
        if await _drop_has_accepted_seat(db, drop.id):
            raise BuzzAPIException(
                errors.VALIDATION_ERROR,
                "Cannot change fulfillment once orgs are accepted on this drop.",
                status_code=409,
            )

    if "total_product_units" in updates and (drop.total_product_units is None) != (
        updates["total_product_units"] is None
    ):
        has_accepted = await db.scalar(
            select(DropApplication.id)
            .where(
                DropApplication.drop_id == drop.id,
                DropApplication.decision == ApplicationDecision.ACCEPTED.value,
            )
            .limit(1)
        )
        if has_accepted is not None:
            raise BuzzAPIException(
                errors.VALIDATION_ERROR,
                "Cannot switch between spot-only and unit-allocated mode once orgs "
                "are accepted.",
                status_code=409,
            )

    merged_open = updates.get("apply_open_at", drop.apply_open_at)
    merged_close = updates.get("apply_close_at", drop.apply_close_at)
    if merged_open >= merged_close:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "apply_open_at must be before apply_close_at.",
            status_code=400,
        )

    if "capacity_total" in updates:
        accepted_count = int(
            await db.scalar(
                select(func.count())
                .select_from(DropApplication)
                .where(
                    DropApplication.drop_id == drop.id,
                    DropApplication.decision == ApplicationDecision.ACCEPTED.value,
                )
            )
            or 0
        )
        if updates["capacity_total"] < accepted_count:
            raise BuzzAPIException(
                errors.VALIDATION_ERROR,
                f"capacity_total cannot be below accepted count ({accepted_count}).",
                status_code=400,
            )

    if "total_product_units" in updates and updates["total_product_units"] is not None:
        allocated = int(
            await db.scalar(
                select(func.coalesce(func.sum(DropApplication.allocated_units), 0)).where(
                    DropApplication.drop_id == drop.id,
                    DropApplication.decision == ApplicationDecision.ACCEPTED.value,
                )
            )
            or 0
        )
        if updates["total_product_units"] < allocated:
            raise BuzzAPIException(
                errors.VALIDATION_ERROR,
                f"total_product_units cannot be below allocated units ({allocated}).",
                status_code=400,
            )

    creative_touched = bool(_CREATIVE_FIELDS & updates.keys())
    if creative_touched:
        logger.info(
            "admin drop creative patch drop_id=%s fields=%s",
            drop.id,
            sorted(_CREATIVE_FIELDS & updates.keys()),
        )

    for field, value in updates.items():
        setattr(drop, field, value)
    await db.flush()
