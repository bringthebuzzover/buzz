"""Per-application shipment numbers (PRODUCT §3.1.1)."""

from __future__ import annotations

from typing import Any, cast
from urllib.parse import quote
from uuid import UUID

from fastapi import BackgroundTasks
from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import ColumnElement

from app import errors
from app.exceptions import BuzzAPIException
from app.models.application import DropApplication
from app.models.drop import Drop
from app.models.enums import ApplicationDecision, FulfillmentMode, OrgUserStatus
from app.models.organization import Organization
from app.models.shipment import CARRIERS, DropApplicationShipment
from app.models.user import User
from app.services.address import address_snapshot
from app.services.drop_notices import notify_shipped
from app.services.lifecycle import drop_running, require_drop, seat_is_live
from app.services.seats import lock_drop
from app.timeutils import utcnow

_UPS_TRACK = "https://www.ups.com/track?tracknum="
_FEDEX_TRACK = "https://www.fedex.com/fedextrack/?trknbr="


def infer_carrier(tracking_number: str) -> str:
    raw = tracking_number.strip()
    if raw.upper().startswith("1Z"):
        return "ups"
    compact = "".join(ch for ch in raw if not ch.isspace())
    if compact.isdigit() and 12 <= len(compact) <= 22:
        return "fedex"
    return "unknown"


def track_url(carrier: str, tracking_number: str) -> str | None:
    encoded = quote(tracking_number.strip(), safe="")
    if carrier == "ups":
        return f"{_UPS_TRACK}{encoded}"
    if carrier == "fedex":
        return f"{_FEDEX_TRACK}{encoded}"
    return None


def serialize_shipment(
    row: DropApplicationShipment, *, include_destination: bool = True
) -> dict[str, Any]:
    return {
        "id": row.id,
        "tracking_number": row.tracking_number,
        "carrier": row.carrier,
        "track_url": track_url(row.carrier, row.tracking_number),
        "shipping_address_snapshot": (
            row.shipping_address_snapshot if include_destination else None
        ),
        "shipping_address_captured_at": (
            row.shipping_address_captured_at if include_destination else None
        ),
    }


async def shipments_by_application_ids(
    db: AsyncSession,
    application_ids: list[UUID],
    *,
    brand_view: bool = False,
) -> dict[UUID, list[dict[str, Any]]]:
    out: dict[UUID, list[dict[str, Any]]] = {i: [] for i in application_ids}
    if not application_ids:
        return out
    address_allowed_ids = None
    if brand_view:
        address_allowed_ids = set(
            await db.scalars(
                select(DropApplication.id)
                .join(Organization, Organization.id == DropApplication.org_id)
                .join(User, User.id == Organization.user_id)
                .where(
                    DropApplication.id.in_(application_ids),
                    DropApplication.decision == ApplicationDecision.ACCEPTED.value,
                    User.status != OrgUserStatus.ERASED.value,
                )
            )
        )
    rows = (
        await db.scalars(
            select(DropApplicationShipment)
            .where(DropApplicationShipment.application_id.in_(application_ids))
            .order_by(
                DropApplicationShipment.created_at.asc(),
                DropApplicationShipment.id.asc(),
            )
        )
    ).all()
    for row in rows:
        include_destination = (
            address_allowed_ids is None or row.application_id in address_allowed_ids
        )
        out[row.application_id].append(
            serialize_shipment(row, include_destination=include_destination)
        )
    return out


def unshipped_live_seat_clause() -> tuple[ColumnElement[bool], ...]:
    """Attention / KPI: an unwrapped *physical* drop with a live seat and no shipment yet.

    ``code`` / ``link`` / ``instructions`` drops never ship, so they must not
    sit in the "no tracking" attention queue or inflate
    ``live_seats_no_tracking``.
    """

    has_unshipped = exists(
        select(1)
        .select_from(DropApplication)
        .where(
            DropApplication.drop_id == Drop.id,
            seat_is_live(),
            ~exists(
                select(1)
                .select_from(DropApplicationShipment)
                .where(DropApplicationShipment.application_id == DropApplication.id)
            ),
        )
    )
    return (drop_running(), Drop.fulfillment_mode == FulfillmentMode.PHYSICAL.value, has_unshipped)


async def _live_seat(db: AsyncSession, application_id: UUID, action: str) -> DropApplication:
    """Lock the drop and reload its seat before checking a sent acceptance."""

    application = await db.get(DropApplication, application_id)
    if application is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Application not found.", status_code=404)
    drop = await lock_drop(db, application.drop_id)
    application = await db.scalar(
        select(DropApplication)
        .where(DropApplication.id == application_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if application is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Application not found.", status_code=404)
    if (
        application.decision != ApplicationDecision.ACCEPTED.value
        or application.decision_sent_at is None
    ):
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            f"{action} only once the acceptance is sent.",
            status_code=400,
        )
    require_drop(drop)
    if drop.fulfillment_mode != FulfillmentMode.PHYSICAL.value:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "This campaign has no shipment; the brand shares its details in the campaign.",
            status_code=409,
        )
    return cast(DropApplication, application)


async def _lock_org_for_seat(db: AsyncSession, application: DropApplication) -> Organization:
    org = await db.scalar(
        select(Organization)
        .where(Organization.id == application.org_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if org is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization not found.", status_code=404)
    return org


async def set_delivered(db: AsyncSession, application_id: UUID, delivered: bool) -> None:
    """The org has the product (org "I received the package", or BUZZ). Never a gate."""

    application = await _live_seat(db, application_id, "Delivery can be marked")
    if not delivered:
        application.delivered_at = None
    elif application.delivered_at is None:
        application.delivered_at = utcnow()
    await db.flush()


async def _shipment_fields(
    db: AsyncSession,
    application_id: UUID,
    tracking_number: str,
    carrier: str | None,
    shipment_id: UUID | None = None,
) -> tuple[str, str]:
    cleaned = tracking_number.strip()
    if not cleaned:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "Tracking number is required.",
            status_code=400,
        )

    inferred = infer_carrier(cleaned)
    picked = (carrier or "").strip().lower()
    if picked:
        if picked not in CARRIERS:
            raise BuzzAPIException(
                errors.VALIDATION_ERROR,
                "Carrier must be ups, fedex, or unknown.",
                status_code=400,
            )
        resolved = picked
    elif inferred == "unknown":
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "Could not infer carrier. Pick UPS, FedEx, or unknown.",
            status_code=400,
        )
    else:
        resolved = inferred

    existing = await db.scalar(
        select(DropApplicationShipment.id).where(
            DropApplicationShipment.application_id == application_id,
            DropApplicationShipment.tracking_number == cleaned,
            DropApplicationShipment.id != shipment_id,
        )
    )
    if existing is not None:
        raise BuzzAPIException(
            errors.VALIDATION_ERROR,
            "That tracking number is already on this organization.",
            status_code=409,
        )

    return cleaned, resolved


async def add_shipment(
    db: AsyncSession,
    application_id: UUID,
    tracking_number: str,
    carrier: str | None,
    *,
    background_tasks: BackgroundTasks | None = None,
) -> dict[str, Any]:
    application = await _live_seat(db, application_id, "Tracking can be added")
    org = await _lock_org_for_seat(db, application)

    cleaned, resolved = await _shipment_fields(db, application_id, tracking_number, carrier)
    snapshot = address_snapshot(org)

    row = DropApplicationShipment(
        application_id=application_id,
        tracking_number=cleaned,
        carrier=resolved,
        shipping_address_snapshot=snapshot,
        shipping_address_captured_at=utcnow() if snapshot is not None else None,
    )
    db.add(row)
    await db.flush()
    shipment = serialize_shipment(row)
    await notify_shipped(db, application, shipment, background_tasks=background_tasks)
    return shipment


async def update_shipment(
    db: AsyncSession,
    application_id: UUID,
    shipment_id: UUID,
    tracking_number: str,
    carrier: str | None,
) -> dict[str, Any]:
    application = await _live_seat(db, application_id, "Tracking can be edited")
    await _lock_org_for_seat(db, application)
    row = await db.get(DropApplicationShipment, shipment_id)
    if row is None or row.application_id != application_id:
        raise BuzzAPIException(errors.NOT_FOUND, "Shipment not found.", status_code=404)
    row.tracking_number, row.carrier = await _shipment_fields(
        db, application_id, tracking_number, carrier, shipment_id
    )
    await db.flush()
    return serialize_shipment(row)


async def delete_shipment(
    db: AsyncSession, application_id: UUID, shipment_id: UUID
) -> dict[str, Any]:
    application = await _live_seat(db, application_id, "Tracking can be deleted")
    await _lock_org_for_seat(db, application)
    row = await db.get(DropApplicationShipment, shipment_id)
    if row is None or row.application_id != application_id:
        raise BuzzAPIException(errors.NOT_FOUND, "Shipment not found.", status_code=404)
    await db.delete(row)
    await db.flush()
    return {"ok": True, "id": str(shipment_id)}
