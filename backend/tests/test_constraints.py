"""Pin the §3.2 hard database constraints.

Each test inserts a first row that succeeds, then attempts a second row
that violates a unique or check constraint, and asserts that the second
flush raises ``IntegrityError``. These tests exist specifically so a
future model edit that silently drops one of these constraints fails
loudly in CI.

The most important assertion is ``test_one_post_one_campaign``: the
buzz-ops product/PRODUCT.md §4.2 invariant "one post can belong to at most one campaign"
is encoded as ``UNIQUE(post_id)`` on ``post_campaign_links`` and is the
hard rule the entire attribution model depends on.

The ``db_session`` fixture (see ``conftest.py``) wraps each test in an
outer transaction with an inner SAVEPOINT, so an ``IntegrityError``
caught here only burns the savepoint — the connection stays usable for
the test's own assertions and rolls back fully at teardown.
"""

from __future__ import annotations

import uuid
from datetime import timedelta

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Brand,
    Drop,
    DropApplication,
    NotifyMe,
    Organization,
    OrgIgChangeRequest,
    OrgTiktokConnection,
    PostCampaignLink,
    PostCampaignSuggestion,
    SocialPost,
    User,
)
from app.models.enums import (
    ApplicationDecision,
    BrandStatus,
    OrgUserStatus,
    Platform,
    PortalRole,
    PostLinkSource,
    SocialMediaProductType,
    SocialMediaType,
    SuggestionMatchReason,
)
from app.security.token_crypto import encrypt_token
from app.timeutils import utcnow


async def _seed_org_brand_drop_post(
    session: AsyncSession, suffix: str
) -> tuple[Organization, Brand, Drop, SocialPost, DropApplication]:
    """Helper to set up the parent rows the link/suggestion constraints need."""

    org_user = User(
        portal_role=PortalRole.ORG.value,
        status=OrgUserStatus.ACTIVE.value,
        instagram_user_id=f"ig_{suffix}",
        edu_email=f"{suffix}@uni.edu",
    )
    brand_user = User(
        portal_role=PortalRole.BRAND.value,
        status=OrgUserStatus.ACTIVE.value,
    )
    session.add_all([org_user, brand_user])
    await session.flush()

    org = Organization(
        user_id=org_user.id,
        org_name=f"Org {suffix}",
        university="Test U",
    )
    brand = Brand(
        user_id=brand_user.id,
        brand_name=f"Brand {suffix}",
        company_email=f"brand_{suffix}@test.example",
        status=BrandStatus.APPROVED.value,
    )
    session.add_all([org, brand])
    await session.flush()

    drop = Drop(
        brand_id=brand.id,
        title=f"Drop {suffix}",
        description="x",
        image="https://example.com/img.png",
        location="SF",
        capacity_total=5,
        apply_open_at=utcnow() - timedelta(days=1),
        apply_close_at=utcnow() + timedelta(days=1),
    )
    session.add(drop)
    await session.flush()

    app = DropApplication(
        drop_id=drop.id,
        org_id=org.id,
        decision=ApplicationDecision.ACCEPTED.value,
    )
    post = SocialPost(
        org_id=org.id,
        platform=Platform.INSTAGRAM.value,
        external_id=f"ig_post_{suffix}",
        url=f"https://instagram.com/p/{suffix}",
        caption="x",
        media_type=SocialMediaType.IMAGE.value,
        media_product_type=SocialMediaProductType.FEED.value,
        posted_at=utcnow(),
    )
    session.add_all([app, post])
    await session.flush()
    return org, brand, drop, post, app


@pytest.mark.asyncio
async def test_one_post_one_campaign(db_session: AsyncSession) -> None:
    """buzz-ops product/PRODUCT.md §4.2: a single post can belong to at most one campaign.

    Enforced by ``UNIQUE(post_id)`` on ``post_campaign_links``. This is the
    most important constraint in the schema and the reason every reattribution
    flow is allowed to be naive (just insert a new link after deleting the old).
    """

    _, _, _drop, post, app = await _seed_org_brand_drop_post(db_session, "linkone")

    db_session.add(
        PostCampaignLink(
            post_id=post.id,
            application_id=app.id,
            source=PostLinkSource.ORG_MANUAL.value,
        )
    )
    await db_session.flush()

    db_session.add(
        PostCampaignLink(
            post_id=post.id,  # same post — must collide
            application_id=app.id,
            source=PostLinkSource.AUTO_SUGGESTED.value,
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.asyncio
async def test_notify_me_unique_org_drop(db_session: AsyncSession) -> None:
    """Each (org, drop) pair holds at most one notification preference."""

    org, _, drop, _, _ = await _seed_org_brand_drop_post(db_session, "notifyone")

    db_session.add(NotifyMe(org_id=org.id, drop_id=drop.id, reminder_minutes=15))
    await db_session.flush()

    db_session.add(NotifyMe(org_id=org.id, drop_id=drop.id, reminder_minutes=60))
    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.asyncio
async def test_drop_application_unique_active_blocks_duplicate(
    db_session: AsyncSession,
) -> None:
    """At most one non-denied application per (drop, org) (partial unique index)."""

    org, _, drop, _, _ = await _seed_org_brand_drop_post(db_session, "dupapp")
    # The helper already added one ACCEPTED (non-denied) application.
    db_session.add(
        DropApplication(
            drop_id=drop.id,
            org_id=org.id,
            decision=ApplicationDecision.APPLIED.value,
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.asyncio
async def test_drop_application_denied_coexists_with_active(
    db_session: AsyncSession,
) -> None:
    """A denied application doesn't count toward the active-uniqueness rule, so
    an org can re-apply after a denial (denied + non-denied rows coexist)."""

    org, _, drop, _, _ = await _seed_org_brand_drop_post(db_session, "denyok")
    # Helper added one ACCEPTED row; a DENIED row for the same (drop, org) is
    # outside the partial index predicate and must NOT raise.
    db_session.add(
        DropApplication(
            drop_id=drop.id,
            org_id=org.id,
            decision=ApplicationDecision.DENIED.value,
        )
    )
    await db_session.flush()  # no IntegrityError


@pytest.mark.asyncio
async def test_suggestion_unique_post_application(db_session: AsyncSession) -> None:
    """``post_campaign_suggestions`` is idempotent on (post_id, application_id)."""

    _, _, _drop, post, app = await _seed_org_brand_drop_post(db_session, "sugone")

    db_session.add(
        PostCampaignSuggestion(
            post_id=post.id,
            application_id=app.id,
            match_reason=SuggestionMatchReason.BRAND_HANDLE_CAPTION.value,
            match_evidence="@brand",
        )
    )
    await db_session.flush()

    db_session.add(
        PostCampaignSuggestion(
            post_id=post.id,
            application_id=app.id,
            match_reason=SuggestionMatchReason.CAMPAIGN_HASHTAG.value,
            match_evidence="#brandtag",
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.asyncio
async def test_users_unique_org_instagram_username_case_insensitive(
    db_session: AsyncSession,
) -> None:
    """Non-erased orgs cannot share a claimed handle, even with different case.

    Enforced by the partial unique index on ``lower(instagram_username)``.
    Sequential apply already 409s in ``test_org_apply``; this is the DB
    invariant that concurrent applies cannot race past the SELECT.
    """

    db_session.add(
        User(
            portal_role=PortalRole.ORG.value,
            status=OrgUserStatus.ACTIVE.value,
            instagram_username="CampusGreeks",
        )
    )
    await db_session.flush()

    db_session.add(
        User(
            portal_role=PortalRole.ORG.value,
            status=OrgUserStatus.PENDING_EMAIL_VERIFICATION.value,
            instagram_username="campusgreeks",
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.asyncio
async def test_users_erased_org_instagram_username_excluded_from_unique(
    db_session: AsyncSession,
) -> None:
    """Erased org rows are outside the partial index (handle reuse).

    Erase nulls ``instagram_username``, so a NULL erased row is not indexed.
    An erased row that still has a username also must not block a new claim.
    """

    db_session.add(
        User(
            portal_role=PortalRole.ORG.value,
            status=OrgUserStatus.ERASED.value,
            instagram_username=None,
        )
    )
    db_session.add(
        User(
            portal_role=PortalRole.ORG.value,
            status=OrgUserStatus.ERASED.value,
            instagram_username="freedhandle",
        )
    )
    await db_session.flush()

    db_session.add(
        User(
            portal_role=PortalRole.ORG.value,
            status=OrgUserStatus.ACTIVE.value,
            instagram_username="freedhandle",
        )
    )
    await db_session.flush()  # no IntegrityError


@pytest.mark.asyncio
async def test_users_unique_instagram_user_id(db_session: AsyncSession) -> None:
    """One Buzz account per Instagram identity."""

    db_session.add(
        User(
            portal_role=PortalRole.ORG.value,
            status=OrgUserStatus.ACTIVE.value,
            instagram_user_id="ig_duplicate",
        )
    )
    await db_session.flush()

    db_session.add(
        User(
            portal_role=PortalRole.ORG.value,
            status=OrgUserStatus.ACTIVE.value,
            instagram_user_id="ig_duplicate",
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()


async def _org_with_open_ticket(db_session: AsyncSession, suffix: str) -> tuple[Organization, User]:
    """An org with one ``awaiting_connect`` account-switch ticket."""

    user = User(
        portal_role=PortalRole.ORG.value,
        status=OrgUserStatus.ACTIVE.value,
        instagram_username=f"oneopen{suffix}",
    )
    db_session.add(user)
    await db_session.flush()
    org = Organization(user_id=user.id, org_name=f"One Open {suffix}", university="Test U")
    db_session.add(org)
    await db_session.flush()
    db_session.add(
        OrgIgChangeRequest(
            id=uuid.uuid4(),
            org_id=org.id,
            user_id=user.id,
            kind="account_switch",
            current_handle=f"oneopen{suffix}",
            requested_handle=f"newclub{suffix}",
            reason="Switch to the new organization account.",
            status="awaiting_connect",
        )
    )
    await db_session.flush()
    return org, user


def _open_ticket(org: Organization, user: User, status: str, requested: str) -> OrgIgChangeRequest:
    return OrgIgChangeRequest(
        id=uuid.uuid4(),
        org_id=org.id,
        user_id=user.id,
        kind="account_switch",
        current_handle="oneopen",
        requested_handle=requested,
        reason="A second open ticket for the same organization.",
        status=status,
    )


@pytest.mark.asyncio
async def test_org_ig_change_requests_one_open_ticket_per_org(
    db_session: AsyncSession,
) -> None:
    """At most one ``awaiting_connect`` ticket per org.

    The original partial unique index only covered ``status = 'pending'``.
    Because an approved switch now waits on ``awaiting_connect`` while the user
    stays ``active``, that predicate left the second open state unguarded:
    approving one switch freed the ``pending`` slot. This is the DB invariant
    behind the code guard in ``approve_request``.
    """

    org, user = await _org_with_open_ticket(db_session, "a")
    db_session.add(_open_ticket(org, user, "awaiting_connect", "stackedclub"))
    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.asyncio
async def test_org_ig_change_requests_pending_blocked_by_open_reconnect(
    db_session: AsyncSession,
) -> None:
    """An open reconnect also blocks a new ``pending`` ticket for the org."""

    org, user = await _org_with_open_ticket(db_session, "b")
    db_session.add(_open_ticket(org, user, "pending", "secondclub"))
    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.asyncio
async def test_org_ig_change_requests_decided_tickets_coexist(
    db_session: AsyncSession,
) -> None:
    """Decided tickets are outside the partial index and may repeat."""

    org, user = await _org_with_open_ticket(db_session, "c")
    db_session.add(_open_ticket(org, user, "denied", "deniedclub"))
    db_session.add(_open_ticket(org, user, "approved", "approvedclub"))
    await db_session.flush()


@pytest.mark.asyncio
async def test_users_unique_edu_email_allows_multiple_nulls(
    db_session: AsyncSession,
) -> None:
    """``edu_email`` is unique when present but NULL repeats freely.

    Brand and admin rows have no ``.edu`` email, and PostgreSQL's default
    NULL handling in unique indexes allows multiple NULL values — verify
    both behaviours in one test so a future "set NULLs distinct" change
    fails loudly.
    """

    db_session.add_all(
        [
            User(
                portal_role=PortalRole.BRAND.value,
                status=OrgUserStatus.ACTIVE.value,
                edu_email=None,
            ),
            User(
                portal_role=PortalRole.BRAND.value,
                status=OrgUserStatus.ACTIVE.value,
                edu_email=None,
            ),
            User(
                portal_role=PortalRole.ORG.value,
                status=OrgUserStatus.ACTIVE.value,
                instagram_user_id="ig_edu_a",
                edu_email="dup@uni.edu",
            ),
        ]
    )
    await db_session.flush()

    db_session.add(
        User(
            portal_role=PortalRole.ORG.value,
            status=OrgUserStatus.ACTIVE.value,
            instagram_user_id="ig_edu_b",
            edu_email="dup@uni.edu",
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.asyncio
async def test_social_posts_unique_per_org_platform_external_id(
    db_session: AsyncSession,
) -> None:
    """Repeated ``/me/media`` syncs must not create duplicate rows for one org."""

    org, _, _, _, _ = await _seed_org_brand_drop_post(db_session, "postuniq")

    db_session.add(
        SocialPost(
            org_id=org.id,
            platform=Platform.INSTAGRAM.value,
            external_id="ig_dup_external",
            url="https://instagram.com/p/dup1",
            caption="x",
            media_type=SocialMediaType.IMAGE.value,
            media_product_type=SocialMediaProductType.FEED.value,
            posted_at=utcnow(),
        )
    )
    await db_session.flush()

    db_session.add(
        SocialPost(
            org_id=org.id,
            platform=Platform.INSTAGRAM.value,
            external_id="ig_dup_external",  # same (org, platform, external_id)
            url="https://instagram.com/p/dup2",
            caption="x",
            media_type=SocialMediaType.IMAGE.value,
            media_product_type=SocialMediaProductType.FEED.value,
            posted_at=utcnow(),
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.asyncio
async def test_social_posts_same_external_id_allowed_across_orgs(
    db_session: AsyncSession,
) -> None:
    """Two orgs may store the same platform media id on their own rows."""

    org_a, _, _, _, _ = await _seed_org_brand_drop_post(db_session, "posta")
    org_b, _, _, _, _ = await _seed_org_brand_drop_post(db_session, "postb")

    db_session.add(
        SocialPost(
            org_id=org_a.id,
            platform=Platform.INSTAGRAM.value,
            external_id="ig_shared_external",
            url="https://instagram.com/p/a",
            caption="a",
            media_type=SocialMediaType.IMAGE.value,
            media_product_type=SocialMediaProductType.FEED.value,
            posted_at=utcnow(),
        )
    )
    db_session.add(
        SocialPost(
            org_id=org_b.id,
            platform=Platform.INSTAGRAM.value,
            external_id="ig_shared_external",
            url="https://instagram.com/p/b",
            caption="b",
            media_type=SocialMediaType.IMAGE.value,
            media_product_type=SocialMediaProductType.FEED.value,
            posted_at=utcnow(),
        )
    )
    await db_session.flush()  # no IntegrityError


@pytest.mark.asyncio
async def test_pg_enum_rejects_invalid_value(db_session: AsyncSession) -> None:
    """PG ENUM types reject any value outside their declared members.

    Inserting via raw SQL (bypassing the SQLAlchemy enum coercion) proves
    the rejection happens at the database layer — not just in Python. The
    error surfaces as ``DBAPIError`` rather than ``IntegrityError`` because
    asyncpg classifies invalid enum input as ``InvalidTextRepresentation``.
    """

    bogus_id = uuid.uuid4()
    with pytest.raises(DBAPIError):
        await db_session.execute(
            text(
                "INSERT INTO users (id, portal_role, status) "
                "VALUES (:id, 'not_a_real_role', 'active')"
            ),
            {"id": bogus_id},
        )
        await db_session.flush()


@pytest.mark.asyncio
async def test_drop_capacity_check_rejects_zero(db_session: AsyncSession) -> None:
    _, brand, drop, _, _ = await _seed_org_brand_drop_post(db_session, "ckcap")
    with pytest.raises(IntegrityError):
        await db_session.execute(
            text("UPDATE drops SET capacity_total = 0 WHERE id = :id"),
            {"id": drop.id},
        )
        await db_session.flush()


@pytest.mark.asyncio
async def test_drop_units_check_rejects_zero(db_session: AsyncSession) -> None:
    _, brand, drop, _, _ = await _seed_org_brand_drop_post(db_session, "ckunits")
    with pytest.raises(IntegrityError):
        await db_session.execute(
            text("UPDATE drops SET total_product_units = 0 WHERE id = :id"),
            {"id": drop.id},
        )
        await db_session.flush()


@pytest.mark.asyncio
async def test_drop_window_check_rejects_inverted(db_session: AsyncSession) -> None:
    _, brand, drop, _, _ = await _seed_org_brand_drop_post(db_session, "ckwin")
    with pytest.raises(IntegrityError):
        await db_session.execute(
            text(
                "UPDATE drops SET apply_open_at = apply_close_at + interval '1 day' "
                "WHERE id = :id"
            ),
            {"id": drop.id},
        )
        await db_session.flush()


@pytest.mark.asyncio
async def test_allocated_units_check_rejects_negative(db_session: AsyncSession) -> None:
    _org, _brand, _drop, _post, app = await _seed_org_brand_drop_post(db_session, "ckalloc")
    with pytest.raises(IntegrityError):
        await db_session.execute(
            text("UPDATE drop_applications SET allocated_units = -1 WHERE id = :id"),
            {"id": app.id},
        )
        await db_session.flush()


@pytest.mark.asyncio
async def test_org_tiktok_one_row_per_org(db_session: AsyncSession) -> None:
    org, *_ = await _seed_org_brand_drop_post(db_session, "tt1")
    now = utcnow()
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="open_a",
            access_token=encrypt_token("tok"),
            access_token_expires_at=now,
        )
    )
    await db_session.flush()
    db_session.add(
        OrgTiktokConnection(
            org_id=org.id,
            open_id="open_b",
            access_token=encrypt_token("tok2"),
            access_token_expires_at=now,
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.asyncio
async def test_org_tiktok_open_id_unique(db_session: AsyncSession) -> None:
    org_a, *_ = await _seed_org_brand_drop_post(db_session, "tt2")
    org_b, *_ = await _seed_org_brand_drop_post(db_session, "tt3")
    now = utcnow()
    db_session.add(
        OrgTiktokConnection(
            org_id=org_a.id,
            open_id="shared_open",
            access_token=encrypt_token("tok"),
            access_token_expires_at=now,
        )
    )
    await db_session.flush()
    db_session.add(
        OrgTiktokConnection(
            org_id=org_b.id,
            open_id="shared_open",
            access_token=encrypt_token("tok2"),
            access_token_expires_at=now,
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.flush()
