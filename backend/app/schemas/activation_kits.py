"""Shared activation-kit payload (admin, brand, org campaigns)."""

from __future__ import annotations

import uuid
from urllib.parse import urlparse

from pydantic import Field, field_validator

from app.schemas.common import CamelModel

# Both actors write the same two payloads; the service enforces the mode.
INSTRUCTIONS_MAX = 2000


class ActivationKitItem(CamelModel):
    id: uuid.UUID
    code: str | None
    url: str | None
    instructions: str | None


class ActivationKitUpsertRequest(CamelModel):
    """Bounds match the columns so an oversized value is a 422, not a DB error.

    Blank/whitespace-only values normalize to ``None``. Which field is legal
    depends on ``drops.fulfillment_mode`` and is checked in the service
    (``app.services.activation_kits.upsert_activation_kit``).
    """

    code: str | None = Field(default=None, max_length=120)
    url: str | None = Field(default=None, max_length=1024)
    instructions: str | None = Field(default=None, max_length=INSTRUCTIONS_MAX)

    @field_validator("code", "url", "instructions", mode="before")
    @classmethod
    def _blank_to_none(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value

    @field_validator("url")
    @classmethod
    def _http_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if any(ch.isspace() for ch in value):
            raise ValueError("Link must not contain whitespace")
        parsed = urlparse(value)
        if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
            raise ValueError("Link must be a valid https:// or http:// URL")
        return value


class FulfillmentInstructionsPatch(CamelModel):
    """Brand/admin write of the drop-wide activation guidance (all modes)."""

    instructions: str | None = Field(default=None, max_length=INSTRUCTIONS_MAX)

    @field_validator("instructions", mode="before")
    @classmethod
    def _blank_to_none(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value
