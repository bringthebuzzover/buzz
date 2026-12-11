"""Per-org shipments (PRODUCT §3.1.1)."""

from __future__ import annotations

from unittest.mock import AsyncMock
from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.models.brand import Brand
from app.models.enums import ApplicationDecision, OrgUserStatus, PortalRole
from app.models.organization import Organization
from app.models.shipment import DropApplicationShipment
from app.models.user import User
from app.services import drop_notices
from app.services.shipments import infer_carrier
from app.timeutils import utcnow
from tests.conftest import (
    admin_headers,
    make_application,
    make_brand,
    make_drop,
    make_org,
    make_user,
    mint_access_token,
    persist,
)


async def _accepted_seat(db_session, *, fulfillment_mode: str = "physical"):
    brand = await make_brand(db_session)
    drop = await make_drop(db_session, brand, fulfillment_mode=fulfillment_mode)
    org_user = await persist(db_session, make_user(role=PortalRole.ORG))
    org = await make_org(db_session, org_user)
    app = await make_application(db_session, drop, org, decision=ApplicationDecision.ACCEPTED)
    return drop, org_user, app


class TestInferCarrier:
    def test_ups_1z(self):
        assert infer_carrier("1Z3V817W0392590700") == "ups"

    def test_fedex_digits(self):
        assert infer_carrier("876654644443") == "fedex"

    def test_unknown(self):
        assert infer_carrier("NW-TRK-001") == "unknown"


class TestAdminShipments:
    async def test_shipment_keeps_the_destination_as_it_was_when_recorded(
        self, app_client: AsyncClient, db_session
    ):
        _, org_user, app = await _accepted_seat(db_session)
        org = await db_session.scalar(
            select(Organization).where(Organization.user_id == org_user.id)
        )
        org.shipping_line1 = "1 Main St"
        org.shipping_city = "Berkeley"
        org.shipping_state = "CA"
        org.shipping_postal_code = "94704"
        org.delivery_address = "1 Main St, Berkeley, CA 94704"
        headers = await admin_headers(db_session)

        response = await app_client.post(
            f"/api/admin/applications/{app.id}/shipments",
            json={"trackingNumber": "1Z3V817W0392590700"},
            headers=headers,
        )
        assert response.status_code == 200, response.text
        shipment = response.json()["data"]
        assert shipment["shippingAddressSnapshot"]["shippingLine1"] == "1 Main St"
        assert shipment["shippingAddressCapturedAt"] is not None

        org.shipping_line1 = "9 New St"
        await db_session.flush()
        detail = await app_client.get(f"/api/admin/drops/{app.drop_id}", headers=headers)
        historical = detail.json()["data"]["applicants"][0]["shipments"][0]
        assert historical["shippingAddressSnapshot"]["shippingLine1"] == "1 Main St"

    async def test_zero_one_n_and_mixed(self, app_client: AsyncClient, db_session):
        drop, org_user, app = await _accepted_seat(db_session)
        headers = await admin_headers(db_session)

        empty = await app_client.get(f"/api/admin/drops/{drop.id}", headers=headers)
        assert empty.status_code == 200
        assert empty.json()["data"]["applicants"][0]["shipments"] == []

        ups = await app_client.post(
            f"/api/admin/applications/{app.id}/shipments",
            json={"trackingNumber": "1Z3V817W0392590700"},
            headers=headers,
        )
        assert ups.status_code == 200, ups.text
        assert ups.json()["data"]["carrier"] == "ups"
        assert "ups.com/track" in (ups.json()["data"]["trackUrl"] or "")

        fedex = await app_client.post(
            f"/api/admin/applications/{app.id}/shipments",
            json={"trackingNumber": "876654644443"},
            headers=headers,
        )
        assert fedex.status_code == 200
        assert fedex.json()["data"]["carrier"] == "fedex"

        detail = await app_client.get(f"/api/admin/drops/{drop.id}", headers=headers)
        numbers = [s["trackingNumber"] for s in detail.json()["data"]["applicants"][0]["shipments"]]
        assert set(numbers) == {"1Z3V817W0392590700", "876654644443"}

    async def test_infer_override_and_unknown_requires_pick(
        self, app_client: AsyncClient, db_session
    ):
        _, _, app = await _accepted_seat(db_session)
        headers = await admin_headers(db_session)
        missing = await app_client.post(
            f"/api/admin/applications/{app.id}/shipments",
            json={"trackingNumber": "NW-TRK-001"},
            headers=headers,
        )
        assert missing.status_code == 400
        picked = await app_client.post(
            f"/api/admin/applications/{app.id}/shipments",
            json={"trackingNumber": "NW-TRK-001", "carrier": "unknown"},
            headers=headers,
        )
        assert picked.status_code == 200
        override = await app_client.post(
            f"/api/admin/applications/{app.id}/shipments",
            json={"trackingNumber": "1ZOVERRIDE", "carrier": "fedex"},
            headers=headers,
        )
        assert override.status_code == 200
        assert override.json()["data"]["carrier"] == "fedex"

    async def test_unsent_acceptance_has_no_tracking(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand)
        org = await make_org(db_session, await persist(db_session, make_user(role=PortalRole.ORG)))
        app = await make_application(
            db_session, drop, org, decision=ApplicationDecision.ACCEPTED, sent=False
        )
        res = await app_client.post(
            f"/api/admin/applications/{app.id}/shipments",
            json={"trackingNumber": "1Z3V817W0392590700"},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 400

    async def test_uniqueness(self, app_client: AsyncClient, db_session):
        _, _, app = await _accepted_seat(db_session)
        headers = await admin_headers(db_session)
        body = {"trackingNumber": "1ZAAA"}
        assert (
            await app_client.post(
                f"/api/admin/applications/{app.id}/shipments", json=body, headers=headers
            )
        ).status_code == 200
        again = await app_client.post(
            f"/api/admin/applications/{app.id}/shipments", json=body, headers=headers
        )
        assert again.status_code == 409

    async def test_org_isolation(self, app_client: AsyncClient, db_session):
        drop, org_a, app_a = await _accepted_seat(db_session)
        org_b_user = await persist(db_session, make_user(role=PortalRole.ORG))
        org_b = await make_org(db_session, org_b_user)
        app_b = await make_application(
            db_session, drop, org_b, decision=ApplicationDecision.ACCEPTED
        )
        headers = await admin_headers(db_session)
        await app_client.post(
            f"/api/admin/applications/{app_a.id}/shipments",
            json={"trackingNumber": "1ZONLYA"},
            headers=headers,
        )
        camp_b = await app_client.get(
            f"/api/campaigns/{app_b.id}",
            headers={"Authorization": f"Bearer {mint_access_token(org_b_user)}"},
        )
        assert camp_b.status_code == 200
        assert camp_b.json()["data"]["shipments"] == []
        camp_a = await app_client.get(
            f"/api/campaigns/{app_a.id}",
            headers={"Authorization": f"Bearer {mint_access_token(org_a)}"},
        )
        assert [s["trackingNumber"] for s in camp_a.json()["data"]["shipments"]] == ["1ZONLYA"]
        other = await app_client.get(
            f"/api/campaigns/{app_a.id}",
            headers={"Authorization": f"Bearer {mint_access_token(org_b_user)}"},
        )
        assert other.status_code == 404

    async def test_applied_rejected(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand)
        org_user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, org_user)
        app = await make_application(db_session, drop, org, decision=ApplicationDecision.APPLIED)
        res = await app_client.post(
            f"/api/admin/applications/{app.id}/shipments",
            json={"trackingNumber": "1ZNO"},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 400

    async def test_delete(self, app_client: AsyncClient, db_session):
        _, _, app = await _accepted_seat(db_session)
        headers = await admin_headers(db_session)
        created = await app_client.post(
            f"/api/admin/applications/{app.id}/shipments",
            json={"trackingNumber": "1ZDEL"},
            headers=headers,
        )
        sid = created.json()["data"]["id"]
        gone = await app_client.delete(
            f"/api/admin/applications/{app.id}/shipments/{sid}",
            headers=headers,
        )
        assert gone.status_code == 200
        leftover = await db_session.get(DropApplicationShipment, UUID(sid))
        assert leftover is None


class TestBrandSeesPerOrg:
    async def test_brand_detail_lists_seat_shipments(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand)
        org_user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, org_user)
        app = await make_application(db_session, drop, org, decision=ApplicationDecision.ACCEPTED)
        headers = await admin_headers(db_session)
        await app_client.post(
            f"/api/admin/applications/{app.id}/shipments",
            json={"trackingNumber": "1ZBRAND"},
            headers=headers,
        )
        brand_user = await db_session.get(User, brand.user_id)
        brand_headers = {"Authorization": f"Bearer {mint_access_token(brand_user)}"}
        res = await app_client.get(f"/api/brands/me/drops/{drop.id}", headers=brand_headers)
        assert res.status_code == 200
        assert "trackingNumber" not in res.json()["data"]
        seat = res.json()["data"]["applications"][0]
        assert [s["trackingNumber"] for s in seat["shipments"]] == ["1ZBRAND"]


class TestBrandShipmentEditing:
    async def test_own_drop_crud(self, app_client: AsyncClient, db_session):
        drop, _, seat = await _accepted_seat(db_session)
        brand_user = await _brand_user(db_session, drop)
        headers = {"Authorization": f"Bearer {mint_access_token(brand_user)}"}
        url = f"/api/brands/me/drops/{drop.id}/applications/{seat.id}/shipments"
        created = await app_client.post(url, json={"trackingNumber": "1ZORIGINAL"}, headers=headers)
        assert created.status_code == 200, created.text
        shipment_id = created.json()["data"]["id"]
        listed = await app_client.get(url, headers=headers)
        assert listed.status_code == 200
        assert [s["id"] for s in listed.json()["data"]] == [shipment_id]
        updated = await app_client.patch(
            f"{url}/{shipment_id}",
            json={"trackingNumber": " 123456789012 ", "carrier": "fedex"},
            headers=headers,
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["data"]["trackingNumber"] == "123456789012"
        assert updated.json()["data"]["carrier"] == "fedex"
        assert "fedex.com" in updated.json()["data"]["trackUrl"]
        unchanged = await app_client.patch(
            f"{url}/{shipment_id}",
            json={"trackingNumber": "123456789012"},
            headers=headers,
        )
        assert unchanged.status_code == 200
        duplicate = await app_client.post(url, json={"trackingNumber": "1ZSECOND"}, headers=headers)
        conflict = await app_client.patch(
            f"{url}/{shipment_id}", json={"trackingNumber": "1ZSECOND"}, headers=headers
        )
        assert duplicate.status_code == 200
        assert conflict.status_code == 409
        removed = await app_client.delete(f"{url}/{shipment_id}", headers=headers)
        assert removed.status_code == 200
        assert await db_session.get(DropApplicationShipment, UUID(shipment_id)) is None

    @pytest.mark.parametrize("decision", list(ApplicationDecision))
    @pytest.mark.parametrize("erased", [False, True])
    async def test_brand_shipment_addresses_require_accepted_non_erased_org(
        self, app_client: AsyncClient, db_session, decision, erased
    ):
        drop, org_user, seat = await _accepted_seat(db_session)
        brand_user = await _brand_user(db_session, drop)
        seat.decision = decision.value
        if erased:
            org_user.status = OrgUserStatus.ERASED.value
        await persist(
            db_session,
            DropApplicationShipment(
                application_id=seat.id,
                tracking_number="1ZTEST",
                carrier="ups",
                shipping_address_snapshot={"formatted": "1 Test St"},
                shipping_address_captured_at=utcnow(),
            ),
        )
        headers = {"Authorization": f"Bearer {mint_access_token(brand_user)}"}
        listed = await app_client.get(
            f"/api/brands/me/drops/{drop.id}/applications/{seat.id}/shipments", headers=headers
        )
        detail = await app_client.get(f"/api/brands/me/drops/{drop.id}", headers=headers)
        assert listed.status_code == detail.status_code == 200
        allowed = decision == ApplicationDecision.ACCEPTED and not erased
        for shipment in (
            listed.json()["data"][0],
            detail.json()["data"]["applications"][0]["shipments"][0],
        ):
            assert shipment["trackingNumber"] == "1ZTEST"
            assert shipment["shippingAddressSnapshot"] == (
                {"formatted": "1 Test St"} if allowed else None
            )
            assert (shipment["shippingAddressCapturedAt"] is not None) == allowed

    async def test_canceled_drop_cannot_delete_shipment(self, app_client: AsyncClient, db_session):
        drop, _, seat = await _accepted_seat(db_session)
        brand_user = await _brand_user(db_session, drop)
        shipment = await persist(
            db_session,
            DropApplicationShipment(
                application_id=seat.id, tracking_number="1ZCANCELED", carrier="ups"
            ),
        )
        drop.canceled_at = utcnow()
        await db_session.flush()

        result = await app_client.delete(
            f"/api/brands/me/drops/{drop.id}/applications/{seat.id}/shipments/{shipment.id}",
            headers={"Authorization": f"Bearer {mint_access_token(brand_user)}"},
        )

        assert result.status_code == 409, result.text
        assert result.json()["error"]["code"] == "DROP_CANCELED"
        await db_session.refresh(shipment)
        assert shipment.tracking_number == "1ZCANCELED"

    @pytest.mark.parametrize("method", ["GET", "POST", "PATCH", "DELETE"])
    @pytest.mark.parametrize("scope", ["other_drop", "other_seat", "mismatched_drop"])
    async def test_other_brand_scope(self, app_client: AsyncClient, db_session, method, scope):
        drop, _, seat = await _accepted_seat(db_session)
        other_drop, _, other_seat = await _accepted_seat(db_session)
        brand_user = await _brand_user(db_session, drop)
        headers = {"Authorization": f"Bearer {mint_access_token(brand_user)}"}
        shipment = await persist(
            db_session,
            DropApplicationShipment(
                application_id=other_seat.id, tracking_number="1ZOTHER", carrier="ups"
            ),
        )
        target_drop = drop if scope == "other_seat" else other_drop
        target_seat = seat if scope == "mismatched_drop" else other_seat
        url = f"/api/brands/me/drops/{target_drop.id}/applications/{target_seat.id}/shipments"
        if method in ("PATCH", "DELETE"):
            url += f"/{shipment.id}"
        kwargs = {"json": {"trackingNumber": "1ZATTEMPT"}} if method in ("POST", "PATCH") else {}
        result = await app_client.request(method, url, headers=headers, **kwargs)
        assert result.status_code == 404, result.text
        await db_session.refresh(shipment)
        assert shipment.tracking_number == "1ZOTHER"

    @pytest.mark.parametrize("method", ["PATCH", "DELETE"])
    async def test_foreign_shipment_rejected(self, app_client: AsyncClient, db_session, method):
        drop, _, seat = await _accepted_seat(db_session)
        _, _, other_seat = await _accepted_seat(db_session)
        brand_user = await _brand_user(db_session, drop)
        shipment = await persist(
            db_session,
            DropApplicationShipment(
                application_id=other_seat.id, tracking_number="1ZOTHER", carrier="ups"
            ),
        )
        url = f"/api/brands/me/drops/{drop.id}/applications/{seat.id}/shipments/{shipment.id}"
        kwargs = {"json": {"trackingNumber": "1ZATTEMPT"}} if method == "PATCH" else {}
        result = await app_client.request(
            method,
            url,
            headers={"Authorization": f"Bearer {mint_access_token(brand_user)}"},
            **kwargs,
        )
        assert result.status_code == 404
        await db_session.refresh(shipment)
        assert shipment.tracking_number == "1ZOTHER"

    @pytest.mark.parametrize("method", ["GET", "POST", "PATCH", "DELETE"])
    @pytest.mark.parametrize("role", [PortalRole.ORG, PortalRole.ADMIN])
    async def test_non_brand_rejected(self, app_client: AsyncClient, db_session, method, role):
        drop, _, seat = await _accepted_seat(db_session)
        user = await persist(db_session, make_user(role=role))
        url = f"/api/brands/me/drops/{drop.id}/applications/{seat.id}/shipments"
        if method in ("PATCH", "DELETE"):
            url += f"/{seat.id}"
        kwargs = {"json": {"trackingNumber": "1ZATTEMPT"}} if method in ("POST", "PATCH") else {}
        result = await app_client.request(
            method, url, headers={"Authorization": f"Bearer {mint_access_token(user)}"}, **kwargs
        )
        assert result.status_code == 403


class TestAdminActivationKit:
    """Non-physical per-seat kits (PRODUCT activation-kit MVP)."""

    async def test_accepted_seat_upsert_and_fetch(self, app_client: AsyncClient, db_session):
        drop, _, app = await _accepted_seat(db_session, fulfillment_mode="link")
        headers = await admin_headers(db_session)

        created = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json={"url": "https://example.com/x"},
            headers=headers,
        )
        assert created.status_code == 200, created.text
        kit = created.json()["data"]
        assert kit["code"] is None
        assert kit["url"] == "https://example.com/x"
        assert kit["instructions"] is None

        detail = await app_client.get(f"/api/admin/drops/{drop.id}", headers=headers)
        applicant = detail.json()["data"]["applicants"][0]
        assert applicant["activationKit"]["url"] == "https://example.com/x"

        # A second PUT upserts the same row rather than creating a duplicate.
        updated = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json={"url": "https://example.com/y"},
            headers=headers,
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["data"]["id"] == kit["id"]
        assert updated.json()["data"]["url"] == "https://example.com/y"

    async def test_code_mode_stores_only_the_code(self, app_client: AsyncClient, db_session):
        _, _, app = await _accepted_seat(db_session, fulfillment_mode="code")
        headers = await admin_headers(db_session)

        created = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json={"code": "BUZZ10"},
            headers=headers,
        )
        assert created.status_code == 200, created.text
        assert created.json()["data"]["code"] == "BUZZ10"

        # A link on a code drop is refused, not silently dropped.
        mixed = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json={"code": "BUZZ10", "url": "https://example.com/x"},
            headers=headers,
        )
        assert mixed.status_code == 422, mixed.text

    async def test_instructions_mode_keeps_a_per_seat_note(
        self, app_client: AsyncClient, db_session
    ):
        _, _, app = await _accepted_seat(db_session, fulfillment_mode="instructions")
        headers = await admin_headers(db_session)

        created = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json={"instructions": "Say you found us at the fair."},
            headers=headers,
        )
        assert created.status_code == 200, created.text
        assert created.json()["data"]["instructions"] == "Say you found us at the fair."

        # All-null removes the note.
        cleared = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json={"instructions": "   "},
            headers=headers,
        )
        assert cleared.status_code == 200, cleared.text
        assert cleared.json()["data"] is None

    async def test_non_accepted_seat_rejected(self, app_client: AsyncClient, db_session):
        # Non-physical drop, so the physical-mode guard cannot be the reason:
        # the seat was never accepted, so it has no kit to set.
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand, fulfillment_mode="link")
        org = await make_org(db_session, await persist(db_session, make_user(role=PortalRole.ORG)))
        app = await make_application(db_session, drop, org, decision=ApplicationDecision.APPLIED)

        res = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json={"url": "https://example.com/not-accepted"},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 409, res.text

    async def test_canceled_drop_rejected(self, app_client: AsyncClient, db_session):
        drop, _, app = await _accepted_seat(db_session, fulfillment_mode="link")
        drop.canceled_at = utcnow()
        await db_session.flush()

        res = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json={"url": "https://example.com/x"},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 409, res.text
        assert res.json()["error"]["code"] == "DROP_CANCELED"

    async def test_all_fields_null_rejected(self, app_client: AsyncClient, db_session):
        _, _, app = await _accepted_seat(db_session, fulfillment_mode="link")

        res = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json={},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 422, res.text

    async def test_physical_drop_rejected(self, app_client: AsyncClient, db_session):
        """A physical drop ships product; a kit would strand the shipment flow."""

        _, _, app = await _accepted_seat(db_session)

        res = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json={"code": "TESTCODE"},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 409, res.text

    @pytest.mark.parametrize(
        "payload",
        [
            {"code": "   "},
            {"url": "not-a-url"},
            {"instructions": "x" * 2001},
            {"code": "x" * 121},
        ],
    )
    async def test_invalid_payload_rejected(self, app_client: AsyncClient, db_session, payload):
        _, _, app = await _accepted_seat(db_session, fulfillment_mode="link")

        res = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json=payload,
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 422, res.text

    async def test_blank_values_normalize_to_null(self, app_client: AsyncClient, db_session):
        """Blank code is dropped, so a real link still makes a usable kit."""

        _, _, app = await _accepted_seat(db_session, fulfillment_mode="link")

        res = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json={"code": "  ", "url": "https://example.com/x"},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 200, res.text
        assert res.json()["data"]["code"] is None

    async def test_delete_seat_with_kit_cascades(self, app_client: AsyncClient, db_session):
        """Hard-deleting a seat must remove its kit, not 500 on the FK."""

        drop, _, app = await _accepted_seat(db_session, fulfillment_mode="link")
        headers = await admin_headers(db_session)
        put = await app_client.put(
            f"/api/admin/applications/{app.id}/activation-kit",
            json={"url": "https://example.com/x"},
            headers=headers,
        )
        assert put.status_code == 200, put.text

        deleted = await app_client.post(
            f"/api/admin/drops/{drop.id}/applications/{app.id}/delete",
            json={"confirm": "delete"},
            headers=headers,
        )
        assert deleted.status_code == 200, deleted.text


async def _brand_user(db_session, drop):
    brand = await db_session.get(Brand, drop.brand_id)
    return await db_session.get(User, brand.user_id)


@pytest.mark.parametrize("portal", ["admin", "brand"])
async def test_shipment_email_is_deferred(app_client: AsyncClient, db_session, monkeypatch, portal):
    drop, org_user, seat = await _accepted_seat(db_session)
    org_user.edu_email = "org1@example.edu"
    await db_session.flush()
    if portal == "admin":
        headers = await admin_headers(db_session)
        url = f"/api/admin/applications/{seat.id}/shipments"
    else:
        user = await _brand_user(db_session, drop)
        headers = {"Authorization": f"Bearer {mint_access_token(user)}"}
        url = f"/api/brands/me/drops/{drop.id}/applications/{seat.id}/shipments"

    sender = AsyncMock(return_value=True)
    monkeypatch.setattr(drop_notices, "_send", sender)
    schedule = drop_notices.schedule_email

    async def assert_deferred(tasks, *args, **kwargs):
        assert tasks is not None
        result = await schedule(tasks, *args, **kwargs)
        sender.assert_not_awaited()
        return result

    monkeypatch.setattr(drop_notices, "schedule_email", assert_deferred)
    result = await app_client.post(url, json={"trackingNumber": "1ZDEFERRED"}, headers=headers)
    assert result.status_code == 200, result.text
    sender.assert_awaited_once()


class TestFulfillmentModeAndVisibility:
    async def test_patch_fulfillment_mode_locks_after_any_participated_seat(
        self, app_client: AsyncClient, db_session
    ):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand, fulfillment_mode="physical")
        headers = await admin_headers(db_session)

        ok = await app_client.patch(
            f"/api/admin/drops/{drop.id}",
            json={"fulfillmentMode": "link"},
            headers=headers,
        )
        assert ok.status_code == 200, ok.text

        org_user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, org_user)
        app = await make_application(db_session, drop, org, decision=ApplicationDecision.ACCEPTED)

        locked = await app_client.patch(
            f"/api/admin/drops/{drop.id}",
            json={"fulfillmentMode": "physical"},
            headers=headers,
        )
        assert locked.status_code == 409, locked.text

        app.decision = ApplicationDecision.WITHDREW.value
        await db_session.flush()
        # A seat that withdrew without any shipment/kit does not lock fulfillment,
        # whereas one with an existing kit stays locked.
        unlocked = await app_client.patch(
            f"/api/admin/drops/{drop.id}",
            json={"fulfillmentMode": "physical"},
            headers=headers,
        )
        assert unlocked.status_code == 200, unlocked.text
        kit_drop, _, kit_seat = await _accepted_seat(db_session, fulfillment_mode="link")
        kit_seat.decision_sent_at = utcnow()
        await db_session.flush()
        put_kit = await app_client.put(
            f"/api/admin/applications/{kit_seat.id}/activation-kit",
            json={"url": "https://example.com/locked"},
            headers=headers,
        )
        assert put_kit.status_code == 200, put_kit.text
        kit_seat.decision = ApplicationDecision.WITHDREW.value
        await db_session.flush()
        still_locked = await app_client.patch(
            f"/api/admin/drops/{kit_drop.id}",
            json={"fulfillmentMode": "physical"},
            headers=headers,
        )
        assert still_locked.status_code == 409, still_locked.text

    async def test_shipments_rejected_on_non_physical_drop(
        self, app_client: AsyncClient, db_session
    ):
        drop, org_user, seat = await _accepted_seat(db_session, fulfillment_mode="link")
        headers = await admin_headers(db_session)
        res = await app_client.post(
            f"/api/admin/applications/{seat.id}/shipments",
            json={"trackingNumber": "1Z999"},
            headers=headers,
        )
        assert res.status_code == 409, res.text

        delivered = await app_client.put(
            f"/api/admin/applications/{seat.id}/delivered",
            json={"delivered": True},
            headers=headers,
        )
        assert delivered.status_code == 409, delivered.text

        brand_user = await _brand_user(db_session, drop)
        brand_headers = {"Authorization": f"Bearer {mint_access_token(brand_user)}"}
        brand_ship = await app_client.post(
            f"/api/brands/me/drops/{drop.id}/applications/{seat.id}/shipments",
            json={"trackingNumber": "1Z999"},
            headers=brand_headers,
        )
        assert brand_ship.status_code == 409, brand_ship.text

        org_headers = {"Authorization": f"Bearer {mint_access_token(org_user)}"}
        org_delivered = await app_client.put(
            f"/api/campaigns/{seat.id}/delivered",
            json={"delivered": True},
            headers=org_headers,
        )
        assert org_delivered.status_code == 409, org_delivered.text

    async def test_admin_overview_and_attention_exclude_non_physical_no_tracking(
        self, app_client: AsyncClient, db_session
    ):
        drop, _, seat = await _accepted_seat(db_session, fulfillment_mode="link")
        seat.decision_sent_at = utcnow()
        await db_session.flush()
        headers = await admin_headers(db_session)

        overview = await app_client.get("/api/admin/overview", headers=headers)
        assert overview.status_code == 200, overview.text
        warnings = {w["key"]: w["count"] for w in overview.json()["data"]["warnings"]}
        assert warnings.get("live_seats_no_tracking", 0) == 0

        attention = await app_client.get("/api/admin/drops?attention=no_tracking", headers=headers)
        assert attention.status_code == 200, attention.text
        assert all(item["id"] != str(drop.id) for item in attention.json()["data"])

    async def test_org_and_brand_endpoints_return_fulfillment_and_kit(
        self, app_client: AsyncClient, db_session
    ):
        drop, org_user, seat = await _accepted_seat(db_session, fulfillment_mode="link")
        seat.decision_sent_at = utcnow()
        await db_session.flush()
        headers = await admin_headers(db_session)

        put = await app_client.put(
            f"/api/admin/applications/{seat.id}/activation-kit",
            json={"url": "https://example.com/go"},
            headers=headers,
        )
        assert put.status_code == 200, put.text

        org_headers = {"Authorization": f"Bearer {mint_access_token(org_user)}"}
        org_list = await app_client.get("/api/campaigns", headers=org_headers)
        assert org_list.status_code == 200, org_list.text
        assert org_list.json()["data"][0]["fulfillmentMode"] == "link"
        assert org_list.json()["data"][0]["activationKit"]["url"] == "https://example.com/go"

        org_detail = await app_client.get(f"/api/campaigns/{seat.id}", headers=org_headers)
        assert org_detail.status_code == 200, org_detail.text
        assert org_detail.json()["data"]["fulfillmentMode"] == "link"
        assert org_detail.json()["data"]["activationKit"]["url"] == "https://example.com/go"

        brand_user = await _brand_user(db_session, drop)
        brand_headers = {"Authorization": f"Bearer {mint_access_token(brand_user)}"}
        brand_list = await app_client.get("/api/brands/me/drops", headers=brand_headers)
        assert brand_list.status_code == 200, brand_list.text
        assert brand_list.json()["data"][0]["fulfillmentMode"] == "link"

        brand_detail = await app_client.get(
            f"/api/brands/me/drops/{drop.id}", headers=brand_headers
        )
        assert brand_detail.status_code == 200, brand_detail.text
        assert brand_detail.json()["data"]["fulfillmentMode"] == "link"
        assert (
            brand_detail.json()["data"]["applications"][0]["activationKit"]["url"]
            == "https://example.com/go"
        )
        assert brand_detail.json()["data"]["applications"][0]["deliveryAddress"] is None

        org_user.status = OrgUserStatus.ERASED.value
        await db_session.flush()
        erased_detail = await app_client.get(
            f"/api/brands/me/drops/{drop.id}", headers=brand_headers
        )
        assert erased_detail.status_code == 200, erased_detail.text
        assert erased_detail.json()["data"]["applications"][0]["activationKit"] is None

    async def test_org_sees_fulfillment_only_after_acceptance(
        self, app_client: AsyncClient, db_session
    ):
        """B1: pending seats get null kit and null wide instructions."""

        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand, fulfillment_mode="instructions")
        drop.fulfillment_instructions = "Post a reel and tag us."
        org_user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, org_user)
        seat = await make_application(db_session, drop, org)
        await db_session.flush()
        org_headers = {"Authorization": f"Bearer {mint_access_token(org_user)}"}

        pending = await app_client.get(f"/api/campaigns/{seat.id}", headers=org_headers)
        assert pending.status_code == 200, pending.text
        assert pending.json()["data"]["fulfillmentInstructions"] is None
        assert pending.json()["data"]["activationKit"] is None
        pending_list = await app_client.get("/api/campaigns", headers=org_headers)
        assert pending_list.json()["data"][0]["fulfillmentInstructions"] is None

        seat.decision = ApplicationDecision.ACCEPTED.value
        seat.decision_sent_at = utcnow()
        await db_session.flush()

        accepted = await app_client.get(f"/api/campaigns/{seat.id}", headers=org_headers)
        assert accepted.status_code == 200, accepted.text
        assert accepted.json()["data"]["fulfillmentInstructions"] == "Post a reel and tag us."

    async def test_brand_writes_wide_instructions_and_seat_kit(
        self, app_client: AsyncClient, db_session
    ):
        drop, org_user, seat = await _accepted_seat(db_session, fulfillment_mode="instructions")
        brand_user = await _brand_user(db_session, drop)
        brand_headers = {"Authorization": f"Bearer {mint_access_token(brand_user)}"}

        wide = await app_client.put(
            f"/api/brands/me/drops/{drop.id}/fulfillment-instructions",
            json={"instructions": "Post a story and tag us."},
            headers=brand_headers,
        )
        assert wide.status_code == 200, wide.text
        assert wide.json()["data"]["fulfillmentInstructions"] == "Post a story and tag us."

        note = await app_client.put(
            f"/api/brands/me/drops/{drop.id}/applications/{seat.id}/activation-kit",
            json={"instructions": "Mention the welcome fair."},
            headers=brand_headers,
        )
        assert note.status_code == 200, note.text
        assert note.json()["data"]["instructions"] == "Mention the welcome fair."

        org_headers = {"Authorization": f"Bearer {mint_access_token(org_user)}"}
        org_view = await app_client.get(f"/api/campaigns/{seat.id}", headers=org_headers)
        assert org_view.json()["data"]["fulfillmentInstructions"] == "Post a story and tag us."
        assert (
            org_view.json()["data"]["activationKit"]["instructions"] == "Mention the welcome fair."
        )

    async def test_admin_fulfillment_instructions_allowed_after_wrap(
        self, app_client: AsyncClient, db_session
    ):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand, fulfillment_mode="link")
        drop.wrapped_at = utcnow()
        await db_session.flush()
        headers = await admin_headers(db_session)

        fixed = await app_client.patch(
            f"/api/admin/drops/{drop.id}",
            json={"fulfillmentInstructions": "Use the updated link."},
            headers=headers,
        )
        assert fixed.status_code == 200, fixed.text
        assert fixed.json()["data"]["fulfillmentInstructions"] == "Use the updated link."

        cleared = await app_client.patch(
            f"/api/admin/drops/{drop.id}",
            json={"fulfillmentInstructions": ""},
            headers=headers,
        )
        assert cleared.status_code == 200, cleared.text
        assert cleared.json()["data"]["fulfillmentInstructions"] is None

        # Structure stays frozen after wrap.
        logistics = await app_client.patch(
            f"/api/admin/drops/{drop.id}",
            json={"capacityTotal": 5},
            headers=headers,
        )
        assert logistics.status_code == 409, logistics.text

    @pytest.mark.parametrize(
        ("fulfillment_mode", "payload", "word"),
        [
            ("code", {"code": "TAILGATE10"}, "code"),
            ("link", {"url": "https://example.test/r/berkeley"}, "link"),
        ],
    )
    async def test_kit_ready_email_is_one_shot_with_mode_copy(
        self, app_client: AsyncClient, db_session, monkeypatch, fulfillment_mode, payload, word
    ):
        drop, org_user, seat = await _accepted_seat(db_session, fulfillment_mode=fulfillment_mode)
        org_user.edu_email = "org1@example.edu"
        await db_session.flush()
        brand_user = await _brand_user(db_session, drop)
        headers = {"Authorization": f"Bearer {mint_access_token(brand_user)}"}
        calls: list[tuple[tuple, dict]] = []

        async def capture(*args, **kwargs):
            calls.append((args, kwargs))
            return True

        monkeypatch.setattr(drop_notices, "schedule_email", capture)
        url = f"/api/brands/me/drops/{drop.id}/applications/{seat.id}/activation-kit"

        first = await app_client.put(url, json=payload, headers=headers)
        assert first.status_code == 200, first.text
        assert len(calls) == 1
        _, kwargs = calls[0]
        assert kwargs["paragraphs"][-1] == (
            f"Open the campaign to get your {word} and the steps to post."
        )

        # Later edits stay silent: the acceptance is the only reminder the org needs.
        edited = dict(payload)
        edited["code" if fulfillment_mode == "code" else "url"] = (
            "TAILGATE20" if fulfillment_mode == "code" else "https://example.test/r/updated"
        )
        second = await app_client.put(url, json=edited, headers=headers)
        assert second.status_code == 200, second.text
        assert len(calls) == 1

    async def test_instructions_kit_note_sends_no_ready_email(
        self, app_client: AsyncClient, db_session, monkeypatch
    ):
        drop, org_user, seat = await _accepted_seat(db_session, fulfillment_mode="instructions")
        org_user.edu_email = "org1@example.edu"
        await db_session.flush()
        brand_user = await _brand_user(db_session, drop)
        headers = {"Authorization": f"Bearer {mint_access_token(brand_user)}"}
        calls: list[tuple[tuple, dict]] = []

        async def capture(*args, **kwargs):
            calls.append((args, kwargs))
            return True

        monkeypatch.setattr(drop_notices, "schedule_email", capture)
        res = await app_client.put(
            f"/api/brands/me/drops/{drop.id}/applications/{seat.id}/activation-kit",
            json={"instructions": "Mention the welcome fair."},
            headers=headers,
        )
        assert res.status_code == 200, res.text
        assert calls == []

    async def test_draft_accepted_seat_kit_rejected(self, app_client: AsyncClient, db_session):
        _, _, seat = await _accepted_seat(db_session, fulfillment_mode="link")
        seat.decision_sent_at = None
        await db_session.flush()
        res = await app_client.put(
            f"/api/admin/applications/{seat.id}/activation-kit",
            json={"code": "DRAFT"},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 409, res.text

    async def test_non_physical_acceptance_email_copy(
        self, app_client: AsyncClient, db_session, monkeypatch
    ):
        drop, org_user, seat = await _accepted_seat(db_session, fulfillment_mode="link")
        org_user.edu_email = "org-kit@example.edu"
        seat.allocated_units = 4
        await db_session.flush()

        sender = AsyncMock(return_value=True)
        monkeypatch.setattr(drop_notices, "_send", sender)
        await drop_notices.notify_decisions(db_session, drop, [seat])

        sender.assert_awaited_once()
        body = sender.call_args.kwargs["paragraphs"]
        joined = " ".join(body)
        lowered = joined.lower()
        assert "your link" in lowered
        # The artifact lives on the campaign; this mail cannot promise the
        # kit-ready email because a wrapped drop never sends it.
        assert "appears there as soon as the brand adds it" in lowered
        assert "we will email you" not in lowered
        # A unit budget only means something on a drop that ships.
        assert "units are set aside" not in lowered
        assert "shipping address" not in joined

    async def test_non_physical_cancel_email_copy(
        self, app_client: AsyncClient, db_session, monkeypatch
    ):
        drop, org_user, seat = await _accepted_seat(db_session, fulfillment_mode="link")
        org_user.edu_email = "org-cancel@example.edu"
        await db_session.flush()

        sender = AsyncMock(return_value=True)
        monkeypatch.setattr(drop_notices, "_send", sender)
        await drop_notices.notify_canceled(db_session, drop)

        assert sender.await_count == 2
        org_call = sender.call_args_list[0]
        joined = " ".join(org_call.kwargs["paragraphs"])
        assert "package" not in joined

    async def test_pre_acceptance_withdrawal_does_not_lock_fulfillment(
        self, app_client: AsyncClient, db_session
    ):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand, fulfillment_mode="physical")
        org_user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, org_user)
        seat = await make_application(
            db_session,
            drop,
            org,
            decision=ApplicationDecision.APPLIED,
        )
        org_headers = {"Authorization": f"Bearer {mint_access_token(org_user)}"}
        withdrew = await app_client.post(
            f"/api/campaigns/{seat.id}/withdraw",
            headers=org_headers,
        )
        assert withdrew.status_code == 200, withdrew.text

        res = await app_client.patch(
            f"/api/admin/drops/{drop.id}",
            json={"fulfillmentMode": "link"},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 200, res.text
