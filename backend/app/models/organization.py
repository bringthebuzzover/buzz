"""``organizations`` table — student-org profile.

Owns university + delivery address and related club metadata. ``user_id`` is
unique so one Buzz account maps to one org profile; deleting the user cascades.

Login identity lives on the user: ``users.edu_email`` and
``users.instagram_username`` (join via ``user_id``).
"""

from __future__ import annotations

import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base
from app.models.enums import OrgCategoryEnum


class Organization(Base):
    __tablename__ = "organizations"
    __table_args__ = (
        sa.Index(
            "ix_organizations_ig_bind_mismatch_open",
            "ig_bind_mismatched_at",
            postgresql_where=sa.text(
                "ig_bind_mismatched_at IS NOT NULL AND ig_bind_mismatch_acked_at IS NULL"
            ),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        sa.Uuid,
        sa.ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )

    org_name: Mapped[str] = mapped_column(sa.String(255), nullable=False)
    university: Mapped[str] = mapped_column(sa.String(255), nullable=False)
    tiktok_handle: Mapped[str | None] = mapped_column(sa.String(255), nullable=True)
    # SHA-256 hex digest of the pending TikTok OAuth state ``jti`` (one bind at a time).
    tiktok_oauth_pending_digest: Mapped[str | None] = mapped_column(sa.String(64), nullable=True)

    follower_count: Mapped[int | None] = mapped_column(sa.Integer, nullable=True)
    member_count: Mapped[int | None] = mapped_column(sa.Integer, nullable=True)
    # Org classification for brand-side applicant filtering (buzz-ops product/PRODUCT.md §5.3.1).
    category: Mapped[str | None] = mapped_column(OrgCategoryEnum, nullable=True)

    city: Mapped[str | None] = mapped_column(sa.String(255), nullable=True)
    state: Mapped[str | None] = mapped_column(sa.String(64), nullable=True)
    contact_name: Mapped[str | None] = mapped_column(sa.String(255), nullable=True)
    how_found: Mapped[str | None] = mapped_column(sa.String(16), nullable=True)
    how_found_other: Mapped[str | None] = mapped_column(sa.String(120), nullable=True)
    delivery_address: Mapped[str | None] = mapped_column(sa.Text, nullable=True)
    # Structured US ship-to. Null on legacy rows until the next profile save;
    # apply/create always writes these. Campus city/state are not collected.
    shipping_line1: Mapped[str | None] = mapped_column(sa.String(255), nullable=True)
    shipping_line2: Mapped[str | None] = mapped_column(sa.String(255), nullable=True)
    shipping_city: Mapped[str | None] = mapped_column(sa.String(255), nullable=True)
    shipping_state: Mapped[str | None] = mapped_column(sa.String(2), nullable=True)
    shipping_postal_code: Mapped[str | None] = mapped_column(sa.String(10), nullable=True)
    shipping_address_version: Mapped[int] = mapped_column(
        sa.Integer, nullable=False, server_default=sa.text("0")
    )

    # Claimed handle is unconfirmed until Connect Instagram binds Graph
    # identity (PRODUCT §6.1.1). Legacy rows may already be true.
    instagram_handle_confirmed: Mapped[bool] = mapped_column(
        sa.Boolean, nullable=False, server_default=sa.text("false")
    )
    # Frozen tester target from apply (or the requested @ after an approved
    # account switch). Live Graph @ lives on users.instagram_username.
    claimed_instagram_username: Mapped[str | None] = mapped_column(sa.String(255), nullable=True)
    ig_bind_mismatched_at: Mapped[datetime | None] = mapped_column(
        sa.DateTime(timezone=True), nullable=True
    )
    ig_bind_graph_username: Mapped[str | None] = mapped_column(sa.String(255), nullable=True)
    ig_bind_mismatch_acked_at: Mapped[datetime | None] = mapped_column(
        sa.DateTime(timezone=True), nullable=True
    )

    approved_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )
