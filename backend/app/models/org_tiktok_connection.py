"""``org_tiktok_connections`` — optional OAuth link for an org's TikTok profile.

One row per org (``org_id`` is the primary key). ``open_id`` is globally unique
so the same TikTok account cannot be bound to two orgs at once. Manual
``organizations.tiktok_handle`` is preserved separately; the effective display
handle comes from the connection when linked.
"""

from __future__ import annotations

import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class OrgTiktokConnection(Base):
    __tablename__ = "org_tiktok_connections"
    __table_args__ = (sa.UniqueConstraint("open_id", name="uq_org_tiktok_connections_open_id"),)

    org_id: Mapped[uuid.UUID] = mapped_column(
        sa.Uuid,
        sa.ForeignKey("organizations.id", ondelete="CASCADE"),
        primary_key=True,
    )
    open_id: Mapped[str] = mapped_column(sa.String(255), nullable=False)
    provider_username: Mapped[str | None] = mapped_column(sa.String(255), nullable=True)
    granted_scopes: Mapped[str | None] = mapped_column(sa.Text, nullable=True)
    access_token: Mapped[str] = mapped_column(sa.Text, nullable=False)
    refresh_token: Mapped[str | None] = mapped_column(sa.Text, nullable=True)
    access_token_expires_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False
    )
    refresh_token_expires_at: Mapped[datetime | None] = mapped_column(
        sa.DateTime(timezone=True), nullable=True
    )
    reconnect_required: Mapped[bool] = mapped_column(
        sa.Boolean, nullable=False, server_default=sa.text("false")
    )
    avatar_url: Mapped[str | None] = mapped_column(sa.String(2048), nullable=True)
    display_name: Mapped[str | None] = mapped_column(sa.String(255), nullable=True)
    bio_description: Mapped[str | None] = mapped_column(sa.Text, nullable=True)
    profile_deep_link: Mapped[str | None] = mapped_column(sa.String(2048), nullable=True)
    is_verified: Mapped[bool | None] = mapped_column(sa.Boolean, nullable=True)
    follower_count: Mapped[int | None] = mapped_column(sa.BigInteger, nullable=True)
    following_count: Mapped[int | None] = mapped_column(sa.BigInteger, nullable=True)
    likes_count: Mapped[int | None] = mapped_column(sa.BigInteger, nullable=True)
    video_count: Mapped[int | None] = mapped_column(sa.BigInteger, nullable=True)
    profile_synced_at: Mapped[datetime | None] = mapped_column(
        sa.DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True),
        nullable=False,
        server_default=sa.func.now(),
        onupdate=sa.func.now(),
    )
