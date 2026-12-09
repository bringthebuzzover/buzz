"""``drops`` table — a single brand campaign offered to student orgs.

Brand display name lives on ``brands.brand_name`` (join via ``brand_id``).
Shipping is tracked per seat in ``drop_application_shipments`` (PRODUCT §3.1.1).

``total_product_units`` is nullable to distinguish two campaign modes
(architecture §3.2 + buzz-ops product/PRODUCT.md §4.1):

* ``NULL`` — **spot-only** selection. Brand just accepts/denies orgs.
* ``>= 1`` — **unit-allocated**. Brand must split units across accepted
  orgs; ``DropApplication.allocated_units`` becomes meaningful.
"""

from __future__ import annotations

import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base
from app.models.enums import FulfillmentMode, FulfillmentModeEnum


class Drop(Base):
    __tablename__ = "drops"
    __table_args__ = (
        sa.CheckConstraint("capacity_total >= 1", name="ck_drops_capacity_positive"),
        sa.CheckConstraint(
            "total_product_units IS NULL OR total_product_units >= 1",
            name="ck_drops_units_null_or_positive",
        ),
        sa.CheckConstraint(
            "apply_open_at < apply_close_at",
            name="ck_drops_apply_window_ordered",
        ),
        sa.Index("ix_drops_published_at", "published_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    brand_id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, sa.ForeignKey("brands.id"), nullable=False)

    title: Mapped[str] = mapped_column(sa.String(255), nullable=False)
    description: Mapped[str] = mapped_column(sa.Text, nullable=False)
    image: Mapped[str] = mapped_column(sa.String(1024), nullable=False)
    location: Mapped[str] = mapped_column(sa.String(255), nullable=False)

    capacity_total: Mapped[int] = mapped_column(sa.Integer, nullable=False)
    apply_open_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), nullable=False)
    apply_close_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), nullable=False)
    total_product_units: Mapped[int | None] = mapped_column(sa.Integer, nullable=True)
    campaign_hashtag: Mapped[str | None] = mapped_column(sa.String(255), nullable=True)
    brand_can_edit_creative: Mapped[bool] = mapped_column(
        sa.Boolean, nullable=False, server_default=sa.text("false")
    )
    # How this drop reaches an accepted org (PRODUCT activation-kit MVP).
    # ``physical`` (default) ships product; ``code``/``link``/``instructions``
    # skip shipping and activate via drop-wide instructions plus a per-seat
    # DropApplicationActivationKit (the code or link, or the optional seat note
    # in ``instructions`` mode).
    fulfillment_mode: Mapped[FulfillmentMode] = mapped_column(
        FulfillmentModeEnum,
        nullable=False,
        default=FulfillmentMode.PHYSICAL,
        server_default=FulfillmentMode.PHYSICAL.value,
    )
    # Drop-wide activation guidance ("how to redeem", "what to do"), shared by
    # every seat and every mode; physical drops use it for shipping notes.
    fulfillment_instructions: Mapped[str | None] = mapped_column(sa.Text, nullable=True)

    published_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True), nullable=True)
    hidden_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True), nullable=True)
    # BUZZ wrapped the drop up (reporting period over). Not a lock: BUZZ can
    # still late-add, and orgs can link for ``ORG_LINK_GRACE`` after this.
    wrapped_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True), nullable=True)
    # BUZZ canceled the drop (final; D-11). New seats, links and shipments
    # stop; what exists stays for the brand report.
    canceled_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True), nullable=True)
    # How many "Choose your orgs" emails the brand got after close (0–3,
    # ``drop_notices.CHOOSE_ORGS_AFTER_CLOSE``).
    choose_orgs_emails_sent: Mapped[int] = mapped_column(
        sa.SmallInteger, nullable=False, server_default=sa.text("0"), default=0
    )
    drop_request_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.Uuid,
        sa.ForeignKey("drop_requests.id", use_alter=True, name="fk_drops_drop_request_id"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )
