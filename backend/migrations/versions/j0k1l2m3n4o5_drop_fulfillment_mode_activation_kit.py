"""drops.fulfillment_mode + drop_application_activation_kits

Revision ID: j0k1l2m3n4o5
Revises: i9j0k1l2m3n4
Create Date: 2026-12-07 00:00:00.000000

Activation-kit MVP: a drop can now be fulfilled via ``physical`` shipping
(unchanged default), or ``code``/``link``/``instructions`` with no shipment at
all. A ``drops.fulfillment_instructions`` column holds the drop-wide guidance;
non-physical accepted seats add a per-seat activation kit (code/url/
instructions) in the new table below.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "j0k1l2m3n4o5"
down_revision: Union[str, Sequence[str], None] = "i9j0k1l2m3n4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# ``create_type=False`` so the column DDL doesn't try to manage the type — we
# CREATE/DROP it explicitly below (mirrors ``org_category`` in f5058547fe53).
fulfillment_mode = sa.Enum(
    "physical",
    "code",
    "link",
    "instructions",
    name="fulfillment_mode",
    create_type=False,
)


def upgrade() -> None:
    """Upgrade schema."""
    fulfillment_mode.create(op.get_bind(), checkfirst=True)
    op.add_column(
        "drops",
        sa.Column(
            "fulfillment_mode",
            fulfillment_mode,
            nullable=False,
            server_default="physical",
        ),
    )
    # Drop-wide activation guidance; NULL until someone writes it.
    op.add_column("drops", sa.Column("fulfillment_instructions", sa.Text(), nullable=True))

    op.create_table(
        "drop_application_activation_kits",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("application_id", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(length=120), nullable=True),
        sa.Column("url", sa.String(length=1024), nullable=True),
        sa.Column("instructions", sa.String(length=2000), nullable=True),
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
        sa.ForeignKeyConstraint(
            ["application_id"], ["drop_applications.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "application_id", name="uq_drop_application_activation_kits_application_id"
        ),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table("drop_application_activation_kits")
    op.drop_column("drops", "fulfillment_instructions")
    op.drop_column("drops", "fulfillment_mode")
    # Alembic does not drop the PG enum type on column drop — do it explicitly so
    # a re-`upgrade head` doesn't fail with "type fulfillment_mode already exists"
    # (matches the org_category downgrade pattern in f5058547fe53).
    fulfillment_mode.drop(op.get_bind(), checkfirst=True)
