"""Shared business limits used by API schemas and services."""

from uuid import UUID

ADDRESS_CHANGE_REASON_MIN_LENGTH = 10
ADDRESS_CHANGE_REASON_MAX_LENGTH = 1000

# Synthetic identity shared with the test-account seeder; never configurable.
TEST_ORG_USER_ID = UUID(int=9004)
TEST_ORG_ID = UUID(int=9005)
