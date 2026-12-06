"""Capped normal-org sessions for the single synthetic test-account fixture."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app import errors
from app.constants import TEST_ORG_ID, TEST_ORG_USER_ID
from app.exceptions import BuzzAPIException
from app.flags import Flag, is_enabled
from app.models.enums import OrgUserStatus, PortalRole
from app.models.organization import Organization
from app.models.user import User
from app.security.jwt import TestOrgSession
from app.timeutils import utcnow

TEST_ORG_SESSION_SECONDS = 15 * 60
_SESSION_ATTR = "_buzz_test_org_session"


def get_test_org_session(user: User) -> TestOrgSession | None:
    return getattr(user, _SESSION_ATTR, None)


def set_test_org_session(user: User, scope: TestOrgSession | None) -> None:
    object.__setattr__(user, _SESSION_ATTR, scope)


async def require_test_org_fixture(
    db: AsyncSession, user: User, *, for_login: bool = False
) -> Organization:
    org = await db.get(Organization, TEST_ORG_ID, populate_existing=True)
    if not is_enabled(Flag.STAGING_TEST_ORG_LOGIN):
        failure = (errors.NOT_FOUND, "Not found.", 404)
    elif user.id != TEST_ORG_USER_ID or org is None or org.user_id != user.id:
        failure = (errors.NOT_FOUND, "Test organization is unavailable.", 404)
    elif user.portal_role != PortalRole.ORG.value or user.status != OrgUserStatus.ACTIVE.value:
        failure = (
            errors.INVALID_ONBOARDING_STATE,
            "Test organization account is not active.",
            409,
        )
    else:
        assert org is not None
        return org

    if for_login:
        code, message, status_code = failure
        raise BuzzAPIException(code, message, status_code=status_code)
    raise BuzzAPIException(
        errors.UNAUTHORIZED, "Test organization session is unavailable.", status_code=401
    )


async def validate_test_org_session(db: AsyncSession, user: User, scope: TestOrgSession) -> None:
    await require_test_org_fixture(db, user)
    admin = await db.get(User, scope.admin_id, populate_existing=True)
    if (
        scope.expires_at <= int(utcnow().timestamp())
        or admin is None
        or admin.portal_role != PortalRole.ADMIN.value
        or admin.status != OrgUserStatus.ACTIVE.value
        or scope.admin_token_version != (admin.token_version or 0)
    ):
        raise BuzzAPIException(
            errors.UNAUTHORIZED, "Test organization session has ended.", status_code=401
        )
