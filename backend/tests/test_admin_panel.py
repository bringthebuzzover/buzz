"""Tests for the admin panel's read endpoints (``/api/admin`` GETs).

Covers the role gate on every new route, the status/stage/attention filters, and
the signal definitions on the overview and health payloads. The signal tests are
the important ones: each asserts that a *specific* broken state from
buzz-ops ``engineering/gaps/`` is counted, so a refactor that silently drops one fails here.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from httpx import AsyncClient
from sqlalchemy import event

from app.models.brand_invite_token import BrandInviteToken
from app.models.enums import (
    ApplicationDecision,
    BrandStatus,
    OrgUserStatus,
    Platform,
    PortalRole,
    SocialMediaProductType,
)
from app.security.one_shot_tokens import hash_token
from app.services.admin import list_orgs
from app.timeutils import utcnow
from tests.conftest import (
    admin_headers,
    make_application,
    make_brand,
    make_drop,
    make_notify,
    make_org,
    make_social_post,
    make_suggestion,
    make_tracker_event,
    make_user,
    mint_access_token,
    persist,
)


def _signal(payload: dict, group: str, key: str) -> dict:
    """Pull one signal out of a health group by key."""
    return next(item for item in payload[group] if item["key"] == key)


def _queue(payload: dict, key: str) -> dict:
    return next(item for item in payload["queues"] if item["key"] == key)


def _warning(payload: dict, key: str) -> dict | None:
    return next((item for item in payload["warnings"] if item["key"] == key), None)


READ_ROUTES = [
    "/api/admin/overview",
    "/api/admin/health",
    "/api/admin/orgs",
    "/api/admin/brands",
    "/api/admin/drops",
]


async def _new_org(db_session):
    return await make_org(db_session, await persist(db_session, make_user(role=PortalRole.ORG)))


class TestPanelGate:
    async def test_non_admin_forbidden(self, app_client: AsyncClient, db_session):
        org_user = await persist(db_session, make_user(role=PortalRole.ORG))
        headers = {"Authorization": f"Bearer {mint_access_token(org_user)}"}
        for route in READ_ROUTES:
            res = await app_client.get(route, headers=headers)
            assert res.status_code == 403, route

    async def test_unauthorized(self, app_client: AsyncClient):
        for route in READ_ROUTES:
            res = await app_client.get(route)
            assert res.status_code == 401, route


class TestOrgList:
    async def test_connect_action_queries_are_batched(self, db_session, engine):
        first = await persist(db_session, make_user(role=PortalRole.ORG))
        await make_org(db_session, first)

        async def query_count() -> int:
            count = 0

            def count_queries(_conn, _cursor, statement, _parameters, _context, _many):
                nonlocal count
                if statement.lstrip().upper().startswith("SELECT"):
                    count += 1

            event.listen(engine.sync_engine, "before_cursor_execute", count_queries)
            try:
                await list_orgs(db_session, status="active")
            finally:
                event.remove(engine.sync_engine, "before_cursor_execute", count_queries)
            return count

        small_query_count = await query_count()
        for _ in range(5):
            user = await persist(db_session, make_user(role=PortalRole.ORG))
            await make_org(db_session, user)
        large_query_count = await query_count()

        assert small_query_count == large_query_count

    async def test_includes_profileless_users(self, app_client: AsyncClient, db_session):
        """A ``pending_org_profile`` user has no ``organizations`` row; the outer
        join must still surface them so an abandoned signup is visible."""
        await persist(
            db_session,
            make_user(role=PortalRole.ORG, status=OrgUserStatus.PENDING_ORG_PROFILE),
        )

        res = await app_client.get("/api/admin/orgs", headers=await admin_headers(db_session))
        assert res.status_code == 200
        rows = res.json()["data"]
        assert len(rows) == 1
        assert rows[0]["id"] is None
        assert rows[0]["orgName"] is None
        assert rows[0]["status"] == "pending_org_profile"

    async def test_status_filter(self, app_client: AsyncClient, db_session):
        active = await persist(
            db_session, make_user(role=PortalRole.ORG, status=OrgUserStatus.ACTIVE)
        )
        await make_org(db_session, active, org_name="Active Org")
        pending = await persist(
            db_session,
            make_user(role=PortalRole.ORG, status=OrgUserStatus.PENDING_APPROVAL),
        )
        await make_org(db_session, pending, org_name="Pending Org")

        headers = await admin_headers(db_session)
        res = await app_client.get("/api/admin/orgs?status=active", headers=headers)
        assert [r["orgName"] for r in res.json()["data"]] == ["Active Org"]

        res = await app_client.get("/api/admin/orgs", headers=headers)
        assert len(res.json()["data"]) == 2

    async def test_unknown_status_rejected(self, app_client: AsyncClient, db_session):
        res = await app_client.get(
            "/api/admin/orgs?status=not_a_status", headers=await admin_headers(db_session)
        )
        assert res.status_code == 400
        assert res.json()["error"]["code"] == "VALIDATION_ERROR"


class TestOrgDetail:
    async def test_returns_profile_and_tallies(self, app_client: AsyncClient, db_session):
        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user, org_name="Detail Org")
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand)
        await make_application(db_session, drop, org, decision=ApplicationDecision.ACCEPTED)
        await make_social_post(db_session, org)

        res = await app_client.get(
            f"/api/admin/orgs/{user.id}", headers=await admin_headers(db_session)
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["orgName"] == "Detail Org"
        assert data["applications"]["accepted"] == 1
        assert data["applications"]["applied"] == 0
        assert data["postCount"] == 1
        assert data["impersonatable"] is True

    async def test_brand_user_not_found_as_org(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        res = await app_client.get(
            f"/api/admin/orgs/{brand.user_id}", headers=await admin_headers(db_session)
        )
        assert res.status_code == 404

    async def test_unknown_org(self, app_client: AsyncClient, db_session):
        res = await app_client.get(
            f"/api/admin/orgs/{uuid.uuid4()}", headers=await admin_headers(db_session)
        )
        assert res.status_code == 404


class TestBrandList:
    async def test_separates_brand_and_user_status(self, app_client: AsyncClient, db_session):
        """``deny_brand`` never touches ``users.status``, so the row must carry
        both to distinguish live / invite-pending / orphaned."""
        brand = await make_brand(
            db_session,
            brand_name="Split Brand",
            contact_name="Test Applicant",
            marketing_budget="20k_50k",
        )

        res = await app_client.get("/api/admin/brands", headers=await admin_headers(db_session))
        assert res.status_code == 200
        row = res.json()["data"][0]
        assert row["status"] == BrandStatus.APPROVED.value
        assert row["userStatus"] == OrgUserStatus.ACTIVE.value
        assert row["passwordSet"] is False
        assert row["brandName"] == brand.brand_name
        assert row["contactName"] == "Test Applicant"
        assert row["marketingBudget"] == "20k_50k"

    async def test_status_filter(self, app_client: AsyncClient, db_session):
        pending = await make_brand(db_session, brand_name="Pending Brand")
        pending.status = BrandStatus.PENDING_REVIEW.value
        await make_brand(db_session, brand_name="Approved Brand")
        await db_session.flush()

        res = await app_client.get(
            "/api/admin/brands?status=pending_review", headers=await admin_headers(db_session)
        )
        assert [r["brandName"] for r in res.json()["data"]] == ["Pending Brand"]

    async def test_unknown_status_rejected(self, app_client: AsyncClient, db_session):
        res = await app_client.get(
            "/api/admin/brands?status=nope", headers=await admin_headers(db_session)
        )
        assert res.status_code == 400


class TestBrandDetail:
    async def test_includes_invite_state_and_drops(self, app_client: AsyncClient, db_session):
        brand = await make_brand(
            db_session,
            brand_name="Invited Brand",
            contact_name="Test Applicant",
            marketing_budget="100k_plus",
        )
        await make_drop(db_session, brand, title="Brand Drop")
        expires = utcnow() + timedelta(days=7)
        db_session.add(
            BrandInviteToken(
                id=uuid.uuid4(),
                user_id=brand.user_id,
                brand_id=brand.id,
                token_hash=hash_token(f"tok-{uuid.uuid4().hex}"),
                email=brand.company_email,
                expires_at=expires,
            )
        )
        await db_session.flush()

        res = await app_client.get(
            f"/api/admin/brands/{brand.id}", headers=await admin_headers(db_session)
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["contactName"] == "Test Applicant"
        assert data["marketingBudget"] == "100k_plus"
        assert data["invite"]["expiresAt"] is not None
        assert data["invite"]["usedAt"] is None
        assert [d["title"] for d in data["drops"]] == ["Brand Drop"]

    async def test_unknown_brand(self, app_client: AsyncClient, db_session):
        res = await app_client.get(
            f"/api/admin/brands/{uuid.uuid4()}", headers=await admin_headers(db_session)
        )
        assert res.status_code == 404


class TestDropList:
    async def test_counts_applicants_by_decision(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand, title="Counted Drop")
        for name, decision in (
            ("A", ApplicationDecision.APPLIED),
            ("B", ApplicationDecision.ACCEPTED),
            ("C", ApplicationDecision.ACCEPTED),
        ):
            user = await persist(db_session, make_user(role=PortalRole.ORG))
            org = await make_org(db_session, user, org_name=name)
            await make_application(db_session, drop, org, decision=decision)

        res = await app_client.get("/api/admin/drops", headers=await admin_headers(db_session))
        assert res.status_code == 200
        row = res.json()["data"][0]
        assert row["title"] == "Counted Drop"
        assert row["appliedCount"] == 1
        assert row["acceptedCount"] == 2

    async def test_stage_filter(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        await make_drop(db_session, brand, title="Draft", published_at=None)
        await make_drop(db_session, brand, title="Applying")

        res = await app_client.get(
            "/api/admin/drops?stage=applying", headers=await admin_headers(db_session)
        )
        assert [r["title"] for r in res.json()["data"]] == ["Applying"]
        assert res.json()["data"][0]["stage"] == "applying"

    async def test_attention_awaiting_decisions(self, app_client: AsyncClient, db_session):
        """Window closed with undecided or unsent seats."""
        brand = await make_brand(db_session)
        closed = dict(
            apply_open_at=utcnow() - timedelta(days=10), apply_close_at=utcnow() - timedelta(days=1)
        )
        waiting = await make_drop(db_session, brand, title="Waiting", **closed)
        done = await make_drop(db_session, brand, title="Done", **closed)
        still_open = await make_drop(db_session, brand, title="Open")
        for drop, decision in (
            (waiting, ApplicationDecision.APPLIED),
            (done, ApplicationDecision.ACCEPTED),
            (still_open, ApplicationDecision.APPLIED),
        ):
            org = await make_org(
                db_session, await persist(db_session, make_user(role=PortalRole.ORG))
            )
            await make_application(db_session, drop, org, decision=decision)

        res = await app_client.get(
            "/api/admin/drops?attention=awaiting_decisions",
            headers=await admin_headers(db_session),
        )
        assert [r["title"] for r in res.json()["data"]] == ["Waiting"]

    async def test_attention_no_tracking(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        untracked = await make_drop(db_session, brand, title="No TN")
        await make_drop(db_session, brand, title="No seats")
        lone = await _new_org(db_session)
        await make_application(db_session, untracked, lone, decision=ApplicationDecision.ACCEPTED)
        tracked = await make_drop(db_session, brand, title="Tracked")
        org_user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, org_user)
        app = await make_application(
            db_session, tracked, org, decision=ApplicationDecision.ACCEPTED
        )
        headers = await admin_headers(db_session)
        await app_client.post(
            f"/api/admin/applications/{app.id}/shipments",
            json={"trackingNumber": "1ZTRACKED"},
            headers=headers,
        )

        res = await app_client.get("/api/admin/drops?attention=no_tracking", headers=headers)
        assert [r["title"] for r in res.json()["data"]] == ["No TN"]

    async def test_unknown_filters_rejected(self, app_client: AsyncClient, db_session):
        headers = await admin_headers(db_session)
        assert (
            await app_client.get("/api/admin/drops?stage=bogus", headers=headers)
        ).status_code == 400
        assert (
            await app_client.get("/api/admin/drops?attention=bogus", headers=headers)
        ).status_code == 400
        assert (
            await app_client.get("/api/admin/drops?stage=live&stage=bogus", headers=headers)
        ).status_code == 400
        assert (
            await app_client.get(
                "/api/admin/drops?attention=no_tracking&attention=bogus", headers=headers
            )
        ).status_code == 400

    async def test_multi_stage_filter_ors(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        await make_drop(db_session, brand, title="Early", published_at=None)
        await make_drop(db_session, brand, title="Active")
        await make_drop(db_session, brand, title="Finished", wrapped_at=utcnow())

        res = await app_client.get(
            "/api/admin/drops?stage=draft&stage=applying",
            headers=await admin_headers(db_session),
        )
        assert sorted(r["title"] for r in res.json()["data"]) == ["Active", "Early"]

    async def test_multi_attention_filter_ors(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        overdue = await make_drop(
            db_session,
            brand,
            title="Overdue",
            apply_open_at=utcnow() - timedelta(days=10),
            apply_close_at=utcnow() - timedelta(days=1),
        )
        untracked = await make_drop(db_session, brand, title="No TN")
        await make_drop(db_session, brand, title="Open")
        for drop, decision in (
            (overdue, ApplicationDecision.APPLIED),
            (untracked, ApplicationDecision.ACCEPTED),
        ):
            org = await make_org(
                db_session, await persist(db_session, make_user(role=PortalRole.ORG))
            )
            await make_application(db_session, drop, org, decision=decision)

        res = await app_client.get(
            "/api/admin/drops?attention=awaiting_decisions&attention=no_tracking",
            headers=await admin_headers(db_session),
        )
        assert sorted(r["title"] for r in res.json()["data"]) == ["No TN", "Overdue"]

    async def test_stage_and_attention_combine(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        untracked = await make_drop(db_session, brand, title="No TN")
        lone = await _new_org(db_session)
        await make_application(db_session, untracked, lone, decision=ApplicationDecision.ACCEPTED)
        wrapped = await make_drop(db_session, brand, title="Wrapped", wrapped_at=utcnow())
        other = await make_org(
            db_session, await persist(db_session, make_user(role=PortalRole.ORG))
        )
        await make_application(db_session, wrapped, other, decision=ApplicationDecision.ACCEPTED)
        tracked = await make_drop(db_session, brand, title="Tracked")
        org_user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, org_user)
        app = await make_application(
            db_session, tracked, org, decision=ApplicationDecision.ACCEPTED
        )
        headers = await admin_headers(db_session)
        await app_client.post(
            f"/api/admin/applications/{app.id}/shipments",
            json={"trackingNumber": "1ZTRACKED"},
            headers=headers,
        )

        res = await app_client.get(
            "/api/admin/drops?stage=applying&stage=live&attention=no_tracking",
            headers=headers,
        )
        assert [r["title"] for r in res.json()["data"]] == ["No TN"]


class TestDropDetail:
    async def test_returns_applicants_and_timeline(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand, title="Detail Drop", total_product_units=10)
        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user, org_name="Applicant Org")
        org.follower_count = 1262
        org.shipping_city = "Berkeley"
        org.shipping_state = "CA"
        org.delivery_address = "2301 Bancroft Way, Berkeley, CA 94720"
        application = await make_application(
            db_session, drop, org, decision=ApplicationDecision.ACCEPTED
        )
        application.allocated_units = 4
        await make_tracker_event(db_session, drop, note="kickoff")
        post = await make_social_post(db_session, org)
        await make_suggestion(db_session, post, application)
        await db_session.flush()

        res = await app_client.get(
            f"/api/admin/drops/{drop.id}", headers=await admin_headers(db_session)
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["title"] == "Detail Drop"
        assert data["allocatedUnits"] == 4
        assert data["pendingSuggestionCount"] == 1
        assert len(data["applicants"]) == 1
        assert data["applicants"][0]["orgName"] == "Applicant Org"
        assert data["applicants"][0]["followerCount"] == 1262
        assert data["applicants"][0]["shippingCity"] == "Berkeley"
        assert data["applicants"][0]["shippingState"] == "CA"
        assert [e["note"] for e in data["trackerEvents"]] == ["kickoff"]

    async def test_unknown_drop(self, app_client: AsyncClient, db_session):
        res = await app_client.get(
            f"/api/admin/drops/{uuid.uuid4()}", headers=await admin_headers(db_session)
        )
        assert res.status_code == 404


class TestOverview:
    async def test_queues_carry_count_and_oldest(self, app_client: AsyncClient, db_session):
        user = await persist(
            db_session,
            make_user(role=PortalRole.ORG, status=OrgUserStatus.PENDING_APPROVAL),
        )
        await make_org(db_session, user)
        brand = await make_brand(db_session, brand_name="Waiting")
        brand.status = BrandStatus.PENDING_REVIEW.value
        await db_session.flush()

        res = await app_client.get("/api/admin/overview", headers=await admin_headers(db_session))
        assert res.status_code == 200
        data = res.json()["data"]
        orgs = _queue(data, "orgs_pending_approval")
        assert orgs["count"] == 1
        assert orgs["oldestAt"] is not None
        assert _queue(data, "brands_pending_review")["count"] == 1
        assert _queue(data, "orgs_ig_bind_mismatch")["count"] == 0
        assert data["items"] == []

    async def test_awaiting_decisions_queue(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        drop = await make_drop(
            db_session,
            brand,
            apply_open_at=utcnow() - timedelta(days=10),
            apply_close_at=utcnow() - timedelta(days=2),
        )
        org = await _new_org(db_session)
        await make_application(db_session, drop, org)

        res = await app_client.get("/api/admin/overview", headers=await admin_headers(db_session))
        queue = _queue(res.json()["data"], "drops_awaiting_decisions")
        assert queue["count"] == 1
        assert queue["oldestAt"] is not None

    async def test_warnings_omit_zero_counts(self, app_client: AsyncClient, db_session):
        res = await app_client.get("/api/admin/overview", headers=await admin_headers(db_session))
        assert res.json()["data"]["warnings"] == []

    async def test_warns_on_unredeemed_brand_invite(self, app_client: AsyncClient, db_session):
        """Approved brand with no password can never set one — the invite is
        only issued from ``approve_brand``, which requires ``pending_review``."""
        await make_brand(db_session, brand_name="Locked Out")

        res = await app_client.get("/api/admin/overview", headers=await admin_headers(db_session))
        warning = _warning(res.json()["data"], "brand_invite_never_redeemed")
        assert warning is not None and warning["count"] == 1

    async def test_warns_on_stranded_applicants(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand, wrapped_at=utcnow())
        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user)
        await make_application(db_session, drop, org, decision=ApplicationDecision.APPLIED)
        await db_session.flush()

        res = await app_client.get("/api/admin/overview", headers=await admin_headers(db_session))
        warning = _warning(res.json()["data"], "stranded_applicants")
        assert warning is not None and warning["count"] == 1


class TestHealth:
    async def test_groups_present(self, app_client: AsyncClient, db_session):
        res = await app_client.get("/api/admin/health", headers=await admin_headers(db_session))
        assert res.status_code == 200
        data = res.json()["data"]
        assert {"generatedAt", "pipeline", "instagramTokens", "integrity", "silent"} <= set(data)
        assert [s["key"] for s in data["pipeline"]] == [
            "metric_sync",
            "token_cleanup",
            "token_refresh",
        ]

    async def test_instagram_token_buckets(self, app_client: AsyncClient, db_session):
        from app.security.token_crypto import encrypt_token

        expired = await persist(db_session, make_user(role=PortalRole.ORG))
        expired.instagram_access_token = encrypt_token("tok")
        expired.instagram_token_expires_at = utcnow() - timedelta(days=1)
        healthy = await persist(db_session, make_user(role=PortalRole.ORG))
        healthy.instagram_access_token = encrypt_token("tok")
        healthy.instagram_token_expires_at = utcnow() + timedelta(days=60)
        await persist(db_session, make_user(role=PortalRole.ORG))  # no token at all
        await db_session.flush()

        res = await app_client.get("/api/admin/health", headers=await admin_headers(db_session))
        tokens = res.json()["data"]["instagramTokens"]
        assert _signal({"instagramTokens": tokens}, "instagramTokens", "expired")["count"] == 1
        assert _signal({"instagramTokens": tokens}, "instagramTokens", "healthy")["count"] == 1
        assert _signal({"instagramTokens": tokens}, "instagramTokens", "missing")["count"] == 1
        assert (
            _signal({"instagramTokens": tokens}, "instagramTokens", "undecryptable")["count"] == 0
        )
        # Expiring-soon is the refresh job's normal workload, not a problem.
        assert (
            _signal({"instagramTokens": tokens}, "instagramTokens", "expiring_soon")["ok"] is True
        )

    async def test_notify_me_debt_counted(self, app_client: AsyncClient, db_session):
        """An enabled row on an opened drop that the reminder job never stamped
        is a reminder the subscriber never got."""
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand)
        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user)
        await make_notify(db_session, org, drop)

        res = await app_client.get("/api/admin/health", headers=await admin_headers(db_session))
        signal = _signal(res.json()["data"], "silent", "notify_me_never_sent")
        assert signal["count"] == 1
        assert signal["ok"] is False

    async def test_notify_me_debt_clears_once_sent(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand)
        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user)
        notify = await make_notify(db_session, org, drop)
        notify.sent_at = datetime.now(timezone.utc)
        await db_session.flush()

        res = await app_client.get("/api/admin/health", headers=await admin_headers(db_session))
        signal = _signal(res.json()["data"], "silent", "notify_me_never_sent")
        assert signal["count"] == 0
        assert signal["ok"] is True

    async def test_over_capacity_detected(self, app_client: AsyncClient, db_session):
        """BUZZ decisions ignore capacity, so a drop can go over it. This is
        the standing query that catches it."""
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand, capacity_total=1)
        for name in ("One", "Two"):
            user = await persist(db_session, make_user(role=PortalRole.ORG))
            org = await make_org(db_session, user, org_name=name)
            await make_application(db_session, drop, org, decision=ApplicationDecision.ACCEPTED)

        res = await app_client.get("/api/admin/health", headers=await admin_headers(db_session))
        assert _signal(res.json()["data"], "integrity", "accepted_over_capacity")["count"] == 1

    async def test_units_over_budget_detected(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand, capacity_total=5, total_product_units=3)
        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user)
        application = await make_application(
            db_session, drop, org, decision=ApplicationDecision.ACCEPTED
        )
        application.allocated_units = 9
        await db_session.flush()

        res = await app_client.get("/api/admin/health", headers=await admin_headers(db_session))
        assert _signal(res.json()["data"], "integrity", "units_over_budget")["count"] == 1

    async def test_pending_suggestions_counted(self, app_client: AsyncClient, db_session):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand)
        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user)
        application = await make_application(
            db_session, drop, org, decision=ApplicationDecision.ACCEPTED
        )
        post = await make_social_post(db_session, org)
        await make_suggestion(db_session, post, application)

        res = await app_client.get("/api/admin/health", headers=await admin_headers(db_session))
        assert _signal(res.json()["data"], "silent", "pending_suggestions")["count"] == 1

    async def test_failed_job_run_does_not_count_as_heartbeat(
        self, app_client: AsyncClient, db_session
    ):
        """A failed JobRun must not refresh last-run age — only ok=true runs do."""
        from app.models.job_run import JobRun

        failed = JobRun(
            id=uuid.uuid4(),
            job="token_cleanup",
            started_at=utcnow() - timedelta(minutes=30),
            finished_at=utcnow() - timedelta(minutes=25),
            ok=False,
            summary={"error": "boom"},
        )
        db_session.add(failed)
        await db_session.flush()

        res = await app_client.get("/api/admin/health", headers=await admin_headers(db_session))
        detail = _signal(res.json()["data"], "pipeline", "token_cleanup")["detail"]
        assert "last run" not in detail

        ok_run = JobRun(
            id=uuid.uuid4(),
            job="token_cleanup",
            started_at=utcnow() - timedelta(minutes=10),
            finished_at=utcnow() - timedelta(minutes=5),
            ok=True,
            summary={"verification_tokens_deleted": 0},
        )
        db_session.add(ok_run)
        await db_session.flush()

        res = await app_client.get("/api/admin/health", headers=await admin_headers(db_session))
        detail = _signal(res.json()["data"], "pipeline", "token_cleanup")["detail"]
        assert "last run" in detail

    async def test_story_posts_excluded_from_refresh_counters(
        self, app_client: AsyncClient, db_session
    ):
        """STORYs never refresh; they must not inflate sync-debt signals."""

        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user)
        feed = await make_social_post(db_session, org, caption="feed debt")
        feed.metrics_updated_at = None
        story = await make_social_post(
            db_session, org, caption="story", media_product_type=SocialMediaProductType.STORY
        )
        story.metrics_updated_at = None
        await db_session.flush()

        res = await app_client.get("/api/admin/health", headers=await admin_headers(db_session))
        data = res.json()["data"]
        assert _signal(data, "silent", "posts_never_refreshed")["count"] == 1
        assert _signal(data, "pipeline", "metric_sync")["count"] == 1

    async def test_tiktok_posts_excluded_from_posts_missing_insights(
        self, app_client: AsyncClient, db_session
    ):
        """TikTok exposes no Instagram insights endpoint; omitting views is not IG scope debt."""

        user = await persist(db_session, make_user(role=PortalRole.ORG))
        org = await make_org(db_session, user)
        tt = await make_social_post(db_session, org, caption="tiktok video")
        tt.platform = Platform.TIKTOK.value
        tt.external_id = "tt-no-views"
        tt.metrics_updated_at = utcnow()
        tt.reach = None
        tt.views = None
        tt.total_interactions = None

        ig = await make_social_post(db_session, org, caption="ig missing insights")
        ig.platform = Platform.INSTAGRAM.value
        ig.external_id = "ig-no-insights"
        ig.metrics_updated_at = utcnow()
        ig.reach = None
        ig.views = None
        ig.total_interactions = None
        await db_session.flush()

        res = await app_client.get("/api/admin/health", headers=await admin_headers(db_session))
        data = res.json()["data"]
        assert _signal(data, "silent", "posts_missing_insights")["count"] == 1

    async def test_frozen_and_stale_source_posts_excluded_from_metric_sync_stale(
        self, app_client: AsyncClient, db_session
    ):
        """Frozen posts and posts from disconnected/replaced accounts cannot refresh."""

        from app.models.org_tiktok_connection import OrgTiktokConnection
        from app.security.token_crypto import encrypt_token

        user = await persist(
            db_session, make_user(role=PortalRole.ORG, instagram_user_id="ig-live")
        )
        org = await make_org(db_session, user)
        db_session.add(
            OrgTiktokConnection(
                org_id=org.id,
                open_id="tt-live",
                access_token=encrypt_token("tok"),
                access_token_expires_at=utcnow() + timedelta(hours=1),
            )
        )
        stale_ts = utcnow() - timedelta(hours=30)

        frozen = await make_social_post(db_session, org, caption="frozen")
        frozen.external_id = "ig-frozen"
        frozen.metrics_frozen_at = utcnow()
        frozen.metrics_updated_at = stale_ts

        ig_old = await make_social_post(db_session, org, caption="ig old account")
        ig_old.external_id = "ig-old"
        ig_old.source_account = "ig-replaced"
        ig_old.metrics_updated_at = stale_ts

        tt_old = await make_social_post(db_session, org, caption="tt old account")
        tt_old.platform = Platform.TIKTOK.value
        tt_old.external_id = "tt-old"
        tt_old.source_account = "tt-replaced"
        tt_old.metrics_updated_at = stale_ts

        # Disconnected TikTok org: recorded source_account is stale.
        disconnected_user = await persist(db_session, make_user(role=PortalRole.ORG))
        disconnected_org = await make_org(db_session, disconnected_user, org_name="Disconnected TT")
        tt_disc = await make_social_post(db_session, disconnected_org, caption="tt disconnected")
        tt_disc.platform = Platform.TIKTOK.value
        tt_disc.external_id = "tt-disc"
        tt_disc.source_account = "tt-gone"
        tt_disc.metrics_updated_at = stale_ts

        # Still refreshable: legacy null source_account, live IG, live TikTok.
        ig_legacy = await make_social_post(db_session, org, caption="ig legacy")
        ig_legacy.external_id = "ig-legacy"
        ig_legacy.source_account = None
        ig_legacy.metrics_updated_at = stale_ts

        ig_live = await make_social_post(db_session, org, caption="ig live")
        ig_live.external_id = "ig-live-post"
        ig_live.source_account = "ig-live"
        ig_live.metrics_updated_at = stale_ts

        tt_live = await make_social_post(db_session, org, caption="tt live")
        tt_live.platform = Platform.TIKTOK.value
        tt_live.external_id = "tt-live-post"
        tt_live.source_account = "tt-live"
        tt_live.metrics_updated_at = stale_ts

        await db_session.flush()

        res = await app_client.get("/api/admin/health", headers=await admin_headers(db_session))
        data = res.json()["data"]
        assert _signal(data, "pipeline", "metric_sync")["count"] == 3


class TestAdminSeatDecisions:
    async def test_admin_decides_any_time_and_sends(self, app_client: AsyncClient, db_session):
        """BUZZ is not bound by the window or capacity (late adds, swaps)."""
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand, capacity_total=1)  # window still open
        apps = []
        for name in ("Theta", "Iota"):
            org = await make_org(
                db_session, await persist(db_session, make_user(role=PortalRole.ORG)), org_name=name
            )
            apps.append(await make_application(db_session, drop, org))
        headers = await admin_headers(db_session)

        for application in apps:
            res = await app_client.put(
                f"/api/admin/drops/{drop.id}/applications/{application.id}/decision",
                json={"decision": "accepted"},
                headers=headers,
            )
            assert res.status_code == 200, res.text
        res = await app_client.post(f"/api/admin/drops/{drop.id}/send-decisions", headers=headers)
        assert res.status_code == 200
        assert res.json()["data"] == {"acceptedCount": 2, "deniedCount": 0}

    async def test_admin_change_to_sent_seat_makes_it_unsent(
        self, app_client: AsyncClient, db_session
    ):
        brand = await make_brand(db_session)
        drop = await make_drop(db_session, brand)
        org = await _new_org(db_session)
        application = await make_application(
            db_session, drop, org, decision=ApplicationDecision.DENIED
        )
        res = await app_client.put(
            f"/api/admin/drops/{drop.id}/applications/{application.id}/decision",
            json={"decision": "accepted"},
            headers=await admin_headers(db_session),
        )
        assert res.status_code == 200
        await db_session.refresh(application)
        assert application.decision == ApplicationDecision.ACCEPTED.value
        assert application.decision_sent_at is None
