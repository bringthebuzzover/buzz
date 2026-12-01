"""social_posts.source_account — which connected account produced a post.

Null means "recorded before this column existed"; the UI treats null as not
comparable rather than stale, so an upgrade never labels old posts as orphaned.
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
    # Backfill from what we can still prove: an Instagram post's Graph user id
    # lives on the owning user. TikTok history predating this column stays null,
    # which reads as "unknown", never as stale.
    op.execute(
        sa.text(
            "UPDATE social_posts AS p SET source_account = u.instagram_user_id "
            "FROM organizations o JOIN users u ON u.id = o.user_id "
            "WHERE p.org_id = o.id AND p.platform = 'instagram' "
            "AND u.instagram_user_id IS NOT NULL"
        )
    )


def downgrade() -> None:
    op.drop_column("social_posts", "source_account")
