"""Per-seat activation kits for non-physical drops (link / instructions)."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import errors
from app.exceptions import BuzzAPIException
from app.models.activation_kit import DropApplicationActivationKit
from app.models.application import DropApplication
from app.models.enums import ApplicationDecision, FulfillmentMode
from app.schemas.activation_kits import ActivationKitItem, AdminUpsertActivationKitRequest
from app.services.lifecycle import require_drop
from app.services.seats import lock_drop


def _item(row: DropApplicationActivationKit) -> ActivationKitItem:
    return ActivationKitItem.model_validate(row, from_attributes=True)


async def activation_kits_by_application_ids(
    db: AsyncSession, application_ids: list[UUID]
) -> dict[UUID, ActivationKitItem | None]:
    """Map application id → its kit, or ``None`` (shared by admin/org/brand)."""

    out: dict[UUID, ActivationKitItem | None] = {i: None for i in application_ids}
    if not application_ids:
        return out
    rows = await db.scalars(
        select(DropApplicationActivationKit).where(
            DropApplicationActivationKit.application_id.in_(application_ids)
        )
    )
    for row in rows:
        out[row.application_id] = _item(row)
    return out


async def upsert_activation_kit(
    db: AsyncSession, application_id: UUID, payload: AdminUpsertActivationKitRequest
) -> ActivationKitItem:
    """Admin sets or replaces the kit for an accepted seat on a running drop.

    A kit with every field null has nothing to show the org, so it is
    rejected here rather than at the DB layer (all three columns are
    independently nullable).
    """

    if payload.code is None and payload.url is None and payload.instructions is None:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "An activation kit needs a code, a link, or instructions.",
            status_code=422,
        )

    application = await db.get(DropApplication, application_id)
    if application is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Application not found.", status_code=404)
    drop = await lock_drop(db, application.drop_id)
    require_drop(drop)
    # Reload the seat under the drop lock so a concurrent end_seat can't slip in.
    application = await db.scalar(
        select(DropApplication)
        .where(DropApplication.id == application_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if application is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Application not found.", status_code=404)
    if drop.fulfillment_mode == FulfillmentMode.PHYSICAL.value:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "A physical drop ships product; set the fulfillment mode to link or "
            "instructions to use an activation kit.",
            status_code=409,
        )
    if (
        application.decision != ApplicationDecision.ACCEPTED.value
        or application.decision_sent_at is None
    ):
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "An activation kit can only be set once the acceptance is sent.",
            status_code=409,
        )

    row = await db.scalar(
        select(DropApplicationActivationKit).where(
            DropApplicationActivationKit.application_id == application_id
        )
    )
    if row is None:
        row = DropApplicationActivationKit(application_id=application_id)
        db.add(row)
    row.code = payload.code
    row.url = payload.url
    row.instructions = payload.instructions
    await db.flush()
    return _item(row)
