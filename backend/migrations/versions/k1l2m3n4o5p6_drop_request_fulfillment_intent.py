"""drop_requests.fulfillment_intent

Revision ID: k1l2m3n4o5p6
Revises: j0k1l2m3n4o5
Create Date: 2026-12-08 00:00:00.000000

Brands say how a requested campaign will reach orgs. The column is nullable
so tickets filed before this question stay valid. ``unsure`` is a stored
answer; it is not a drop fulfillment mode.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "k1l2m3n4o5p6"
down_revision: Union[str, Sequence[str], None] = "j0k1l2m3n4o5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# ``create_type=False`` so the column DDL doesn't try to manage the type — we
# CREATE/DROP it explicitly below (mirrors ``fulfillment_mode`` in j0k1l2m3n4o5).
fulfillment_intent = sa.Enum(
    "physical",
    "code",
    "link",
    "instructions",
    "unsure",
    name="fulfillment_intent",
    create_type=False,
)


def upgrade() -> None:
    """Upgrade schema."""
    fulfillment_intent.create(op.get_bind(), checkfirst=True)
    op.add_column(
        "drop_requests",
        sa.Column("fulfillment_intent", fulfillment_intent, nullable=True),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("drop_requests", "fulfillment_intent")
    # Alembic does not drop the PG enum type on column drop — do it explicitly so
    # a re-`upgrade head` doesn't fail with "type fulfillment_intent already exists".
    fulfillment_intent.drop(op.get_bind(), checkfirst=True)
