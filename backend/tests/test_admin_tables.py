"""Admin table inspect + allowlisted patch (tools/buzz-admin-mcp/README.md)."""

from __future__ import annotations

import pytest
from httpx import AsyncClient

from app.models.enums import ApplicationDecision, PortalRole
from app.models.shipment import DropApplicationShipment
from app.security.password import hash_password
from tests.conftest import (
    admin_headers,
    make_application,
    make_brand,
    make_drop,
    make_notify,
    make_org,
    make_user,
    mint_access_token,
    persist,
)


class TestAdminTablesGate:
    async def test_non_admin_forbidden(self, app_client: AsyncClient, db_session) -> None:
        org_user = await persist(db_session, make_user(role=PortalRole.ORG))
        headers = {"Authorization": f"Bearer {mint_access_token(org_user)}"}
        res = await app_client.get("/api/admin/tables", headers=headers)
        assert res.status_code == 403

    async def test_unauthorized(self, app_client: AsyncClient) -> None:
        res = await app_client.get("/api/admin/tables")
        assert res.status_code == 401


class TestAdminTablesCatalog:
    async def test_lists_all_tables_and_flags_secrets(
        self, app_client: AsyncClient, db_session
    ) -> None:
        res = await app_client.get("/api/admin/tables", headers=await admin_headers(db_session))
        assert res.status_code == 200
        by_name = {item["name"]: item for item in res.json()["data"]}
        assert "users" in by_name
        assert "drop_application_shipments" in by_name
        assert "drop_application_activation_kits" in by_name
        assert by_name["drop_application_activation_kits"]["writable"] is False
        assert "org_ig_change_requests" in by_name
        assert "drop_apply_intents" in by_name
        assert by_name["drop_apply_intents"]["writable"] is False
        assert by_name["org_ig_change_requests"]["writable"] is False
        users_cols = {col["name"]: col for col in by_name["users"]["columns"]}
        assert users_cols["passwordHash"]["hidden"] is True
        assert users_cols["instagramAccessToken"]["hidden"] is True
        assert users_cols["tokenVersion"]["hidden"] is True
        assert users_cols["eduEmail"]["hidden"] is False
        assert users_cols["eduEmail"]["writable"] is True
        assert users_cols["status"]["writable"] is False
        posts_cols = {col["name"]: col for col in by_name["social_posts"]["columns"]}
        assert posts_cols["sourceAccount"]["hidden"] is True


class TestAdminTablesQuery:
    async def test_redacts_user_secrets(self, app_client: AsyncClient, db_session) -> None:
        user = make_user(role=PortalRole.ORG)
        user.password_hash = hash_password("not-a-real-password")
        user.instagram_access_token = "IG_SECRET_TOKEN"
        user.edu_email = "club@college.edu"
        await persist(db_session, user)

        res = await app_client.post(
            "/api/admin/tables/users/query",
            json={"filters": {"eduEmail": "club@college.edu"}},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 200
        rows = res.json()["data"]["rows"]
        assert len(rows) == 1
        assert rows[0]["eduEmail"] == "club@college.edu"
        assert "passwordHash" not in rows[0]
        assert "instagramAccessToken" not in rows[0]
        assert "tokenVersion" not in rows[0]
        assert "instagramUserId" not in rows[0]

    async def test_unknown_table(self, app_client: AsyncClient, db_session) -> None:
        res = await app_client.post(
            "/api/admin/tables/nope/query",
            json={},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 404

    async def test_rejects_hidden_filter(self, app_client: AsyncClient, db_session) -> None:
        res = await app_client.post(
            "/api/admin/tables/users/query",
            json={"filters": {"passwordHash": "x"}},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 400


class TestAdminTablesPatch:
    @pytest.mark.parametrize(
        ("table", "field", "value"),
        [
            ("users", "passwordHash", "x"),  # secret column
            ("users", "status", "active"),  # owned by the status machine
            ("organizations", "claimedInstagramUsername", "spoofed"),  # bind-mismatch column
        ],
    )
    async def test_rejects_protected_column(
        self, app_client: AsyncClient, db_session, table: str, field: str, value: str
    ) -> None:
        user = await persist(db_session, make_user(role=PortalRole.ORG))
        row_id = user.id if table == "users" else (await make_org(db_session, user)).id
        res = await app_client.patch(
            f"/api/admin/tables/{table}/{row_id}",
            json={"fields": {field: value}},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 400

    async def test_org_shipping_requires_review(self, app_client: AsyncClient, db_session) -> None:
        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user, org_name="Ship Club")
        res = await app_client.patch(
            f"/api/admin/tables/organizations/{org.id}",
            json={
                "fields": {
                    "shippingLine1": "123 College Ave",
                    "shippingCity": "Ithaca",
                    "shippingState": "NY",
                    "shippingPostalCode": "14850",
                }
            },
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 400
        await db_session.refresh(org)
        assert org.shipping_line1 is None

    async def test_patches_drop_title(self, app_client: AsyncClient, db_session) -> None:
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand, title="Old Title")
        res = await app_client.patch(
            f"/api/admin/tables/drops/{drop.id}",
            json={"fields": {"title": "New Title"}},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 200
        assert res.json()["data"]["row"]["title"] == "New Title"

    async def test_get_row(self, app_client: AsyncClient, db_session) -> None:
        brand = await make_brand(db_session, brand_name="Acme")
        res = await app_client.get(
            f"/api/admin/tables/brands/{brand.id}",
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 200
        assert res.json()["data"]["row"]["brandName"] == "Acme"

    async def test_rejects_duplicate_shipment_tracking(
        self, app_client: AsyncClient, db_session
    ) -> None:
        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user)
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand)
        app = await make_application(db_session, drop, org, decision=ApplicationDecision.ACCEPTED)
        first = DropApplicationShipment(
            application_id=app.id, tracking_number="1ZAAAA", carrier="ups"
        )
        second = DropApplicationShipment(
            application_id=app.id, tracking_number="1ZBBBB", carrier="ups"
        )
        db_session.add_all([first, second])
        await db_session.flush()

        res = await app_client.patch(
            f"/api/admin/tables/drop_application_shipments/{second.id}",
            json={"fields": {"trackingNumber": "1ZAAAA"}},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 409
        assert res.json()["error"]["code"] == "VALIDATION_ERROR"

    async def test_rejects_non_numeric_notify_minutes(
        self, app_client: AsyncClient, db_session
    ) -> None:
        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user)
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand)
        notify = await make_notify(db_session, org, drop)

        res = await app_client.patch(
            f"/api/admin/tables/notify_me/{notify.id}",
            json={"fields": {"reminderMinutes": "soon"}},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 400
        assert res.json()["error"]["code"] == "VALIDATION_ERROR"

    async def test_patches_org_category_member_count_and_tiktok_handle_together(
        self, app_client: AsyncClient, db_session
    ) -> None:
        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user, org_name="Combo Club")
        org.category = "social"
        org.member_count = 10
        org.tiktok_handle = "old_handle"
        await db_session.flush()

        res = await app_client.patch(
            f"/api/admin/tables/organizations/{org.id}",
            json={
                "fields": {
                    "category": "fraternity",
                    "memberCount": 75,
                    "tiktokHandle": "@next_handle",
                }
            },
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 200, res.text
        row = res.json()["data"]["row"]
        assert row["category"] == "fraternity"
        assert row["memberCount"] == 75
        assert row["tiktokHandle"] == "next_handle"

        await db_session.refresh(org)
        assert org.category == "fraternity"
        assert org.member_count == 75
        assert org.tiktok_handle == "next_handle"

    async def test_rejects_org_tiktok_handle_when_connected_without_mutating_other_fields(
        self, app_client: AsyncClient, db_session
    ) -> None:
        from datetime import timedelta

        from app.models.org_tiktok_connection import OrgTiktokConnection
        from app.security.token_crypto import encrypt_token
        from app.timeutils import utcnow

        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user, org_name="Connected Club")
        org.category = "social"
        org.member_count = 20
        db_session.add(
            OrgTiktokConnection(
                org_id=org.id,
                open_id="tt-admin-lock",
                access_token=encrypt_token("tok"),
                access_token_expires_at=utcnow() + timedelta(hours=1),
            )
        )
        await db_session.flush()

        res = await app_client.patch(
            f"/api/admin/tables/organizations/{org.id}",
            json={"fields": {"category": "fraternity", "memberCount": 99, "tiktokHandle": "nope"}},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 409
        await db_session.refresh(org)
        assert org.category == "social"
        assert org.member_count == 20
