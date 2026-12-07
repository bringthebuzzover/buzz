"""Shared activation-kit payload (admin, org campaigns, brand drop detail)."""

from __future__ import annotations

import uuid
from urllib.parse import urlparse

from pydantic import Field, field_validator

from app.schemas.common import CamelModel


class ActivationKitItem(CamelModel):
    id: uuid.UUID
    code: str | None
    url: str | None
    instructions: str | None


class AdminUpsertActivationKitRequest(CamelModel):
    """Bounds match the columns so an oversized value is a 422, not a DB error.

    Blank/whitespace-only values normalize to ``None`` — a kit row holding only
    blanks would mark a seat Ready with nothing to show the org.
    """

    code: str | None = Field(default=None, max_length=120)
    url: str | None = Field(default=None, max_length=1024)
    instructions: str | None = Field(default=None, max_length=2000)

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
