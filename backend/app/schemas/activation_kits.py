"""Shared activation-kit payload (admin, org campaigns, brand drop detail)."""

from __future__ import annotations

import uuid

from app.schemas.common import CamelModel


class ActivationKitItem(CamelModel):
    id: uuid.UUID
    code: str | None
    url: str | None
    instructions: str | None


class AdminUpsertActivationKitRequest(CamelModel):
    code: str | None = None
    url: str | None = None
    instructions: str | None = None
