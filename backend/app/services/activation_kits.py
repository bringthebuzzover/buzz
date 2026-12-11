"""Per-seat activation kits and drop-wide instructions for non-physical drops.

One place decides what each fulfillment mode may store, so admin and brand
callers cannot diverge:

``physical``      no kit (shipments own fulfillment)
``code``          exactly one ``code`` per seat
``link``          exactly one ``url`` per seat
``instructions``  an optional per-seat note; everything else is drop-wide
"""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import BackgroundTasks
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import errors
from app.exceptions import BuzzAPIException
from app.models.activation_kit import DropApplicationActivationKit
from app.models.application import DropApplication
from app.models.drop import Drop
from app.models.enums import ApplicationDecision, FulfillmentMode
from app.schemas.activation_kits import (
    INSTRUCTIONS_MAX,
    ActivationKitItem,
    ActivationKitUpsertRequest,
)
from app.services.drop_notices import notify_activation_kit_ready
from app.services.lifecycle import require_drop
from app.services.seats import lock_drop

logger = logging.getLogger(__name__)

_NON_PHYSICAL = {
    FulfillmentMode.CODE.value,
    FulfillmentMode.LINK.value,
    FulfillmentMode.INSTRUCTIONS.value,
}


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


def _validation(message: str) -> BuzzAPIException:
    return BuzzAPIException(errors.VALIDATION_ERROR, message, status_code=422)


def _checked_fields(
    mode: str, payload: ActivationKitUpsertRequest
) -> tuple[str | None, str | None, str | None]:
    """Return the (code, url, instructions) this mode may store, or raise 422."""

    if mode == FulfillmentMode.CODE.value:
        if payload.code is None:
            raise _validation("A code is required for this drop.")
        if payload.url is not None or payload.instructions is not None:
            raise _validation("This drop activates with a code; set only the code.")
        return payload.code, None, None

    if mode == FulfillmentMode.LINK.value:
        if payload.url is None:
            raise _validation("A link is required for this drop.")
        if payload.code is not None or payload.instructions is not None:
            raise _validation("This drop activates with a link; set only the link.")
        return None, payload.url, None

    if mode == FulfillmentMode.INSTRUCTIONS.value:
        if payload.code is not None or payload.url is not None:
            raise _validation("This drop activates with instructions; use the note field instead.")
        return None, None, payload.instructions

    raise BuzzAPIException(
        errors.VALIDATION_ERROR,
        "A physical drop ships product; set fulfillment to code, link or "
        "instructions to use an activation kit.",
        status_code=409,
    )


async def upsert_activation_kit(
    db: AsyncSession,
    application_id: UUID,
    payload: ActivationKitUpsertRequest,
    *,
    actor: str,
    background_tasks: BackgroundTasks | None = None,
) -> ActivationKitItem | None:
    """Set (or clear) the kit for an accepted seat on a running drop.

    The mode decides which field is legal. In ``instructions`` mode an
    all-null payload removes the seat's note and returns ``None``.
    """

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
    if drop.fulfillment_mode not in _NON_PHYSICAL:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "A physical drop ships product; set the fulfillment mode to code, link "
            "or instructions to use an activation kit.",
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

    code, url, instructions = _checked_fields(drop.fulfillment_mode, payload)

    row = await db.scalar(
        select(DropApplicationActivationKit).where(
            DropApplicationActivationKit.application_id == application_id
        )
    )

    if code is None and url is None and instructions is None:
        if row is not None:
            await db.delete(row)
            logger.info("activation kit cleared application_id=%s actor=%s", application_id, actor)
        await db.flush()
        return None

    # Only the first usable artifact mails the org; later edits stay silent.
    first_artifact = row is None or (row.code is None and row.url is None)

    if row is None:
        row = DropApplicationActivationKit(application_id=application_id)
        db.add(row)
    row.code = code
    row.url = url
    row.instructions = instructions
    await db.flush()

    logger.info(
        "activation kit set application_id=%s mode=%s actor=%s",
        application_id,
        drop.fulfillment_mode,
        actor,
    )
    if first_artifact and drop.fulfillment_mode in (
        FulfillmentMode.CODE.value,
        FulfillmentMode.LINK.value,
    ):
        await notify_activation_kit_ready(
            db, application, drop=drop, background_tasks=background_tasks
        )
    return _item(row)


async def set_fulfillment_instructions(
    db: AsyncSession, drop: Drop, instructions: str | None, *, actor: str
) -> str | None:
    """Write the drop-wide activation guidance for any fulfillment mode.

    Allowed until the drop is canceled, including after wrap-up, so a wrong
    code or address can still be corrected during the post-wrap grace window.
    """

    require_drop(drop)
    cleaned = (instructions or "").strip() or None
    if cleaned is not None and len(cleaned) > INSTRUCTIONS_MAX:
        raise _validation(f"Instructions cannot exceed {INSTRUCTIONS_MAX} characters.")
    drop.fulfillment_instructions = cleaned
    await db.flush()
    logger.info(
        "fulfillment instructions set drop_id=%s actor=%s cleared=%s",
        drop.id,
        actor,
        cleaned is None,
    )
    return cleaned
