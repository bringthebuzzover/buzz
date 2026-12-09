"""Admin endpoint schemas (buzz-ops engineering/architecture.md §5.1, §8.5).

Read schemas here mirror :mod:`app.services.admin_read`. Datetimes serialize to
epoch-ms like the rest of the API so the React hooks consume them without
remapping.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from typing import Annotated, Any, Literal

from pydantic import (
    BeforeValidator,
    ConfigDict,
    Field,
    field_serializer,
    field_validator,
)
from pydantic.alias_generators import to_camel

from app.models.enums import DropStage, FulfillmentIntent, FulfillmentMode, SeatProgress
from app.schemas.activation_kits import INSTRUCTIONS_MAX as _INSTRUCTIONS_MAX
from app.schemas.activation_kits import ActivationKitItem
from app.schemas.auth import UserResponse
from app.schemas.common import CamelModel, to_epoch_ms, to_epoch_ms_required
from app.schemas.orgs import OrgTiktokProfileResponse
from app.schemas.shipments import ShipmentItem


def _epoch_ms_to_aware(value: Any) -> Any:
    """Convert wire epoch-ms int → aware UTC datetime; pass None through."""
    if value is None:
        return None
    if isinstance(value, bool) or isinstance(value, float):
        raise ValueError("must be an epoch-ms integer")
    if isinstance(value, datetime):
        return value
    if not isinstance(value, int):
        raise ValueError("must be an epoch-ms integer")
    return datetime.fromtimestamp(value / 1000.0, tz=timezone.utc)


class AdminDropConfigPatch(CamelModel):
    """Admin logistics + creative patch (omit = leave alone; explicit null = 422).

    Creative fields (title/description/image/location) are patchable after
    publish. ``brand_can_edit_creative`` is not logistics and is patchable at
    any stage. Window fields accept epoch-ms integers on the wire.
    """

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    capacity_total: int | None = Field(default=None, ge=1)
    apply_open_at: Annotated[datetime | None, BeforeValidator(_epoch_ms_to_aware)] = None
    apply_close_at: Annotated[datetime | None, BeforeValidator(_epoch_ms_to_aware)] = None
    total_product_units: int | None = Field(default=None, ge=1)
    campaign_hashtag: str | None = None
    brand_can_edit_creative: bool | None = None
    fulfillment_mode: FulfillmentMode | None = None
    fulfillment_instructions: str | None = Field(default=None, max_length=_INSTRUCTIONS_MAX)
    title: str | None = None
    description: str | None = None
    image: str | None = None
    location: str | None = None

    @field_validator(
        "capacity_total",
        "apply_open_at",
        "apply_close_at",
        "brand_can_edit_creative",
        "fulfillment_mode",
    )
    @classmethod
    def _required_not_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("must not be null")
        return value

    @field_validator("apply_open_at", "apply_close_at")
    @classmethod
    def _reject_naive(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("must be timezone-aware")
        return value

    @field_validator("title", "description", "image", "location")
    @classmethod
    def _creative_not_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("must not be null")
        return value

    @field_validator("fulfillment_instructions", mode="before")
    @classmethod
    def _instructions_blank_to_none(cls, value: object) -> object:
        # Unlike logistics fields, an explicit null clears the guidance.
        if isinstance(value, str):
            return value.strip() or None
        return value

    @field_validator("image")
    @classmethod
    def _reject_placeholder_image(cls, value: str | None) -> str | None:
        if value is None:
            return value
        if not value.startswith("https://"):
            raise ValueError("image must be an https:// URL")
        if "placehold.co" in value.lower():
            raise ValueError("placeholder images are not allowed")
        return value


class AdminDropCreateRequest(CamelModel):
    """Admin-minted unpublished draft drop.

    ``extra="forbid"`` so a typo'd or stray key is a 422 instead of being
    silently dropped, matching the other admin request bodies.
    """

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    title: str
    description: str
    image: Annotated[str, Field(pattern=r"^https://")]
    location: str
    capacity_total: int = Field(ge=1)
    apply_open_at: Annotated[datetime, BeforeValidator(_epoch_ms_to_aware)]
    apply_close_at: Annotated[datetime, BeforeValidator(_epoch_ms_to_aware)]
    total_product_units: int | None = Field(default=None, ge=1)
    campaign_hashtag: str | None = None
    drop_request_id: uuid.UUID | None = None
    brand_can_edit_creative: bool = False
    # Omitted → the drop keeps today's physical default. ``unsure`` is not a
    # mode; the client maps that request intent to ``physical`` before create.
    fulfillment_mode: FulfillmentMode | None = None

    @field_validator("apply_open_at", "apply_close_at")
    @classmethod
    def _reject_naive_create(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise ValueError("must be timezone-aware")
        return value

    @field_validator("image")
    @classmethod
    def _reject_placeholder_image(cls, value: str) -> str:
        if "placehold.co" in value.lower():
            raise ValueError("placeholder images are not allowed")
        return value


class AdminDropRequestItem(CamelModel):
    id: uuid.UUID
    brand_id: uuid.UUID
    brand_name: str
    message: str
    product: str | None
    fulfillment_intent: FulfillmentIntent | None
    title: str | None
    location: str | None
    target_date: date | None
    org_count: int | None
    units_per_org: int | None
    campaign_hashtag: str | None
    notes: str | None
    status: str
    converted_drop_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime

    @field_serializer("created_at", "updated_at")
    def _epoch(self, value: datetime) -> int:
        return to_epoch_ms_required(value)


class AdminCreateBrandRequest(CamelModel):
    """Admin-provisioned brand (works when public self-reg is off)."""

    brand_name: str
    company_email: str
    instagram_handle: str | None = None
    intent_message: str | None = None
    approve_now: bool = False

    @field_validator("company_email")
    @classmethod
    def _valid_email(cls, v: str) -> str:
        v = v.strip().lower()
        if "@" not in v or "." not in v.split("@")[-1] or len(v) > 320:
            raise ValueError("Invalid email address")
        return v


class ImpersonateRequest(CamelModel):
    """Optional continuation of an existing View-as session.

    ``started_at`` is the original mint time in epoch milliseconds. When it is
    set, the intent cookie expires at that time plus the intent TTL, and a
    continuation past the window is refused. Omit it to start a new session
    (the admin View-as button).
    """

    started_at: int | None = None


class ViewAsResumeRequest(CamelModel):
    """Portal the page is asking to restore.

    Resume mints only when the intent cookie's role matches. A brand intent
    opened on an org URL is not a session for that page.
    """

    role: Literal["org", "brand"]


class ImpersonateResponse(CamelModel):
    """Result of ``POST /api/admin/impersonate/{user_id}``.

    Access token only — no refresh cookie is set, so the admin's own session
    survives and "Exit impersonation" is a pure client-side drop.
    """

    access_token: str
    token_type: str = "bearer"
    user: UserResponse
    readonly: bool


# ── Overview ────────────────────────────────────────────────────────────────


class AdminQueueItem(CamelModel):
    """One action-required queue. ``oldest_at`` is what makes a count
    actionable — three items sitting nine days is not three from this morning."""

    key: str
    count: int
    oldest_at: datetime | None

    @field_serializer("oldest_at")
    def _epoch(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class AdminWarningItem(CamelModel):
    key: str
    count: int


class AdminAttentionItem(CamelModel):
    """One Instagram identity row on Overview Needs a look."""

    kind: str
    id: uuid.UUID
    user_id: uuid.UUID
    org_name: str | None = None
    subtitle: str
    href: str
    created_at: datetime

    @field_serializer("created_at")
    def _epoch(self, value: datetime) -> int | None:
        return to_epoch_ms(value)


class AdminStageCount(CamelModel):
    """Visible drops in one computed stage (Overview tiles)."""

    stage: DropStage
    count: int


class AdminOverviewResponse(CamelModel):
    test_org_login_enabled: bool = False
    generated_at: datetime
    queues: list[AdminQueueItem]
    stages: list[AdminStageCount] = []
    warnings: list[AdminWarningItem]
    items: list[AdminAttentionItem] = []

    @field_serializer("generated_at")
    def _epoch(self, value: datetime) -> int | None:
        return to_epoch_ms(value)


# ── Health ──────────────────────────────────────────────────────────────────


class AdminSignal(CamelModel):
    """One health signal. ``ok`` means "nothing to act on", which for most
    signals is a zero count but not for the informational token buckets."""

    key: str
    count: int
    ok: bool
    detail: str | None = None


class AdminHealthResponse(CamelModel):
    generated_at: datetime
    pipeline: list[AdminSignal]
    instagram_tokens: list[AdminSignal]
    integrity: list[AdminSignal]
    silent: list[AdminSignal]

    @field_serializer("generated_at")
    def _epoch(self, value: datetime) -> int | None:
        return to_epoch_ms(value)


# ── Accounts ────────────────────────────────────────────────────────────────


class AdminOrgItem(CamelModel):
    """A row in ``GET /api/admin/orgs``.

    ``id`` (the ``organizations`` row) is nullable: ``pending_org_profile``
    users have not created a profile yet.
    """

    id: uuid.UUID | None
    user_id: uuid.UUID
    org_name: str | None
    university: str | None
    instagram_handle: str | None
    instagram_handle_confirmed: bool = False
    claimed_instagram_username: str | None = None
    ig_bind_graph_username: str | None = None
    ig_bind_mismatched_at: datetime | None = None
    ig_bind_mismatch_acked_at: datetime | None = None
    follower_count: int | None
    member_count: int | None
    category: str | None
    status: str
    instagram_reconnect_required: bool = False
    instagram_connect_required: bool = False
    edu_email: str | None
    email_verified_at: datetime | None
    approved_at: datetime | None
    last_login_at: datetime | None
    instagram_token_expires_at: datetime | None
    impersonatable: bool
    created_at: datetime

    @field_serializer(
        "email_verified_at",
        "approved_at",
        "last_login_at",
        "instagram_token_expires_at",
        "ig_bind_mismatched_at",
        "ig_bind_mismatch_acked_at",
        "created_at",
    )
    def _epoch(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class AdminBrandItem(CamelModel):
    """A row in ``GET /api/admin/brands``.

    ``status`` (brand) and ``user_status`` disagree on purpose — see
    :func:`app.services.admin.list_brands`.
    """

    id: uuid.UUID
    user_id: uuid.UUID
    brand_name: str
    company_email: str
    contact_name: str | None
    marketing_budget: str | None
    intent_message: str | None
    instagram_handle: str | None
    status: str
    user_status: str
    password_set: bool
    approved_at: datetime | None
    last_login_at: datetime | None
    impersonatable: bool
    ig_change_pending: bool = False
    created_at: datetime

    @field_serializer("approved_at", "last_login_at", "created_at")
    def _epoch(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class AdminApplicationTally(CamelModel):
    applied: int
    accepted: int
    denied: int


class AdminVerificationState(CamelModel):
    live_token_count: int
    latest_expires_at: datetime | None
    latest_used_at: datetime | None

    @field_serializer("latest_expires_at", "latest_used_at")
    def _epoch(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class AdminOrgApproveRequest(CamelModel):
    """Honor-system confirm that the Instagram Tester invite was sent."""

    tester_invite_confirmed: bool = False


class AdminIgChangeApproveRequest(CamelModel):
    """Admin chooses rename vs switch. Switch also requires tester confirm."""

    kind: str
    tester_invite_confirmed: bool = False


class AdminIgChangeRetargetRequest(CamelModel):
    """New handle for a switch ticket that is stuck waiting to reconnect."""

    requested_handle: str


class AdminIgChangeRequestItem(CamelModel):
    id: uuid.UUID
    org_id: uuid.UUID
    user_id: uuid.UUID
    org_name: str | None = None
    university: str | None = None
    edu_email: str | None = None
    user_status: str | None = None
    kind: str
    current_handle: str
    requested_handle: str
    reason: str
    status: str
    decided_kind: str | None = None
    decided_at: datetime | None = None
    created_at: datetime
    accepted_count: int | None = None
    linked_post_count: int | None = None
    live_drop_count: int | None = None
    finished_drop_count: int | None = None
    email_queued: bool | None = None

    @field_serializer("decided_at", "created_at")
    def _epoch(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class AdminShippingChangeRequestItem(CamelModel):
    id: uuid.UUID
    org_id: uuid.UUID
    requester_user_id: uuid.UUID
    reviewer_user_id: uuid.UUID | None = None
    org_name: str | None = None
    university: str | None = None
    edu_email: str | None = None
    current_address: dict[str, Any] | None
    requested_address: dict[str, Any] | None
    base_address_version: int
    reason: str | None
    status: str
    decision_reason: str | None = None
    active_drop_titles: list[str] = Field(default_factory=list)
    created_at: datetime
    decided_at: datetime | None = None

    @field_serializer("created_at", "decided_at")
    def _epoch(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class AdminShippingChangeDecision(CamelModel):
    decision_reason: str | None = None


class AdminOrgDetail(CamelModel):
    user_id: uuid.UUID
    org_id: uuid.UUID | None
    status: str
    instagram_reconnect_required: bool = False
    instagram_connect_required: bool = False
    org_name: str | None
    university: str | None
    category: str | None
    instagram_handle: str | None
    instagram_handle_confirmed: bool = False
    claimed_instagram_username: str | None = None
    ig_bind_graph_username: str | None = None
    ig_bind_mismatched_at: datetime | None = None
    ig_bind_mismatch_acked_at: datetime | None = None
    instagram_username: str | None
    tiktok_handle: str | None
    tiktok_profile: OrgTiktokProfileResponse | None = None
    follower_count: int | None
    member_count: int | None
    city: str | None
    state: str | None
    contact_name: str | None
    delivery_address: str | None
    edu_email: str | None
    email_verified_at: datetime | None
    approved_at: datetime | None
    created_at: datetime
    last_login_at: datetime | None
    instagram_token_expires_at: datetime | None
    instagram_token_refreshed_at: datetime | None
    impersonatable: bool
    applications: AdminApplicationTally
    post_count: int
    linked_post_count: int
    pending_ig_change_request_id: uuid.UUID | None = None
    verification: AdminVerificationState

    @field_serializer(
        "email_verified_at",
        "approved_at",
        "created_at",
        "last_login_at",
        "instagram_token_expires_at",
        "instagram_token_refreshed_at",
        "ig_bind_mismatched_at",
        "ig_bind_mismatch_acked_at",
    )
    def _epoch(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class AdminInviteState(CamelModel):
    """Latest brand invite token. ``used_at`` is ambiguous between redeemed and
    superseded, so read it alongside ``password_set``."""

    issued_at: datetime | None
    expires_at: datetime | None
    used_at: datetime | None

    @field_serializer("issued_at", "expires_at", "used_at")
    def _epoch(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class AdminDropItem(CamelModel):
    id: uuid.UUID
    brand_id: uuid.UUID
    brand_name: str
    brand_status: str
    title: str
    stage: DropStage
    capacity_total: int
    total_product_units: int | None
    applied_count: int
    accepted_count: int
    apply_open_at: datetime
    apply_close_at: datetime
    needs_tracking: bool
    campaign_hashtag: str | None
    wrapped_at: datetime | None = None
    published_at: datetime | None = None
    hidden_at: datetime | None = None
    drop_request_id: uuid.UUID | None = None
    created_at: datetime

    @field_serializer("apply_open_at", "apply_close_at", "created_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)

    @field_serializer("wrapped_at", "published_at", "hidden_at")
    def _epoch_optional(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class AdminBrandPendingIgChange(CamelModel):
    """Open brand handle-change ticket on ``AdminBrandDetail``."""

    id: uuid.UUID
    current_handle: str
    requested_handle: str
    reason: str
    created_at: datetime

    @field_serializer("created_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)


class AdminBrandIgChangeRequestItem(CamelModel):
    id: uuid.UUID
    brand_id: uuid.UUID
    user_id: uuid.UUID
    brand_name: str
    company_email: str
    current_handle: str
    requested_handle: str
    reason: str
    status: str
    decided_at: datetime | None = None
    created_at: datetime

    @field_serializer("created_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)

    @field_serializer("decided_at")
    def _epoch_optional(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class AdminBrandDetail(CamelModel):
    id: uuid.UUID
    user_id: uuid.UUID
    brand_name: str
    company_email: str
    contact_name: str | None
    marketing_budget: str | None
    intent_message: str | None
    instagram_handle: str | None
    status: str
    user_status: str
    password_set: bool
    approved_at: datetime | None
    created_at: datetime
    last_login_at: datetime | None
    impersonatable: bool
    pending_ig_change: AdminBrandPendingIgChange | None = None
    invite: AdminInviteState
    drops: list[AdminDropItem]

    @field_serializer("created_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)

    @field_serializer("approved_at", "last_login_at")
    def _epoch_optional(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


# ── Drops ───────────────────────────────────────────────────────────────────


class AdminApplicantItem(CamelModel):
    id: uuid.UUID
    org_id: uuid.UUID
    user_id: uuid.UUID
    org_name: str
    university: str
    instagram_handle: str | None
    follower_count: int | None
    delivery_address: str | None
    shipping_city: str | None
    shipping_state: str | None
    account_erased: bool = False
    metrics_frozen_at: datetime | None = None
    decision: str
    allocated_units: int | None
    pitch: str | None
    shipments: list[ShipmentItem]
    linked_post_count: int
    applied_at: datetime
    decision_at: datetime | None
    decision_sent_at: datetime | None = None
    added_by: Literal["apply", "late_add"] = "apply"
    delivered_at: datetime | None = None
    end_reason: str | None = None
    progress: SeatProgress | None = None
    activation_kit: ActivationKitItem | None = None

    @field_serializer("applied_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)

    @field_serializer("decision_at", "decision_sent_at", "delivered_at", "metrics_frozen_at")
    def _epoch_optional(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class AdminDropIntentItem(CamelModel):
    """Signup intent on a drop — not a brand applicant (PRODUCT §7.1)."""

    id: uuid.UUID
    org_id: uuid.UUID
    org_name: str
    status: str
    pitch: str | None
    created_at: datetime
    updated_at: datetime

    @field_serializer("created_at", "updated_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)


class AdminTrackerEventItem(CamelModel):
    id: uuid.UUID
    stage: str
    note: str | None
    occurred_at: datetime

    @field_serializer("occurred_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)


class AdminDropDetail(CamelModel):
    id: uuid.UUID
    brand_id: uuid.UUID
    brand_name: str
    brand_status: str
    brand_instagram_handle: str | None
    title: str
    description: str
    image: str
    location: str
    stage: DropStage
    capacity_total: int
    total_product_units: int | None
    allocated_units: int
    campaign_hashtag: str | None
    brand_can_edit_creative: bool
    fulfillment_mode: FulfillmentMode
    fulfillment_instructions: str | None = None
    needs_tracking: bool
    apply_open_at: datetime
    apply_close_at: datetime
    wrapped_at: datetime | None = None
    canceled_at: datetime | None = None
    published_at: datetime | None = None
    hidden_at: datetime | None = None
    drop_request_id: uuid.UUID | None = None
    created_at: datetime
    linked_post_count: int
    pending_suggestion_count: int
    applicants: list[AdminApplicantItem]
    intents: list[AdminDropIntentItem] = []
    tracker_events: list[AdminTrackerEventItem]

    @field_serializer("apply_open_at", "apply_close_at", "created_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)

    @field_serializer("wrapped_at", "canceled_at", "published_at", "hidden_at")
    def _epoch_optional(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)
