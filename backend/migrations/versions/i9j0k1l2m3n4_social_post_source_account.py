"""social_posts.source_account — which connected account produced a post.

Null means the account is unknown. Existing rows stay null: the org's current
Instagram id does not prove which account produced a historical post, and the
UI treats null as not comparable rather than stale.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "i9j0k1l2m3n4"
down_revision: Union[str, Sequence[str], None] = "h8i9j0k1l2m3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "social_posts",
        sa.Column("source_account", sa.String(length=255), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("social_posts", "source_account")
