"""``drop_application_activation_kits`` — one per-seat activation kit.

For non-physical drops (``drops.fulfillment_mode`` in
``code``/``link``/``instructions``) an accepted seat carries the mode's own
artifact — a code, a link, or an optional note — instead of a shipment.
The drop-wide ``drops.fulfillment_instructions`` sits alongside it.
``UNIQUE(application_id)`` enforces one kit per seat (architecture mirrors
``PostCampaignLink``'s one-row-per-parent idiom).

All three payload fields are nullable at the column level; the mode decides
which one is legal, and the service layer rejects anything else
(``app.services.activation_kits.upsert_activation_kit``). An all-null payload
is only meaningful for ``instructions`` mode, where it clears the seat note.
"""

from __future__ import annotations

import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class DropApplicationActivationKit(Base):
    __tablename__ = "drop_application_activation_kits"

    id: Mapped[uuid.UUID] = mapped_column(sa.Uuid, primary_key=True, default=uuid.uuid4)
    application_id: Mapped[uuid.UUID] = mapped_column(
        sa.Uuid,
        sa.ForeignKey("drop_applications.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )

    code: Mapped[str | None] = mapped_column(sa.String(120), nullable=True)
    url: Mapped[str | None] = mapped_column(sa.String(1024), nullable=True)
    instructions: Mapped[str | None] = mapped_column(sa.String(2000), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True),
        nullable=False,
        server_default=sa.func.now(),
        onupdate=sa.func.now(),
    )
