"""Read-only admin queries: the overview counters, account/drop detail, and the
health signals. Every function here is a SELECT; mutations live in
:mod:`app.services.admin`.

Pipeline signals watch for the *absence* of a job's effect (e.g. stale post
metrics). When ``job_runs`` rows exist, each pipeline signal's ``detail`` also
includes the last recorded run age so ops can tell whether the cron fired recently.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import Select, and_, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import errors
from app.exceptions import BuzzAPIException
from app.jobs.metric_sync import METRIC_WINDOW_DAYS
from app.jobs.names import (
    JOB_METRIC_SYNC,
    JOB_TOKEN_CLEANUP,
    JOB_TOKEN_REFRESH,
)
from app.jobs.token_cleanup import DEFAULT_GRACE_DAYS
from app.models.application import DropApplication
from app.models.brand import Brand
from app.models.brand_ig_change_request import BrandIgChangeRequest
from app.models.brand_invite_token import BrandInviteToken
from app.models.drop import Drop
from app.models.enums import (
    ApplicationDecision,
    BrandStatus,
    DropStage,
    OrgUserStatus,
    Platform,
    PortalRole,
    SocialMediaProductType,
)
from app.models.job_run import JobRun
from app.models.notify_me import NotifyMe
from app.models.org_ig_change_request import OrgIgChangeRequest
from app.models.org_shipping_change_request import OrgShippingChangeRequest
from app.models.org_tiktok_connection import OrgTiktokConnection
from app.models.organization import Organization
from app.models.post_link import PostCampaignLink
from app.models.post_suggestion import PostCampaignSuggestion
from app.models.shipment import DropApplicationShipment
from app.models.social_post import SocialPost
from app.models.tracker_event import DropTrackerEvent
from app.models.user import User
from app.models.verification_token import EmailVerificationToken
from app.security.token_crypto import TokenDecryptionError, decrypt_token
from app.services.activation_kits import activation_kits_by_application_ids
from app.services.brand_ig_change_requests import pending_ig_change_for_brand
from app.services.drop_apply_intents import list_intents_for_drop
from app.services.erased_org_participation import TOMBSTONE_ORG_NAME
from app.services.instagram_token import REFRESH_WINDOW_DAYS
from app.services.lifecycle import (
    drop_running,
    drop_stage,
    drop_stage_expr,
    seat_is_live,
    seat_progress,
)
from app.services.org_connect import org_connect_action
from app.services.shipments import (
    shipments_by_application_ids,
    unshipped_live_seat_clause,
)
from app.timeutils import utcnow

# ``metric_sync`` runs every 8h (03:00 / 11:00 / 19:00 UTC); 20h leaves room for
# one missed run plus clock skew before we call it stale.
_METRIC_SYNC_STALE_HOURS = 20
# A package still not marked delivered this long after its first tracking number.
_SHIPPED_NO_DELIVERY_DAYS = 14

_ATTENTION_FILTERS = frozenset({"awaiting_decisions", "no_tracking"})

# Signals worth interrupting an admin for on the overview. Ordered most to least
# urgent; the page renders only the non-zero ones.
_OVERVIEW_WARNING_KEYS = (
    "brand_invite_never_redeemed",
    "verification_blocked_by_ig",
    "live_seats_no_tracking",
    "stranded_applicants",
    "denied_brand_orphan_user",
    "accepted_over_capacity",
    "units_over_budget",
    "accepted_missing_units",
    "active_user_without_profile",
    "notify_me_never_sent",
)

_INTEGRITY_KEYS = (
    "accepted_over_capacity",
    "units_over_budget",
    "accepted_missing_units",
    "stranded_applicants",
    "active_user_without_profile",
    "denied_brand_orphan_user",
    "brand_invite_never_redeemed",
    "verification_blocked_by_ig",
    "live_seats_no_tracking",
)

_SILENT_KEYS = (
    "shipped_no_delivery",
    "notify_me_never_sent",
    "posts_never_refreshed",
    "posts_missing_insights",
    "pending_suggestions",
)


async def _scalar_int(db: AsyncSession, stmt: Select[Any]) -> int:
    return int(await db.scalar(stmt) or 0)


async def _count_and_oldest(db: AsyncSession, stmt: Select[Any]) -> dict[str, Any]:
    """Run a ``select(count(), min(...))`` and shape it for a queue card."""
    count, oldest = (await db.execute(stmt)).one()
    return {"count": int(count or 0), "oldest_at": oldest}


# ── Signal counts ───────────────────────────────────────────────────────────


async def _signal_counts(db: AsyncSession, now: datetime) -> dict[str, int]:
    """Every count-based signal, keyed by signal name.

    Single source of truth for these definitions. See buzz-ops ``engineering/gaps/`` for why
    each one is reachable in the first place.
    """

    accepted = ApplicationDecision.ACCEPTED.value
    applied = ApplicationDecision.APPLIED.value

    # Drops whose accepted count exceeds capacity (BUZZ may overbook on purpose).
    over_capacity_sq = (
        select(Drop.id)
        .join(
            DropApplication,
            and_(DropApplication.drop_id == Drop.id, DropApplication.decision == accepted),
        )
        .where(Drop.hidden_at.is_(None))
        .group_by(Drop.id, Drop.capacity_total)
        .having(func.count(DropApplication.id) > Drop.capacity_total)
        .subquery()
    )
    over_budget_sq = (
        select(Drop.id)
        .join(
            DropApplication,
            and_(DropApplication.drop_id == Drop.id, DropApplication.decision == accepted),
        )
        .where(Drop.total_product_units.is_not(None), Drop.hidden_at.is_(None))
        .group_by(Drop.id, Drop.total_product_units)
        .having(
            func.coalesce(func.sum(DropApplication.allocated_units), 0) > Drop.total_product_units
        )
        .subquery()
    )

    metric_cutoff = now - timedelta(days=METRIC_WINDOW_DAYS)
    cleanup_cutoff = now - timedelta(days=DEFAULT_GRACE_DAYS)
    stale_before = now - timedelta(hours=_METRIC_SYNC_STALE_HOURS)

    return {
        # --- Unrecoverable / stuck ---
        "brand_invite_never_redeemed": await _scalar_int(
            db,
            select(func.count(Brand.id))
            .join(User, User.id == Brand.user_id)
            .where(Brand.status == BrandStatus.APPROVED.value, User.password_hash.is_(None)),
        ),
        "denied_brand_orphan_user": await _scalar_int(
            db,
            select(func.count(Brand.id))
            .join(User, User.id == Brand.user_id)
            .where(
                Brand.status == BrandStatus.DENIED.value,
                User.status != OrgUserStatus.DENIED.value,
            ),
        ),
        "live_seats_no_tracking": await _scalar_int(
            db,
            select(func.count(Drop.id)).where(
                *unshipped_live_seat_clause(),
                Drop.hidden_at.is_(None),
            ),
        ),
        "verification_blocked_by_ig": await _scalar_int(
            db,
            select(func.count(User.id)).where(
                User.status == OrgUserStatus.PENDING_EMAIL_VERIFICATION.value,
                User.instagram_token_expires_at.is_not(None),
                User.instagram_token_expires_at <= now,
            ),
        ),
        "stranded_applicants": await _scalar_int(
            db,
            select(func.count(DropApplication.id))
            .join(Drop, Drop.id == DropApplication.drop_id)
            .where(
                # Never decided, and the drop is already wrapped up.
                DropApplication.decision == applied,
                Drop.wrapped_at.is_not(None),
                Drop.hidden_at.is_(None),
            ),
        ),
        # --- Broken invariants ---
        "accepted_over_capacity": await _scalar_int(
            db, select(func.count()).select_from(over_capacity_sq)
        ),
        "units_over_budget": await _scalar_int(
            db, select(func.count()).select_from(over_budget_sq)
        ),
        "accepted_missing_units": await _scalar_int(
            db,
            select(func.count(DropApplication.id))
            .join(Drop, Drop.id == DropApplication.drop_id)
            .where(
                DropApplication.decision == accepted,
                Drop.total_product_units.is_not(None),
                Drop.hidden_at.is_(None),
                or_(
                    DropApplication.allocated_units.is_(None),
                    DropApplication.allocated_units == 0,
                ),
            ),
        ),
        "active_user_without_profile": await _scalar_int(
            db,
            select(func.count(User.id))
            .outerjoin(Organization, Organization.user_id == User.id)
            .outerjoin(Brand, Brand.user_id == User.id)
            .where(
                User.status == OrgUserStatus.ACTIVE.value,
                or_(
                    and_(
                        User.portal_role == PortalRole.ORG.value,
                        Organization.id.is_(None),
                    ),
                    and_(User.portal_role == PortalRole.BRAND.value, Brand.id.is_(None)),
                ),
            ),
        ),
        # --- Silent data loss ---
        "notify_me_never_sent": await _scalar_int(
            db,
            select(func.count(NotifyMe.id))
            .join(Drop, Drop.id == NotifyMe.drop_id)
            .where(
                NotifyMe.enabled.is_(True),
                NotifyMe.sent_at.is_(None),
                Drop.apply_open_at <= now,
                # Closed windows are historical misses the job will never mail;
                # counting them forever makes the signal permanently red.
                Drop.apply_close_at > now,
                Drop.hidden_at.is_(None),
            ),
        ),
        "posts_never_refreshed": await _scalar_int(
            db,
            select(func.count(SocialPost.id)).where(
                SocialPost.metrics_updated_at.is_(None),
                # Stories are never refreshed (unsupported); do not count as sync debt.
                SocialPost.media_product_type != SocialMediaProductType.STORY.value,
            ),
        ),
        "posts_missing_insights": await _scalar_int(
            db,
            select(func.count(SocialPost.id)).where(
                # TikTok exposes no insights endpoint (reach/total_interactions
                # are always NULL, and view_count may be omitted).
                SocialPost.platform == Platform.INSTAGRAM.value,
                SocialPost.metrics_updated_at.is_not(None),
                SocialPost.reach.is_(None),
                SocialPost.views.is_(None),
                SocialPost.total_interactions.is_(None),
            ),
        ),
        "shipped_no_delivery": await _scalar_int(
            db,
            select(func.count(DropApplication.id))
            .join(Drop, Drop.id == DropApplication.drop_id)
            .where(
                seat_is_live(),
                DropApplication.delivered_at.is_(None),
                drop_running(),
                Drop.hidden_at.is_(None),
                select(func.min(DropApplicationShipment.created_at))
                .where(DropApplicationShipment.application_id == DropApplication.id)
                .scalar_subquery()
                < now - timedelta(days=_SHIPPED_NO_DELIVERY_DAYS),
            ),
        ),
        "pending_suggestions": await _scalar_int(
            db,
            select(func.count(PostCampaignSuggestion.id)).where(
                PostCampaignSuggestion.confirmed_at.is_(None),
                PostCampaignSuggestion.dismissed_at.is_(None),
            ),
        ),
        # --- Inferred pipeline health ---
        "metric_sync_stale": await _scalar_int(
            db,
            select(func.count(SocialPost.id))
            .join(Organization, Organization.id == SocialPost.org_id)
            .join(User, User.id == Organization.user_id)
            .outerjoin(
                OrgTiktokConnection,
                OrgTiktokConnection.org_id == SocialPost.org_id,
            )
            .where(
                SocialPost.posted_at >= metric_cutoff,
                SocialPost.media_product_type != SocialMediaProductType.STORY.value,
                SocialPost.metrics_frozen_at.is_(None),
                or_(
                    SocialPost.source_account.is_(None),
                    and_(
                        SocialPost.platform == Platform.INSTAGRAM.value,
                        User.instagram_user_id.is_not(None),
                        SocialPost.source_account == User.instagram_user_id,
                    ),
                    and_(
                        SocialPost.platform == Platform.TIKTOK.value,
                        OrgTiktokConnection.open_id.is_not(None),
                        SocialPost.source_account == OrgTiktokConnection.open_id,
                    ),
                ),
                or_(
                    SocialPost.metrics_updated_at.is_(None),
                    SocialPost.metrics_updated_at < stale_before,
                ),
            ),
        ),
        "token_cleanup_backlog": (
            await _scalar_int(
                db,
                select(func.count(EmailVerificationToken.id)).where(
                    or_(
                        EmailVerificationToken.used_at < cleanup_cutoff,
                        EmailVerificationToken.expires_at < cleanup_cutoff,
                    )
                ),
            )
            + await _scalar_int(
                db,
                select(func.count(BrandInviteToken.id)).where(
                    or_(
                        BrandInviteToken.used_at < cleanup_cutoff,
                        BrandInviteToken.expires_at < cleanup_cutoff,
                    )
                ),
            )
        ),
        # ``refresh_due_tokens`` rotates anything still-valid and <14 days out,
        # including the last day. Anything already expired (or past) means the
        # org needs reconnect — cron cannot help.
        "token_refresh_overdue": await _scalar_int(
            db,
            select(func.count(User.id)).where(
                User.portal_role == PortalRole.ORG.value,
                User.status != OrgUserStatus.ERASED.value,
                User.instagram_access_token.is_not(None),
                User.instagram_token_expires_at.is_not(None),
                User.instagram_token_expires_at <= now,
            ),
        ),
    }


# ── Overview ────────────────────────────────────────────────────────────────


async def get_overview(db: AsyncSession) -> dict[str, Any]:
    """Action-required queue counts plus the non-zero warning signals.

    Each queue carries the timestamp of its oldest item, not just a count — a
    queue of three that has been sitting for nine days is a different problem
    from three that arrived this morning.
    """

    now = utcnow()

    orgs_pending = await _count_and_oldest(
        db,
        select(func.count(User.id), func.min(User.created_at)).where(
            User.portal_role == PortalRole.ORG.value,
            User.status == OrgUserStatus.PENDING_APPROVAL.value,
        ),
    )
    brands_pending = await _count_and_oldest(
        db,
        select(func.count(Brand.id), func.min(Brand.created_at)).where(
            Brand.status == BrandStatus.PENDING_REVIEW.value
        ),
    )
    # Applications closed and seats still undecided or unsent: waiting on the
    # brand (or BUZZ). Ages from apply_close_at, when the ball entered their court.
    awaiting_decisions = await _count_and_oldest(
        db,
        select(func.count(Drop.id), func.min(Drop.apply_close_at)).where(
            *_attention_clause("awaiting_decisions", now), Drop.hidden_at.is_(None)
        ),
    )
    ig_changes_pending = await _count_and_oldest(
        db,
        select(func.count(OrgIgChangeRequest.id), func.min(OrgIgChangeRequest.created_at)).where(
            OrgIgChangeRequest.status == "pending"
        ),
    )
    brand_ig_changes_pending = await _count_and_oldest(
        db,
        select(
            func.count(BrandIgChangeRequest.id), func.min(BrandIgChangeRequest.created_at)
        ).where(BrandIgChangeRequest.status == "pending"),
    )
    shipping_changes_pending = await _count_and_oldest(
        db,
        select(
            func.count(OrgShippingChangeRequest.id),
            func.min(OrgShippingChangeRequest.created_at),
        ).where(OrgShippingChangeRequest.status == "pending"),
    )
    ig_bind_mismatch = await _count_and_oldest(
        db,
        select(func.count(Organization.id), func.min(Organization.ig_bind_mismatched_at))
        .join(User, User.id == Organization.user_id)
        .where(
            Organization.ig_bind_mismatched_at.is_not(None),
            Organization.ig_bind_mismatch_acked_at.is_(None),
            User.portal_role == PortalRole.ORG.value,
            User.status != OrgUserStatus.ERASED.value,
        ),
    )

    items: list[dict[str, Any]] = []
    change_rows = list(
        await db.execute(
            select(OrgIgChangeRequest, Organization, User)
            .join(Organization, Organization.id == OrgIgChangeRequest.org_id)
            .join(User, User.id == OrgIgChangeRequest.user_id)
            .where(
                OrgIgChangeRequest.status == "pending",
                User.status != OrgUserStatus.ERASED.value,
            )
        )
    )
    for req, org, user in change_rows:
        items.append(
            {
                "kind": "ig_change_pending",
                "id": req.id,
                "user_id": user.id,
                "org_name": org.org_name,
                "subtitle": (
                    f"@{req.current_handle} → @{req.requested_handle} "
                    f"({'rename' if req.kind == 'rename' else 'account switch'})"
                ),
                "href": f"/admin/ig-changes/{req.id}",
                "created_at": req.created_at,
            }
        )
    shipping_rows = list(
        await db.execute(
            select(OrgShippingChangeRequest, Organization, User)
            .join(Organization, Organization.id == OrgShippingChangeRequest.org_id)
            .join(User, User.id == OrgShippingChangeRequest.requester_user_id)
            .where(
                OrgShippingChangeRequest.status == "pending",
                OrgShippingChangeRequest.redacted_at.is_(None),
                User.status != OrgUserStatus.ERASED.value,
            )
        )
    )
    for req, org, user in shipping_rows:
        items.append(
            {
                "kind": "shipping_change_pending",
                "id": req.id,
                "user_id": user.id,
                "org_name": org.org_name,
                "subtitle": "Shipping address change requested",
                "href": f"/admin/changes/address/{req.id}",
                "created_at": req.created_at,
            }
        )
    brand_change_rows = list(
        await db.execute(
            select(BrandIgChangeRequest, Brand)
            .join(Brand, Brand.id == BrandIgChangeRequest.brand_id)
            .where(BrandIgChangeRequest.status == "pending")
        )
    )
    for req, brand in brand_change_rows:
        current = f"@{req.current_handle}" if req.current_handle else "—"
        items.append(
            {
                "kind": "brand_ig_change_pending",
                "id": req.id,
                "user_id": brand.user_id,
                "org_name": brand.brand_name,
                "subtitle": f"{current} → @{req.requested_handle}",
                "href": f"/admin/brands/{brand.id}",
                "created_at": req.created_at,
            }
        )
    mismatch_rows = list(
        await db.execute(
            select(Organization, User)
            .join(User, User.id == Organization.user_id)
            .where(
                Organization.ig_bind_mismatched_at.is_not(None),
                Organization.ig_bind_mismatch_acked_at.is_(None),
                User.portal_role == PortalRole.ORG.value,
                User.status != OrgUserStatus.ERASED.value,
            )
        )
    )
    for org, user in mismatch_rows:
        claimed = org.claimed_instagram_username or "—"
        bound = org.ig_bind_graph_username or user.instagram_username or "—"
        items.append(
            {
                "kind": "ig_bind_mismatch",
                "id": org.id,
                "user_id": user.id,
                "org_name": org.org_name,
                "subtitle": f"claimed @{claimed} connected as @{bound}",
                "href": f"/admin/orgs/{user.id}",
                "created_at": org.ig_bind_mismatched_at,
            }
        )
    items.sort(key=lambda row: row["created_at"] or now)

    stage = drop_stage_expr(now)
    stage_rows = await db.execute(
        select(stage, func.count(Drop.id)).where(Drop.hidden_at.is_(None)).group_by(stage)
    )
    by_stage: dict[str, int] = {name: int(n) for name, n in stage_rows.all()}

    counts = await _signal_counts(db, now)
    return {
        "generated_at": now,
        "stages": [{"stage": s, "count": by_stage.get(s.value, 0)} for s in DropStage],
        "queues": [
            {"key": "orgs_pending_approval", **orgs_pending},
            {"key": "orgs_ig_change_pending", **ig_changes_pending},
            {"key": "brands_ig_change_pending", **brand_ig_changes_pending},
            {"key": "orgs_shipping_change_pending", **shipping_changes_pending},
            {"key": "orgs_ig_bind_mismatch", **ig_bind_mismatch},
            {"key": "brands_pending_review", **brands_pending},
            {"key": "drops_awaiting_decisions", **awaiting_decisions},
        ],
        "warnings": [
            {"key": key, "count": counts[key]} for key in _OVERVIEW_WARNING_KEYS if counts[key] > 0
        ],
        "items": items,
    }


# ── Health ──────────────────────────────────────────────────────────────────


def _signal(
    key: str, count: int, *, ok: bool | None = None, detail: str | None = None
) -> dict[str, Any]:
    """Uniform signal shape so the frontend renders one row component.

    ``ok`` defaults to "nothing to act on", i.e. a zero count.
    """
    return {"key": key, "count": count, "ok": count == 0 if ok is None else ok, "detail": detail}


def _describe_age(value: datetime | None, now: datetime) -> str | None:
    if value is None:
        return None
    delta = now - (value if value.tzinfo else value.replace(tzinfo=timezone.utc))
    hours = delta.total_seconds() / 3600
    if hours < 1:
        return "under an hour ago"
    if hours < 48:
        return f"{int(hours)}h ago"
    return f"{int(hours // 24)}d ago"


async def get_health(db: AsyncSession) -> dict[str, Any]:
    """Inferred pipeline freshness, Instagram token buckets, and standing
    integrity / silent-loss counts."""

    now = utcnow()
    counts = await _signal_counts(db, now)

    last_runs = {
        row.job: row.last_finished
        for row in (
            await db.execute(
                select(JobRun.job, func.max(JobRun.finished_at).label("last_finished"))
                .where(JobRun.finished_at.is_not(None), JobRun.ok.is_(True))
                .group_by(JobRun.job)
            )
        ).all()
    }

    def _with_run_age(job: str, detail: str) -> str:
        age = _describe_age(last_runs.get(job), now)
        if age:
            return f"{detail}; last run {age}"
        return detail

    last_metric_sync = await db.scalar(select(func.max(SocialPost.metrics_updated_at)))
    metric_detail = _describe_age(last_metric_sync, now)
    pipeline = [
        _signal(
            JOB_METRIC_SYNC,
            counts["metric_sync_stale"],
            detail=_with_run_age(
                JOB_METRIC_SYNC,
                (
                    f"last refresh {metric_detail}"
                    if metric_detail
                    else "no post metrics recorded yet"
                ),
            ),
        ),
        _signal(
            JOB_TOKEN_CLEANUP,
            counts["token_cleanup_backlog"],
            detail=_with_run_age(
                JOB_TOKEN_CLEANUP,
                f"expired tokens past the {DEFAULT_GRACE_DAYS}-day sweep grace",
            ),
        ),
        _signal(
            JOB_TOKEN_REFRESH,
            counts["token_refresh_overdue"],
            detail=_with_run_age(
                JOB_TOKEN_REFRESH,
                "Instagram tokens at or past expiry",
            ),
        ),
    ]

    org_only = and_(
        User.portal_role == PortalRole.ORG.value,
        User.status != OrgUserStatus.ERASED.value,
    )
    has_token = and_(
        User.instagram_access_token.is_not(None),
        User.instagram_token_expires_at.is_not(None),
    )
    soon = now + timedelta(days=REFRESH_WINDOW_DAYS)
    missing, expired, _expiring_sql, _healthy_sql = (
        await db.execute(
            select(
                func.count().filter(
                    or_(
                        User.instagram_access_token.is_(None),
                        User.instagram_token_expires_at.is_(None),
                    )
                ),
                func.count().filter(and_(has_token, User.instagram_token_expires_at <= now)),
                func.count().filter(
                    and_(
                        has_token,
                        User.instagram_token_expires_at > now,
                        User.instagram_token_expires_at <= soon,
                    )
                ),
                func.count().filter(and_(has_token, User.instagram_token_expires_at > soon)),
            )
            .select_from(User)
            .where(org_only)
        )
    ).one()

    # Probe ciphertext for not-yet-expired tokens — a rotated
    # TOKEN_ENCRYPTION_KEY leaves future expires_at but dead blobs. Read-only:
    # clearing happens on login / jobs.
    undecryptable = 0
    healthy_adj = 0
    expiring_adj = 0
    probe_users = list(
        await db.scalars(
            select(User).where(
                org_only,
                has_token,
                User.instagram_token_expires_at > now,
            )
        )
    )
    for probe in probe_users:
        assert probe.instagram_access_token is not None
        exp = probe.instagram_token_expires_at
        assert exp is not None
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        try:
            decrypt_token(probe.instagram_access_token)
        except TokenDecryptionError:
            undecryptable += 1
            continue
        if exp <= soon:
            expiring_adj += 1
        else:
            healthy_adj += 1

    return {
        "generated_at": now,
        "pipeline": pipeline,
        "instagram_tokens": [
            # Healthy and expiring-soon are informational: the refresh job is
            # meant to handle the latter, so neither is actionable.
            _signal("healthy", healthy_adj, ok=True),
            _signal("expiring_soon", expiring_adj, ok=True),
            _signal("expired", int(expired or 0)),
            _signal("missing", int(missing or 0)),
            _signal("undecryptable", undecryptable),
        ],
        "integrity": [_signal(key, counts[key]) for key in _INTEGRITY_KEYS],
        "silent": [_signal(key, counts[key]) for key in _SILENT_KEYS],
    }


# ── Account detail ──────────────────────────────────────────────────────────


async def get_org_detail(db: AsyncSession, user_id: UUID) -> dict[str, Any]:
    """One org account: user identity, profile, application tally, and the
    verification-token state that explains a stuck onboarding."""

    row = (
        await db.execute(
            select(User, Organization)
            .outerjoin(Organization, Organization.user_id == User.id)
            .where(User.id == user_id, User.portal_role == PortalRole.ORG.value)
        )
    ).first()
    if row is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)
    user, org = row

    decisions: dict[str, int] = {}
    posts = linked_posts = 0
    if org is not None:
        decisions = {
            str(decision): int(count)
            for decision, count in (
                await db.execute(
                    select(DropApplication.decision, func.count(DropApplication.id))
                    .where(DropApplication.org_id == org.id)
                    .group_by(DropApplication.decision)
                )
            ).all()
        }
        posts = await _scalar_int(
            db, select(func.count(SocialPost.id)).where(SocialPost.org_id == org.id)
        )
        linked_posts = await _scalar_int(
            db,
            select(func.count(PostCampaignLink.id))
            .join(SocialPost, SocialPost.id == PostCampaignLink.post_id)
            .where(SocialPost.org_id == org.id),
        )

    pending_ig_change_id = None
    if org is not None:
        pending_ig_change_id = await db.scalar(
            select(OrgIgChangeRequest.id).where(
                OrgIgChangeRequest.org_id == org.id,
                OrgIgChangeRequest.status == "pending",
            )
        )

    now = utcnow()
    latest_token = (
        await db.scalars(
            select(EmailVerificationToken)
            .where(EmailVerificationToken.user_id == user.id)
            .order_by(EmailVerificationToken.created_at.desc())
            .limit(1)
        )
    ).first()
    live_tokens = await _scalar_int(
        db,
        select(func.count(EmailVerificationToken.id)).where(
            EmailVerificationToken.user_id == user.id,
            EmailVerificationToken.used_at.is_(None),
            EmailVerificationToken.expires_at > now,
        ),
    )

    erased = user.status == OrgUserStatus.ERASED.value
    connect_action = await org_connect_action(db, user)
    tiktok_connection = None
    if org is not None and not erased:
        from app.services.tiktok_link import (
            get_connection_for_org,
            project_tiktok_profile,
        )

        tiktok_connection = await get_connection_for_org(db, org.id)
        # The typed handle is the manual fallback. Keep showing the stored
        # value so an admin can see what reappears after disconnect; the
        # linked username is on ``tiktok_profile.handle``.
        tiktok_effective = org.tiktok_handle
        tiktok_profile_wire = project_tiktok_profile(tiktok_connection)
    else:
        tiktok_effective = None
        tiktok_profile_wire = None
    return {
        "user_id": user.id,
        "org_id": org.id if org is not None else None,
        "status": user.status,
        "instagram_reconnect_required": connect_action == "switch",
        "instagram_connect_required": connect_action == "initial",
        "org_name": ((TOMBSTONE_ORG_NAME if erased else org.org_name) if org is not None else None),
        "university": "" if erased else (org.university if org is not None else None),
        "category": None if erased else (org.category if org is not None else None),
        "instagram_handle": None if erased else user.instagram_username,
        "instagram_handle_confirmed": (
            False if erased else (org.instagram_handle_confirmed if org is not None else False)
        ),
        "claimed_instagram_username": (
            None if erased else (org.claimed_instagram_username if org is not None else None)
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
        "instagram_username": None if erased else user.instagram_username,
        "tiktok_handle": None if erased else tiktok_effective,
        "tiktok_profile": None if erased else tiktok_profile_wire,
        "follower_count": None if erased else (org.follower_count if org is not None else None),
        "member_count": None if erased else (org.member_count if org is not None else None),
        "city": None if erased else (org.city if org is not None else None),
        "state": None if erased else (org.state if org is not None else None),
        "contact_name": None if erased else (org.contact_name if org is not None else None),
        "delivery_address": None if erased else (org.delivery_address if org is not None else None),
        "edu_email": None if erased else user.edu_email,
        "email_verified_at": None if erased else user.email_verified_at,
        "approved_at": None if erased else (org.approved_at if org is not None else None),
        "created_at": user.created_at,
        "last_login_at": user.last_login_at,
        "instagram_token_expires_at": None if erased else user.instagram_token_expires_at,
        "instagram_token_refreshed_at": None if erased else user.instagram_token_refreshed_at,
        "impersonatable": user.status == OrgUserStatus.ACTIVE.value,
        "applications": {
            "applied": decisions.get(ApplicationDecision.APPLIED.value, 0),
            "accepted": decisions.get(ApplicationDecision.ACCEPTED.value, 0),
            "denied": decisions.get(ApplicationDecision.DENIED.value, 0),
        },
        "post_count": posts,
        "linked_post_count": linked_posts,
        "pending_ig_change_request_id": pending_ig_change_id,
        "verification": {
            "live_token_count": live_tokens,
            "latest_expires_at": latest_token.expires_at if latest_token else None,
            "latest_used_at": latest_token.used_at if latest_token else None,
        },
    }


async def get_brand_detail(db: AsyncSession, brand_id: UUID) -> dict[str, Any]:
    """One brand account: profile, the three-way status split, invite-token
    state, and the drops it owns."""

    row = (
        await db.execute(
            select(Brand, User).join(User, User.id == Brand.user_id).where(Brand.id == brand_id)
        )
    ).first()
    if row is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Brand not found.", status_code=404)
    brand, user = row

    latest_invite = (
        await db.scalars(
            select(BrandInviteToken)
            .where(BrandInviteToken.brand_id == brand.id)
            .order_by(BrandInviteToken.created_at.desc())
            .limit(1)
        )
    ).first()

    drops = await list_drops(db, brand_id=brand.id, include_hidden=True)
    pending_ig_change = await pending_ig_change_for_brand(db, brand.id)

    return {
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
        "created_at": brand.created_at,
        "last_login_at": user.last_login_at,
        "impersonatable": user.status == OrgUserStatus.ACTIVE.value,
        "pending_ig_change": pending_ig_change,
        "invite": {
            "issued_at": latest_invite.created_at if latest_invite else None,
            "expires_at": latest_invite.expires_at if latest_invite else None,
            # Ambiguous by construction: create_brand_invite stamps used_at both
            # on redemption and when superseding a re-issue. The row alone
            # cannot tell them apart, so pair it with password_set.
            "used_at": latest_invite.used_at if latest_invite else None,
        },
        "drops": drops,
    }


# ── Drops ───────────────────────────────────────────────────────────────────


async def list_drops(
    db: AsyncSession,
    *,
    stage: list[str] | None = None,
    attention: list[str] | None = None,
    brand_id: UUID | None = None,
    published: str | None = None,
    hidden: bool = False,
    include_hidden: bool = False,
) -> list[dict[str, Any]]:
    """Drops with their applicant tallies, newest first.

    ``stage`` / ``attention`` accept zero-or-more values (repeated query keys).
    Within a dimension values OR; across dimensions they AND. Empty/omitted
    means no filter on that dimension. Overview badges deep-link with a single
    attention value.

    ``published`` is ``draft`` | ``published`` | None (all).
    Default omits hidden drops. ``hidden=True`` returns only hidden rows.
    ``include_hidden=True`` (admin brand detail) returns both.
    """

    stages = list(stage or [])
    attentions = list(attention or [])
    known_stages = {member.value for member in DropStage}
    for value in stages:
        if value not in known_stages:
            raise BuzzAPIException(
                errors.VALIDATION_ERROR, f"Unknown drop stage: {value}.", status_code=400
            )
    for value in attentions:
        if value not in _ATTENTION_FILTERS:
            raise BuzzAPIException(
                errors.VALIDATION_ERROR, f"Unknown attention filter: {value}.", status_code=400
            )
    if published is not None and published not in ("draft", "published"):
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "published must be draft or published.",
            status_code=400,
        )

    applied_sq = (
        select(DropApplication.drop_id, func.count().label("n"))
        .where(DropApplication.decision == ApplicationDecision.APPLIED.value)
        .group_by(DropApplication.drop_id)
        .subquery()
    )
    accepted_sq = (
        select(DropApplication.drop_id, func.count().label("n"))
        .where(DropApplication.decision == ApplicationDecision.ACCEPTED.value)
        .group_by(DropApplication.drop_id)
        .subquery()
    )

    now = utcnow()
    stage_expr = drop_stage_expr(now)
    stmt = (
        select(
            Drop,
            Brand.brand_name,
            Brand.status,
            func.coalesce(applied_sq.c.n, 0),
            func.coalesce(accepted_sq.c.n, 0),
            stage_expr,
        )
        .join(Brand, Brand.id == Drop.brand_id)
        .outerjoin(applied_sq, applied_sq.c.drop_id == Drop.id)
        .outerjoin(accepted_sq, accepted_sq.c.drop_id == Drop.id)
        .order_by(Drop.created_at.desc())
    )
    if stages:
        stmt = stmt.where(stage_expr.in_(stages))
    if brand_id is not None:
        stmt = stmt.where(Drop.brand_id == brand_id)
    if published == "draft":
        stmt = stmt.where(Drop.published_at.is_(None))
    elif published == "published":
        stmt = stmt.where(Drop.published_at.isnot(None))
    if hidden:
        stmt = stmt.where(Drop.hidden_at.isnot(None))
    elif not include_hidden:
        stmt = stmt.where(Drop.hidden_at.is_(None))
    if attentions:
        stmt = stmt.where(or_(*[and_(*_attention_clause(a, now)) for a in attentions]))

    packed = list((await db.execute(stmt)).tuples().all())
    drop_ids = [row[0].id for row in packed]
    needs_ids: set[UUID] = set()
    if drop_ids:
        needs_ids = set(
            (
                await db.scalars(
                    select(Drop.id).where(
                        Drop.id.in_(drop_ids),
                        *unshipped_live_seat_clause(),
                    )
                )
            ).all()
        )
    return [
        {
            "id": drop.id,
            "brand_id": drop.brand_id,
            "brand_name": brand_name,
            "brand_status": brand_status,
            "title": drop.title,
            "stage": stage,
            "capacity_total": drop.capacity_total,
            "total_product_units": drop.total_product_units,
            "applied_count": int(applied_count),
            "accepted_count": int(accepted_count),
            "apply_open_at": drop.apply_open_at,
            "apply_close_at": drop.apply_close_at,
            "needs_tracking": drop.id in needs_ids,
            "campaign_hashtag": drop.campaign_hashtag,
            "wrapped_at": drop.wrapped_at,
            "published_at": drop.published_at,
            "hidden_at": drop.hidden_at,
            "drop_request_id": drop.drop_request_id,
            "created_at": drop.created_at,
        }
        for drop, brand_name, brand_status, applied_count, accepted_count, stage in packed
    ]


def _attention_clause(attention: str, now: datetime) -> tuple[Any, ...]:
    if attention == "awaiting_decisions":
        undecided_or_unsent = exists(
            select(DropApplication.id).where(
                DropApplication.drop_id == Drop.id,
                DropApplication.decision_sent_at.is_(None),
            )
        )
        return (
            drop_running(),
            Drop.apply_close_at < now,
            undecided_or_unsent,
        )
    return unshipped_live_seat_clause()


async def get_drop_detail(db: AsyncSession, drop_id: UUID) -> dict[str, Any]:
    """One drop with its applicants and full tracker history."""

    row = (
        await db.execute(
            select(Drop, Brand).join(Brand, Brand.id == Drop.brand_id).where(Drop.id == drop_id)
        )
    ).first()
    if row is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Drop not found.", status_code=404)
    drop, brand = row

    links_sq = (
        select(PostCampaignLink.application_id, func.count().label("n"))
        .join(DropApplication, DropApplication.id == PostCampaignLink.application_id)
        .where(DropApplication.drop_id == drop.id)
        .group_by(PostCampaignLink.application_id)
        .subquery()
    )
    frozen_sq = (
        select(
            PostCampaignLink.application_id,
            func.max(SocialPost.metrics_frozen_at).label("frozen_at"),
        )
        .join(SocialPost, SocialPost.id == PostCampaignLink.post_id)
        .join(DropApplication, DropApplication.id == PostCampaignLink.application_id)
        .where(DropApplication.drop_id == drop.id)
        .group_by(PostCampaignLink.application_id)
        .subquery()
    )
    applicant_rows = (
        await db.execute(
            select(
                DropApplication,
                Organization,
                User,
                func.coalesce(links_sq.c.n, 0),
                frozen_sq.c.frozen_at,
            )
            .join(Organization, Organization.id == DropApplication.org_id)
            .join(User, User.id == Organization.user_id)
            .outerjoin(links_sq, links_sq.c.application_id == DropApplication.id)
            .outerjoin(frozen_sq, frozen_sq.c.application_id == DropApplication.id)
            .where(DropApplication.drop_id == drop.id)
            .order_by(DropApplication.applied_at.asc())
        )
    ).all()
    application_ids = [application.id for application, _, _, _, _ in applicant_rows]
    shipment_map = await shipments_by_application_ids(db, application_ids)
    kit_map = await activation_kits_by_application_ids(db, application_ids)
    progress = await seat_progress(db, [row[0] for row in applicant_rows])
    applicants = []
    for application, org, org_user, linked, frozen_at in applicant_rows:
        erased = org_user.status == OrgUserStatus.ERASED.value
        applicants.append(
            {
                "id": application.id,
                "org_id": org.id,
                "user_id": org.user_id,
                "org_name": TOMBSTONE_ORG_NAME if erased else org.org_name,
                "university": "" if erased else org.university,
                "instagram_handle": None if erased else org_user.instagram_username,
                "follower_count": None if erased else org.follower_count,
                "delivery_address": None if erased else org.delivery_address,
                "shipping_city": None if erased else org.shipping_city,
                "shipping_state": None if erased else org.shipping_state,
                "account_erased": erased,
                "metrics_frozen_at": frozen_at,
                "decision": application.decision,
                "allocated_units": application.allocated_units,
                "pitch": None if erased else application.pitch,
                "shipments": shipment_map.get(application.id, []),
                "linked_post_count": int(linked or 0),
                "applied_at": application.applied_at,
                "decision_at": application.decision_at,
                "decision_sent_at": application.decision_sent_at,
                "added_by": application.added_by,
                "delivered_at": application.delivered_at,
                "end_reason": application.end_reason,
                "progress": progress[application.id],
                "activation_kit": kit_map.get(application.id),
            }
        )

    intent_rows = await list_intents_for_drop(db, drop)
    intent_org_ids = [intent.org_id for intent in intent_rows]
    orgs_by_id: dict[UUID, Organization] = {}
    if intent_org_ids:
        org_list = list(
            await db.scalars(select(Organization).where(Organization.id.in_(intent_org_ids)))
        )
        orgs_by_id = {org.id: org for org in org_list}
    intents = [
        {
            "id": intent.id,
            "org_id": intent.org_id,
            "org_name": orgs_by_id[intent.org_id].org_name if intent.org_id in orgs_by_id else "",
            "status": intent.status,
            "pitch": intent.pitch,
            "created_at": intent.created_at,
            "updated_at": intent.updated_at,
        }
        for intent in intent_rows
    ]

    events = [
        {"id": event.id, "stage": event.stage, "note": event.note, "occurred_at": event.occurred_at}
        for event in (
            await db.scalars(
                select(DropTrackerEvent)
                .where(DropTrackerEvent.drop_id == drop.id)
                .order_by(DropTrackerEvent.occurred_at.asc())
            )
        ).all()
    ]

    linked_posts = await _scalar_int(
        db,
        select(func.count(PostCampaignLink.id))
        .join(DropApplication, DropApplication.id == PostCampaignLink.application_id)
        .where(DropApplication.drop_id == drop.id),
    )
    pending_suggestions = await _scalar_int(
        db,
        select(func.count(PostCampaignSuggestion.id))
        .join(DropApplication, DropApplication.id == PostCampaignSuggestion.application_id)
        .where(
            DropApplication.drop_id == drop.id,
            PostCampaignSuggestion.confirmed_at.is_(None),
            PostCampaignSuggestion.dismissed_at.is_(None),
        ),
    )
    allocated = await _scalar_int(
        db,
        select(func.coalesce(func.sum(DropApplication.allocated_units), 0)).where(
            DropApplication.drop_id == drop.id,
            DropApplication.decision == ApplicationDecision.ACCEPTED.value,
        ),
    )

    return {
        "id": drop.id,
        "brand_id": brand.id,
        "brand_name": brand.brand_name,
        "brand_status": brand.status,
        "brand_instagram_handle": brand.instagram_handle,
        "title": drop.title,
        "description": drop.description,
        "image": drop.image,
        "location": drop.location,
        "stage": await drop_stage(db, drop),
        "capacity_total": drop.capacity_total,
        "total_product_units": drop.total_product_units,
        "allocated_units": allocated,
        "campaign_hashtag": drop.campaign_hashtag,
        "brand_can_edit_creative": drop.brand_can_edit_creative,
        "fulfillment_mode": drop.fulfillment_mode,
        "fulfillment_instructions": drop.fulfillment_instructions,
        "needs_tracking": (
            await db.scalar(
                select(Drop.id).where(Drop.id == drop.id, *unshipped_live_seat_clause())
            )
        )
        is not None,
        "apply_open_at": drop.apply_open_at,
        "apply_close_at": drop.apply_close_at,
        "wrapped_at": drop.wrapped_at,
        "canceled_at": drop.canceled_at,
        "published_at": drop.published_at,
        "hidden_at": drop.hidden_at,
        "drop_request_id": drop.drop_request_id,
        "created_at": drop.created_at,
        "linked_post_count": linked_posts,
        "pending_suggestion_count": pending_suggestions,
        "applicants": applicants,
        "intents": intents,
        "tracker_events": events,
    }
