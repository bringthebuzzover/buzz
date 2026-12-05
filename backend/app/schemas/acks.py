"""Small typed success payloads for mutation/ack endpoints.

Replaces ad-hoc ``camelize(dict)`` / ``{"ok": True}`` returns so OpenAPI can
describe ``data`` via ``DataResponse[T]``. Wire stays camelCase through
``CamelModel``.
"""

from __future__ import annotations

import uuid

from pydantic import Field

from app.models.enums import DropStage
from app.schemas.common import CamelModel


class InstagramBindStartResponse(CamelModel):
    authorize_url: str


class TiktokBindStartResponse(CamelModel):
    authorize_url: str


class TiktokDisconnectResponse(CamelModel):
    revoked: bool


class OkResponse(CamelModel):
    """Generic success ack (logout, notify, unlink, dismiss, password flows)."""

    ok: bool = True


class HealthStatusResponse(CamelModel):
    status: str
    version: str


class PublicConfigResponse(CamelModel):
    brand_self_registration_enabled: bool
    """Feature flags resolved by the API. A key absent from this map is off."""
    features: dict[str, bool] = Field(default_factory=dict)


class InstagramDeauthorizeResponse(CamelModel):
    """Meta deauthorize webhook ack. ``reason`` set on acknowledged no-ops."""

    ok: bool = True
    revoked: bool
    reason: str | None = None


class VerifyEmailResponse(CamelModel):
    """Onboarding verify may also mint a session (``access_token`` + ``user``)."""

    status: str
    access_token: str | None = None
    token_type: str | None = None
    user: dict[str, object] | None = None


class ResendVerificationResponse(CamelModel):
    email_sent_to: str


class RotateEduEmailResponse(CamelModel):
    email_sent_to: str
    pending_edu_email: str
    status: str


class CancelPendingEduEmailResponse(CamelModel):
    ok: bool = True
    status: str


class OrgOnboardingResponse(CamelModel):
    org_id: uuid.UUID
    status: str
    email_sent_to: str
    email_queued: bool


class BrandApplyResponse(CamelModel):
    brand_id: uuid.UUID
    status: str


class SendDecisionsResponse(CamelModel):
    """How many drafted decisions just went out."""

    accepted_count: int
    denied_count: int


class ClearInstagramTokenResponse(CamelModel):
    user_id: uuid.UUID
    instagram_token_cleared: bool


class AdminDropHideRequest(CamelModel):
    """Title confirm plus optional brand withdrawn email (PRODUCT §5.2.2)."""

    confirm: str
    notify_brand: bool = False


class AdminDeleteSeatRequest(CamelModel):
    """Typed confirm. The word ``delete`` — erased orgs no longer have a handle."""

    confirm: str


class AdminDeleteSeatResponse(CamelModel):
    drop_id: uuid.UUID
    application_id: uuid.UUID
    org_id: uuid.UUID
    posts_removed: int
    shipments_removed: int


class AdminOrgEraseRequest(CamelModel):
    """Typed confirm payload — Instagram handle only (PRODUCT §3.1.2)."""

    confirm: str


class AdminOrgEraseResponse(CamelModel):
    user_id: uuid.UUID
    status: str
    email_queued: bool
    email_to_domain: str | None = None


class AdminBrandEraseRequest(CamelModel):
    """Typed confirm payload — company email (PRODUCT §3.1.3)."""

    confirm: str


class AdminBrandEraseResponse(CamelModel):
    brand_id: uuid.UUID
    status: str
    email_queued: bool
    email_to_domain: str | None = None


class AdminOrgStatusResponse(CamelModel):
    org_id: uuid.UUID
    status: str
    email_queued: bool | None = None


class AdminResendConnectAllResponse(CamelModel):
    """Bulk Connect scheduling counts; delivery failures are logged after the response."""

    targeted: int
    queued: int
    failed: int
    skipped: int


class AdminBrandStatusResponse(CamelModel):
    brand_id: uuid.UUID
    status: str


class AdminBrandInviteResponse(CamelModel):
    """Approve / create-with-approve / resend-invite (may include email_queued)."""

    brand_id: uuid.UUID
    status: str
    email_queued: bool | None = None


class DropStageResponse(CamelModel):
    """A drop's computed stage after a lifecycle action (wrap / unwrap / cancel)."""

    drop_id: uuid.UUID
    stage: DropStage


class AdminCancelDropRequest(CamelModel):
    """Typed confirm: the drop title (cancel is final, D-11)."""

    confirm: str


class DeliveredRequest(CamelModel):
    """Set or clear the seat's delivered fact."""

    delivered: bool


class AdminComposeEmailRequest(CamelModel):
    """Subject + body only — To is the profile email, never client-supplied."""

    subject: str
    body: str


class AdminComposeEmailResponse(CamelModel):
    ok: bool = True
    to: str
    cc: list[str]


class AdminAddOrgRequest(CamelModel):
    """Late-add an org onto a published, unhidden, unfinished drop."""

    org_id: uuid.UUID
    allocated_units: int | None = Field(default=None, ge=0)
    email_org: bool = False
    email_brand: bool = False


class AdminAddOrgResponse(CamelModel):
    application_id: uuid.UUID
    org_id: uuid.UUID
    never_applied: bool
    portal_ready: bool
    email_org_queued: bool | None = None
    email_brand_queued: bool | None = None


class AdminSyncAutolinkResponse(CamelModel):
    orgs: int
    posts_discovered: int
    posts_refreshed: int
    failures: int
    skipped_token: int
    skipped_story: int
    applications_scanned: int
    posts_scanned: int
    suggestions_created: int
    suggestions_healed: int
