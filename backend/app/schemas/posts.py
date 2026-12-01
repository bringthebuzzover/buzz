"""Pydantic models for the posts/links/suggestions surface (architecture §7.4).

Posts are returned with the insight columns **flattened** (matching the DB / IG
insights), not nested under a ``metrics`` object like the frontend ``SocialPost``
type — the Stage 6 adapter reconciles that (plan review S8). camelCase + epoch-ms
via ``schemas.common``.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BeforeValidator, Field, field_serializer

from app.schemas.common import CamelModel, to_epoch_ms
from app.services.insight_units import clamp_reels_skip_rate

# Graph percentage in [0, 100]. Shared by org posts and brand drop posts
# (admin View as uses those responses) so every reader sees one unit.
ReelsSkipRate = Annotated[
    float | None,
    BeforeValidator(clamp_reels_skip_rate),
    Field(
        description=(
            "Instagram reels skip rate as a percentage in [0, 100]. "
            "62.8 means 62.8% of initial views skipped in the first 3 seconds. "
            "Not a 0–1 ratio."
        ),
    ),
]


class PostResponse(CamelModel):
    """One of the caller org's social posts (architecture §7.4.2).

    ``linked_application_id`` / ``linked_drop_id`` are the one-post-one-campaign
    indicator: non-null when the post is already attributed to a campaign (the
    frontend disables the checkbox / shows "Linked to another campaign").
    """

    id: uuid.UUID
    org_id: uuid.UUID
    platform: str
    external_id: str
    url: str
    media_url: str | None
    thumbnail_url: str | None
    caption: str
    media_type: str
    media_product_type: str
    posted_at: datetime
    likes: int
    comments: int
    reach: int | None
    views: int | None
    saved: int | None
    shares: int | None
    reposts: int | None
    total_interactions: int | None
    profile_visits: int | None
    profile_activity: int | None
    follows: int | None
    ig_reels_avg_watch_time: int | None
    ig_reels_video_view_total_time: int | None
    reels_skip_rate: ReelsSkipRate
    metrics_updated_at: datetime | None
    created_at: datetime
    linked_application_id: uuid.UUID | None = None
    linked_drop_id: uuid.UUID | None = None
    # True when the post came from an account the org no longer has linked, so
    # its counts are final and will not refresh. Display-only.
    metrics_stale: bool = False

    @field_serializer("posted_at", "metrics_updated_at", "created_at")
    def _epoch(self, value: datetime | None) -> int | None:
        return to_epoch_ms(value)


class CampaignAggregateResponse(CamelModel):
    """Per-campaign rollup (ports ``computeCampaignAggregate``, architecture §7.3).

    ``engagement = likes + comments``; ``estimated_reach`` sums Instagram insights
    ``reach`` across the linked posts (posts without insights count 0).
    """

    post_count: int
    likes: int
    comments: int
    engagement: int
    estimated_reach: int


class SuggestionResponse(CamelModel):
    """A pending auto-link suggestion joined with its post (architecture §7.4.1)."""

    post_id: uuid.UUID
    url: str
    thumbnail_url: str | None
    caption: str
    posted_at: datetime
    likes: int
    comments: int
    platform: str
    match_reason: str
    match_evidence: str
    metrics_stale: bool = False

    @field_serializer("posted_at")
    def _epoch(self, value: datetime) -> int | None:
        return to_epoch_ms(value)


class LinkPostRequest(CamelModel):
    """Body for ``POST|DELETE /api/campaigns/{id}/link-post``."""

    post_id: uuid.UUID
