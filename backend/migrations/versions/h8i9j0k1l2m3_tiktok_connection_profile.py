"""org_tiktok_connections — cached TikTok profile fields.

Revision ID: h8i9j0k1l2m3
Revises: g7h8i9j0k1l2
Create Date: 2026-11-30 19:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "h8i9j0k1l2m3"
down_revision: Union[str, Sequence[str], None] = "g7h8i9j0k1l2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "org_tiktok_connections",
        sa.Column("avatar_url", sa.String(length=2048), nullable=True),
    )
    op.add_column(
        "org_tiktok_connections",
        sa.Column("display_name", sa.String(length=255), nullable=True),
    )
    op.add_column(
        "org_tiktok_connections",
        sa.Column("bio_description", sa.Text(), nullable=True),
    )
    op.add_column(
        "org_tiktok_connections",
        sa.Column("profile_deep_link", sa.String(length=2048), nullable=True),
    )
    op.add_column(
        "org_tiktok_connections",
        sa.Column("is_verified", sa.Boolean(), nullable=True),
    )
    op.add_column(
        "org_tiktok_connections",
        sa.Column("follower_count", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "org_tiktok_connections",
        sa.Column("following_count", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "org_tiktok_connections",
        sa.Column("likes_count", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "org_tiktok_connections",
        sa.Column("video_count", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "org_tiktok_connections",
        sa.Column("profile_synced_at", sa.DateTime(timezone=True), nullable=True),
    )
    # Erased orgs keep their row; clear any connection left by an older pass.
    op.execute(
        sa.text(
            "DELETE FROM org_tiktok_connections WHERE org_id IN ("
            "SELECT o.id FROM organizations o JOIN users u ON u.id = o.user_id "
            "WHERE u.portal_role = 'org' AND u.status = 'erased')"
        )
    )


def downgrade() -> None:
    op.drop_column("org_tiktok_connections", "profile_synced_at")
    op.drop_column("org_tiktok_connections", "video_count")
    op.drop_column("org_tiktok_connections", "likes_count")
    op.drop_column("org_tiktok_connections", "following_count")
    op.drop_column("org_tiktok_connections", "follower_count")
    op.drop_column("org_tiktok_connections", "is_verified")
    op.drop_column("org_tiktok_connections", "profile_deep_link")
    op.drop_column("org_tiktok_connections", "bio_description")
    op.drop_column("org_tiktok_connections", "display_name")
    op.drop_column("org_tiktok_connections", "avatar_url")