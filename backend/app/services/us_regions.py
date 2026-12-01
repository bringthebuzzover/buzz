"""US BEA region grouping for brand-reachable campuses.

A brand's participants are organizations, and an organization's only reliable
geography is its ship-to state (``shipping_state``, required at apply; ``state``
is the older campus field, kept as a fallback for legacy rows). The eight BEA
regions are the grouping the Pulse Black dashboard mockup ranks against, and
they are coarse enough to aggregate a handful of campuses without exposing any
individual organization.
"""

from __future__ import annotations

# The eight BEA regions, in the order they read on the dashboard.
BEA_REGIONS: tuple[str, ...] = (
    "New England",
    "Mid East",
    "Great Lakes",
    "Plains",
    "Southeast",
    "Southwest",
    "Rocky Mountains",
    "Far West",
)

_STATES_BY_REGION: dict[str, tuple[str, ...]] = {
    "New England": ("CT", "ME", "MA", "NH", "RI", "VT"),
    "Mid East": ("DE", "DC", "MD", "NJ", "NY", "PA"),
    "Great Lakes": ("IL", "IN", "MI", "OH", "WI"),
    "Plains": ("IA", "KS", "MN", "MO", "NE", "ND", "SD"),
    "Southeast": ("AL", "AR", "FL", "GA", "KY", "LA", "MS", "NC", "SC", "TN", "VA", "WV"),
    "Southwest": ("AZ", "NM", "OK", "TX"),
    "Rocky Mountains": ("CO", "ID", "MT", "UT", "WY"),
    "Far West": ("AK", "CA", "HI", "NV", "OR", "WA"),
}

STATE_TO_REGION: dict[str, str] = {
    state: region for region, states in _STATES_BY_REGION.items() for state in states
}


def region_for_state(state: str | None) -> str | None:
    """Map a US state code to its BEA region, or ``None`` when unknown.

    Erasure nulls an org's state and the apply form has not always collected one,
    so ``None`` is a normal answer and callers bucket it separately rather than
    dropping the row. Codes are normalised (trim + upper) because older rows
    stored free text.
    """

    if not state:
        return None
    return STATE_TO_REGION.get(state.strip().upper())
