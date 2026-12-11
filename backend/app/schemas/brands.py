"""Pydantic models for the brand surface (buzz-ops engineering/architecture.md §8.1–§8.4).

Responses are **camelCase** with **epoch-ms** datetimes (see ``schemas.common``)
so they match the frontend TypeScript types field-for-field.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import ConfigDict, Field, ValidationInfo, field_serializer, field_validator
from pydantic.alias_generators import to_camel

from app.marketing_budget import MarketingBudget
from app.models.enums import DropStage, FulfillmentMode, SeatProgress
from app.schemas.activation_kits import ActivationKitItem
from app.schemas.common import CamelModel, to_epoch_ms, to_epoch_ms_required
from app.schemas.how_found import HowFoundRequest
from app.schemas.posts import ReelsSkipRate
from app.schemas.shipments import ShipmentItem


class BrandApplyRequest(HowFoundRequest):
    """Public brand self-registration body for ``POST /api/brands/apply``."""

    contact_name: str
    brand_name: str
    company_email: str
    marketing_budget: MarketingBudget
    intent_message: str
    instagram_handle: str | None = None

    @field_validator("contact_name", "intent_message")
    @classmethod
    def _required_text(cls, v: str, info: ValidationInfo) -> str:
        v = v.strip()
        limit = 255 if info.field_name == "contact_name" else 2000
        if not v or len(v) > limit:
            raise ValueError(f"Must be non-empty and at most {limit} characters")
        return v

    @field_validator("company_email")
    @classmethod
    def _valid_email(cls, v: str) -> str:
        v = v.strip().lower()
        if "@" not in v or "." not in v.split("@")[-1] or len(v) > 320:
            raise ValueError("Invalid email address")
        return v

    @field_validator("brand_name")
    @classmethod
    def _non_empty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Must not be empty")
        return v.strip()


class BrandProfilePatch(CamelModel):
    """``PATCH /api/brands/me``. Omitted fields stay. ``instagramHandle`` and
    ``email`` are rejected (``extra=forbid``); handle changes are a request.
    """

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    brand_name: str | None = None

    @field_validator("brand_name")
    @classmethod
    def _brand_name(cls, value: object) -> str:
        if value is None:
            raise ValueError("must not be null")
        if not isinstance(value, str):
            raise ValueError("must be a string")
        stripped = value.strip()
        if not stripped:
            raise ValueError("must not be blank")
        if len(stripped) > 120:
            raise ValueError("must be at most 120 characters")
        return stripped


class BrandIgChangeRequestCreate(CamelModel):
    """Body for ``POST /api/brands/me/ig-change-requests``."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    requested_handle: str
    reason: str


class BrandIgChangeRequestResponse(CamelModel):
    id: uuid.UUID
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


class BrandIgChangeRequestState(CamelModel):
    """``GET /api/brands/me/ig-change-request``."""

    pending: BrandIgChangeRequestResponse | None = None
    latest: BrandIgChangeRequestResponse | None = None


class BrandProfileResponse(CamelModel):
    """Brand profile returned by ``GET /api/brands/me`` (architecture §5.1)."""

    id: uuid.UUID
    brand_name: str
    company_email: str
    intent_message: str | None
    instagram_handle: str | None
    status: str
    approved_at: datetime | None
    created_at: datetime

    @field_serializer("created_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)

    @field_serializer("approved_at")
    def _epoch_optional(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class BrandDropListItem(CamelModel):
    """One drop in ``GET /api/brands/me/drops`` with per-drop aggregate fields."""

    id: uuid.UUID
    brand_id: uuid.UUID
    brand_name: str
    title: str
    description: str
    image: str
    location: str
    capacity_total: int
    apply_open_at: datetime
    apply_close_at: datetime
    stage: DropStage
    total_product_units: int | None
    campaign_hashtag: str | None
    fulfillment_mode: FulfillmentMode
    created_at: datetime
    # Per-drop aggregate (from computeDropAggregate / metrics.ts)
    total_posts: int
    total_likes: int
    total_comments: int
    total_engagement: int
    total_reach: int

    @field_serializer("apply_open_at", "apply_close_at", "created_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)


class BrandDropPostItem(CamelModel):
    """One linked social post under an applicant (brand per-drop view, §5.3.1).

    The brand sees individual posts grouped by org (not just the per-org
    roll-up) so it can preview/attribute each contribution.
    """

    id: uuid.UUID
    url: str
    media_url: str | None
    thumbnail_url: str | None
    caption: str
    media_type: str
    media_product_type: str
    posted_at: datetime
    metrics_frozen_at: datetime | None = None
    # True when the post came from an account the org no longer has linked, so
    # its counts are final and will not refresh. Display-only. Same rule as
    # ``PostResponse.metrics_stale``.
    metrics_stale: bool = False
    likes: int
    comments: int
    platform: str
    # Stored media insights (same columns as ``PostResponse``). Null means
    # Graph omitted the metric or insights have not synced yet — not zero.
    reach: int | None
    views: int | None
    saved: int | None
    shares: int | None
    total_interactions: int | None
    profile_visits: int | None
    profile_activity: int | None
    follows: int | None
    ig_reels_avg_watch_time: int | None
    ig_reels_video_view_total_time: int | None
    reels_skip_rate: ReelsSkipRate

    @field_serializer("posted_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)

    @field_serializer("metrics_frozen_at")
    def _epoch_frozen(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class BrandDropDetailApplicant(CamelModel):
    """One applicant row in the brand drop detail view (§8.2)."""

    id: uuid.UUID
    drop_id: uuid.UUID
    org_id: uuid.UUID
    decision: str
    pitch: str | None
    shipments: list[ShipmentItem]
    allocated_units: int | None
    applied_at: datetime
    decision_at: datetime | None
    # Null until "Send decisions" (a drafted decision the org can't see yet).
    decision_sent_at: datetime | None
    delivered_at: datetime | None = None
    progress: SeatProgress | None = None
    activation_kit: ActivationKitItem | None = None
    # Joined org profile
    org_name: str
    university: str
    instagram_handle: str
    follower_count: int | None
    member_count: int | None
    category: str | None
    delivery_address: str | None
    account_erased: bool = False
    metrics_frozen_at: datetime | None = None
    # Attributed campaign totals (likes/comments from linked posts)
    attributed_post_count: int
    attributed_likes: int
    attributed_comments: int
    attributed_engagement: int
    # Individual linked posts, grouped under this org (§5.3.1)
    posts: list[BrandDropPostItem]

    @field_serializer("applied_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)

    @field_serializer("decision_at", "decision_sent_at", "delivered_at", "metrics_frozen_at")
    def _epoch_optional(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class BrandDropDetailResponse(CamelModel):
    """Full drop detail for the brand portal (§8.2)."""

    id: uuid.UUID
    brand_id: uuid.UUID
    brand_name: str
    title: str
    description: str
    image: str
    location: str
    capacity_total: int
    apply_open_at: datetime
    apply_close_at: datetime
    stage: DropStage
    total_product_units: int | None
    campaign_hashtag: str | None
    fulfillment_mode: FulfillmentMode
    fulfillment_instructions: str | None = None
    brand_can_edit_creative: bool
    created_at: datetime
    published_at: datetime | None = None
    applications: list[BrandDropDetailApplicant]
    # Same roll-up as the list endpoint so live-stage KPI cards don't crash.
    total_posts: int
    total_likes: int
    total_comments: int
    total_engagement: int
    total_reach: int

    @field_serializer("apply_open_at", "apply_close_at", "created_at")
    def _epoch_required(self, value: datetime) -> int:
        return to_epoch_ms_required(value)

    @field_serializer("published_at")
    def _epoch_optional(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class BrandDropCreativePatch(CamelModel):
    """Brand-owned title/description/image patch (omit = leave alone)."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    title: str | None = None
    description: str | None = None
    image: str | None = None

    @field_validator("title", "description", "image")
    @classmethod
    def _required_not_null_non_blank(cls, value: object) -> object:
        if value is None:
            raise ValueError("must not be null")
        if isinstance(value, str):
            stripped = value.strip()
            if not stripped:
                raise ValueError("must not be blank")
            return stripped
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


class SeatDecisionRequest(CamelModel):
    """Draft one seat's decision (``applied`` = back to undecided)."""

    decision: Literal["applied", "accepted", "denied"]
    allocated_units: int | None = Field(default=None, ge=0)


class AdminSeatDecisionRequest(CamelModel):
    """BUZZ sets any seat status. ``withdrew`` / ``removed`` end it at once;
    ``removed`` needs a ``reason``."""

    decision: Literal["applied", "accepted", "denied", "withdrew", "removed"]
    allocated_units: int | None = Field(default=None, ge=0)
    reason: str | None = Field(default=None, max_length=500)


class BrandAggregateResponse(CamelModel):
    """Aggregate metrics for a brand (§8.1)."""

    total_drops: int
    total_posts: int
    total_likes: int
    total_comments: int
    total_engagement: int
    total_reach: int
    total_orgs: int
    total_campuses: int


class EngagementSeriesPoint(CamelModel):
    """One bucket in the engagement/reach time series (§8.1).

    Both values are cumulative totals up to the bucket's end, so the last point
    equals the aggregate's ``total_engagement`` / ``total_reach``.
    """

    timestamp: int
    engagement: int
    reach: int


class BrandTopRegion(CamelModel):
    """Share of a brand's reported activity from one BEA region (§8.1).

    ``region`` is ``None`` for participants whose state is unknown (erased orgs
    and rows from before ship-to was collected); the client labels that bucket
    rather than hiding the activity.
    """

    region: str | None
    reach: int
    engagement: int
    post_count: int
