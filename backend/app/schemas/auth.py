"""Pydantic request/response models for the auth surface.

See buzz-ops engineering/architecture.md §5.5.

Response models are nested inside the standard ``{ data, meta, error }``
envelope by the route layer (``api_response(data=...)``). The refresh token is
never serialized here — it rides the httpOnly cookie.

``TokenResponse`` / ``UserResponse`` / ``RefreshResponse`` stay plain
``BaseModel`` (snake_case wire: ``access_token``, ``portal_role``). Do **not**
convert them to ``CamelModel`` — that would break login/refresh clients.
"""

from __future__ import annotations

import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict

from app.schemas.common import CamelModel


class InstagramCallbackRequest(BaseModel):
    """Body for ``POST /api/auth/instagram/callback``."""

    code: str
    state: str


class TiktokCallbackRequest(BaseModel):
    """Body for ``POST /api/auth/tiktok/callback``."""

    code: str
    state: str


class TiktokCallbackResponse(CamelModel):
    """What the callback stored, so the UI can ask the org to confirm.

    ``mode`` is ``"new"`` for a first link and ``"reconnect"`` for an existing
    one; only a new link is worth confirming. ``open_id`` binds a later
    discard to the exact account this call created.
    """

    ok: bool = True
    mode: Literal["new", "reconnect"]
    open_id: str


class DevLoginRequest(BaseModel):
    """Body for the dev-only ``POST /api/auth/dev-login`` (both optional).

    With neither field set, the endpoint logs in the first seeded active org
    user — convenient for the Stage 4 frontend slice in local dev.
    """

    user_id: uuid.UUID | None = None
    instagram_user_id: str | None = None


class TestOrgLoginRequest(BaseModel):
    """No identity selection is accepted by the test-org login endpoint."""

    model_config = ConfigDict(extra="forbid")


class UserResponse(BaseModel):
    """Current-user payload returned by login + ``GET /api/auth/me`` (§6.2).

    ``impersonated_by`` is set only while an admin is viewing as this user; the
    SPA keys its exit banner off it.

    Two distinct Connect reasons, kept apart on purpose:

    * ``instagram_reconnect_required`` — an active org whose approved account
      switch released its credentials. The portal is closed until it binds.
    * ``instagram_connect_required`` — an unbound org still awaiting approval
      that has never connected Instagram. Nothing is closed; it simply has one
      step left, and ``approve_org`` refuses until it is done.
    """

    id: uuid.UUID
    portal_role: str
    status: str
    instagram_username: str | None = None
    email: str | None = None
    pending_edu_email: str | None = None
    instagram_reconnect_required: bool = False
    instagram_connect_required: bool = False
    impersonated_by: uuid.UUID | None = None
    impersonation_readonly: bool | None = None


class TokenResponse(BaseModel):
    """Login result. Refresh token rides the cookie, not this body."""

    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserResponse
    next: str | None = None
    prefill: str | None = None


class RefreshResponse(BaseModel):
    """Result of a successful ``POST /api/auth/refresh``.

    ``user`` mirrors the payload that ``GET /api/auth/me`` would return for the
    bearer we just minted. Serializing both from the same transaction lets the
    SPA bootstrap without a follow-up ``/me`` — closing the
    ``token_version`` mint-then-read race
    (see buzz-ops ``engineering/gaps/archive/auth.ci-session-restore-flake.md``).
    """

    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserResponse
