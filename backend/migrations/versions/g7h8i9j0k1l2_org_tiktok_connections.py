"""org_tiktok_connections — optional org TikTok OAuth profile link.

Revision ID: g7h8i9j0k1l2
Revises: b61e3a7c24d0
Create Date: 2026-11-30 17:30:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "g7h8i9j0k1l2"
down_revision: Union[str, Sequence[str], None] = "b61e3a7c24d0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "organizations",
        sa.Column("tiktok_oauth_pending_digest", sa.String(length=64), nullable=True),
    )
    op.create_table(
        "org_tiktok_connections",
        sa.Column("org_id", sa.Uuid(), nullable=False),
        sa.Column("open_id", sa.String(length=255), nullable=False),
        sa.Column("provider_username", sa.String(length=255), nullable=True),
        sa.Column("granted_scopes", sa.Text(), nullable=True),
        sa.Column("access_token", sa.Text(), nullable=False),
        sa.Column("refresh_token", sa.Text(), nullable=True),
        sa.Column("access_token_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("refresh_token_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "reconnect_required",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["org_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("org_id"),
        sa.UniqueConstraint("open_id", name="uq_org_tiktok_connections_open_id"),
    )


def downgrade() -> None:
    op.drop_table("org_tiktok_connections")
    op.drop_column("organizations", "tiktok_oauth_pending_digest")
