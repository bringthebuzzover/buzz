"""Org profile routes — ``/api/orgs`` (buzz-ops engineering/architecture.md §5.1).

``POST /api/orgs/onboarding`` (Stage 7) creates the org profile and advances the
account to email verification; the rest is the active-org profile read/update +
posts surface.
"""

from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app import errors
from app.deps.auth import CurrentOrg, get_current_user
from app.deps.db import get_db
from app.exceptions import BuzzAPIException
from app.flags import Flag, is_enabled
from app.models.organization import Organization
from app.models.user import User
from app.response import APIResponse, DataResponse, api_response
from app.schemas.acks import OrgOnboardingResponse, TiktokDisconnectResponse
from app.schemas.address import (
    AddressPreviewResponse,
    AddressSuggestionItem,
    AddressSuggestResponse,
)
from app.schemas.onboarding import (
    OrgApplyPrefillResponse,
    OrgApplyRequest,
    OrgOnboardingRequest,
)
from app.schemas.orgs import (
    OrgIgChangeRequestCreate,
    OrgIgChangeRequestResponse,
    OrgIgChangeRequestState,
    OrgProfileResponse,
    OrgProfileUpdate,
    OrgShippingChangeRequestCreate,
    OrgShippingChangeRequestResponse,
    OrgShippingChangeRequestState,
    OrgTiktokProfileResponse,
    TiktokDiscardRequest,
)
from app.schemas.posts import PostResponse
from app.security.rate_limit import rate_limited
from app.services.address import AddressClient, get_address_client
from app.services.ig_change_requests import get_request_state, submit_request
from app.services.instagram import InstagramClient, get_instagram_client
from app.services.onboarding import submit_org_onboarding
from app.services.org_apply_prefill import get_live_prefill, prefill_to_public
from app.services.orgs import (
    build_org_profile,
    enrich_org_profile,
    get_org_for_user,
    update_org_profile,
)
from app.services.posts import list_org_posts
from app.services.shipping_change_requests import get_my_state as get_shipping_request_state
from app.services.shipping_change_requests import submit_request as submit_shipping_request
from app.services.tiktok import TikTokClient, get_tiktok_client
from app.services.tiktok_connection import (
    tiktok_discard_unconfirmed,
    tiktok_disconnect,
    tiktok_refresh_profile,
)
from app.services.tiktok_link import get_connection_for_org

router = APIRouter(prefix="/orgs", tags=["orgs"])


@router.post(
    "/apply",
    response_model=DataResponse[OrgOnboardingResponse],
    dependencies=[Depends(rate_limited("org_apply", limit=5, window=60))],
)
async def org_apply(
    payload: OrgApplyRequest,
) -> APIResponse:
    """Retired anonymous signup; organization identity requires Instagram OAuth."""
    raise BuzzAPIException(
        errors.INVALID_ONBOARDING_STATE,
        "Continue with Instagram before completing your organization profile.",
        status_code=410,
    )


@router.get(
    "/apply/prefill",
    response_model=DataResponse[OrgApplyPrefillResponse],
    dependencies=[Depends(rate_limited("org_apply_prefill", limit=10, window=60))],
)
async def org_apply_prefill(
    token: str = Query(min_length=1, max_length=128),
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Public hashed apply draft. Does not consume the token."""
    row = await get_live_prefill(db, token)
    return api_response(data=OrgApplyPrefillResponse.model_validate(prefill_to_public(row)))


@router.get(
    "/address-suggest",
    response_model=DataResponse[AddressSuggestResponse],
    dependencies=[
        # Per-keystroke Places autocomplete (750ms debounce), not click-to-search.
        Depends(rate_limited("addr_suggest_burst", limit=60, window=60)),
        Depends(rate_limited("addr_suggest_hour", limit=300, window=3600)),
    ],
)
async def org_address_suggest(
    q: str = Query(min_length=1, max_length=200),
    addresses: AddressClient = Depends(get_address_client),
) -> APIResponse:
    """US address autocomplete (server-side Google Places; empty in development)."""
    items = await addresses.suggest(q)
    return api_response(
        data=AddressSuggestResponse(
            suggestions=[AddressSuggestionItem(place_id=s.place_id, text=s.text) for s in items]
        )
    )


@router.get(
    "/address-preview",
    response_model=DataResponse[AddressPreviewResponse],
    dependencies=[
        Depends(rate_limited("addr_preview_burst", limit=20, window=60)),
        Depends(rate_limited("addr_preview_hour", limit=60, window=3600)),
    ],
)
async def org_address_preview(
    place_id: str = Query(alias="placeId", min_length=1, max_length=256),
    addresses: AddressClient = Depends(get_address_client),
) -> APIResponse:
    """Fill structured fields from a Places suggestion (re-validated on submit)."""
    addr = await addresses.preview(place_id)
    return api_response(
        data=AddressPreviewResponse(
            shipping_line1=addr.line1,
            shipping_line2=addr.line2,
            shipping_city=addr.city,
            shipping_state=addr.state,
            shipping_postal_code=addr.postal_code,
            delivery_address=addr.formatted,
        )
    )


@router.post("/onboarding", response_model=DataResponse[OrgOnboardingResponse])
async def org_onboarding(
    payload: OrgOnboardingRequest,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    ig: InstagramClient = Depends(get_instagram_client),
    addresses: AddressClient = Depends(get_address_client),
) -> APIResponse:
    """Phase 2: submit org profile, advance to email verification (Stage 7).

    Uses the bare authenticated user (not ``CurrentOrg``) because the caller is
    ``pending_org_profile``, not yet active — the active-status gate would 403.
    """
    result = await submit_org_onboarding(
        db, user, payload, ig=ig, addresses=addresses, background_tasks=background_tasks
    )
    return api_response(data=OrgOnboardingResponse.model_validate(result))


async def _require_org_profile(db: AsyncSession, user: User) -> Organization:
    org = await get_org_for_user(db, user)
    if org is None:
        raise BuzzAPIException(errors.NOT_FOUND, "Organization profile not found.", status_code=404)
    return org


@router.get("/me", response_model=DataResponse[OrgProfileResponse])
async def get_my_org(
    user: CurrentOrg,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Return the caller org's profile (JWT + ``org`` role + ``active``)."""

    org = await _require_org_profile(db, user)
    connection = await get_connection_for_org(db, org.id)
    profile = build_org_profile(org, user, connection=connection)
    return api_response(data=await enrich_org_profile(db, org, profile))


@router.patch("/me", response_model=DataResponse[OrgProfileResponse])
async def update_my_org(
    payload: OrgProfileUpdate,
    user: CurrentOrg,
    db: AsyncSession = Depends(get_db),
    addresses: AddressClient = Depends(get_address_client),
) -> APIResponse:
    """Patch the editable subset of the caller org's profile."""

    org = await _require_org_profile(db, user)
    org = await update_org_profile(db, org, payload, addresses)
    connection = await get_connection_for_org(db, org.id)
    profile = build_org_profile(org, user, connection=connection)
    return api_response(data=await enrich_org_profile(db, org, profile))


@router.post(
    "/me/tiktok/disconnect",
    response_model=DataResponse[TiktokDisconnectResponse],
)
async def disconnect_my_tiktok(
    user: CurrentOrg,
    db: AsyncSession = Depends(get_db),
    tt: TikTokClient = Depends(get_tiktok_client),
) -> APIResponse:
    """Revoke TikTok when possible; always clear the local connection row."""

    revoked = await tiktok_disconnect(db, user, tt)
    return api_response(data=TiktokDisconnectResponse(revoked=revoked))


@router.post(
    "/me/tiktok/discard-unconfirmed",
    response_model=DataResponse[TiktokDisconnectResponse],
)
async def discard_unconfirmed_tiktok(
    payload: TiktokDiscardRequest,
    user: CurrentOrg,
    db: AsyncSession = Depends(get_db),
    tt: TikTokClient = Depends(get_tiktok_client),
) -> APIResponse:
    """Undo a link the org just declined to confirm.

    Bound to the ``open_id`` the callback stored, so a stale tab or a retried
    request cannot remove a different account.
    """

    if not is_enabled(Flag.TIKTOK_IDENTITY):
        raise HTTPException(status_code=404, detail="Not found.")
    revoked = await tiktok_discard_unconfirmed(db, user, tt, open_id=payload.open_id)
    return api_response(data=TiktokDisconnectResponse(revoked=revoked))


@router.post(
    "/me/tiktok/refresh-profile",
    response_model=DataResponse[OrgTiktokProfileResponse],
)
async def refresh_my_tiktok_profile(
    user: CurrentOrg,
    db: AsyncSession = Depends(get_db),
    tt: TikTokClient = Depends(get_tiktok_client),
) -> APIResponse:
    """Fetch the latest TikTok profile snapshot for the linked account."""

    if not is_enabled(Flag.TIKTOK_IDENTITY):
        raise HTTPException(status_code=404, detail="Not found.")
    profile = await tiktok_refresh_profile(db, user, tt)
    return api_response(data=profile)


@router.get(
    "/me/shipping-change-request",
    response_model=DataResponse[OrgShippingChangeRequestState],
)
async def get_my_shipping_change_request(
    user: CurrentOrg,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    return api_response(
        data=OrgShippingChangeRequestState.model_validate(
            await get_shipping_request_state(db, user)
        )
    )


@router.post(
    "/me/shipping-change-requests",
    status_code=201,
    response_model=DataResponse[OrgShippingChangeRequestResponse],
    dependencies=[Depends(rate_limited("org_shipping_change", limit=5, window=60))],
)
async def create_my_shipping_change_request(
    payload: OrgShippingChangeRequestCreate,
    user: CurrentOrg,
    db: AsyncSession = Depends(get_db),
    addresses: AddressClient = Depends(get_address_client),
) -> APIResponse:
    result = await submit_shipping_request(
        db,
        user,
        shipping_line1=payload.shipping_line1,
        shipping_line2=payload.shipping_line2,
        shipping_city=payload.shipping_city,
        shipping_state=payload.shipping_state,
        shipping_postal_code=payload.shipping_postal_code,
        shipping_place_id=payload.shipping_place_id,
        reason=payload.reason,
        addresses=addresses,
    )
    return api_response(data=OrgShippingChangeRequestResponse.model_validate(result))


@router.get("/me/ig-change-request", response_model=DataResponse[OrgIgChangeRequestState])
async def get_my_ig_change_request(
    user: CurrentOrg,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Latest / pending Instagram identity change ticket for the caller."""
    return api_response(
        data=OrgIgChangeRequestState.model_validate(await get_request_state(db, user))
    )


@router.post(
    "/me/ig-change-requests",
    response_model=DataResponse[OrgIgChangeRequestResponse],
    dependencies=[Depends(rate_limited("org_ig_change", limit=10, window=60))],
)
async def create_my_ig_change_request(
    payload: OrgIgChangeRequestCreate,
    user: CurrentOrg,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Request an Instagram rename or account switch (admin review)."""
    result = await submit_request(
        db,
        user,
        requested_handle=payload.requested_handle,
        reason=payload.reason,
        kind=payload.kind,
    )
    return api_response(data=OrgIgChangeRequestResponse.model_validate(result))


@router.get("/me/posts", response_model=DataResponse[list[PostResponse]])
async def list_my_posts(
    user: CurrentOrg,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """The caller org's social posts + their campaign-link indicator (§7.4.2)."""

    return api_response(data=await list_org_posts(db, user))


@router.post("/me/posts/refresh", response_model=DataResponse[list[PostResponse]])
async def refresh_my_posts(
    user: CurrentOrg,
    db: AsyncSession = Depends(get_db),
) -> APIResponse:
    """Return the caller org's currently-stored posts.

    The canonical Instagram sync is the Stage 8 batch job (every 8h)
    (``app.jobs.metric_sync``, §10.1). This endpoint intentionally does NOT call
    Instagram on demand (it would burn rate-limit per click and add latency);
    it just returns the stored posts so the SPA's "Refresh" affordance reflects
    the latest synced metrics. A future single-org on-demand sync could hang
    here if needed.
    """

    return api_response(data=await list_org_posts(db, user))
