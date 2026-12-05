"""Route dependencies for feature-flagged endpoints.

The frontend hides a feature when its flag is off, but hiding UI is never the
gate: a stale bundle, a cached config response, or a hand-crafted request can
still reach the route. Every flagged route depends on this so the server is the
authority on whether the feature exists right now.
"""

from __future__ import annotations

from collections.abc import Callable, Coroutine
from typing import Any

from fastapi import Depends

from app import errors
from app.exceptions import BuzzAPIException
from app.flags import Flag, is_enabled


def require_flag(flag: Flag) -> Callable[[], Coroutine[Any, Any, None]]:
    """Build a dependency that 404s when ``flag`` is off for this environment.

    404 rather than 403: with the flag off the feature is not published yet, so
    "this does not exist" is the truthful answer and it leaks nothing about what
    is coming. Callers see the same shape they would for any unknown route.
    """

    async def _dependency() -> None:
        if not is_enabled(flag):
            raise BuzzAPIException(
                errors.NOT_FOUND,
                "This feature is not available.",
                status_code=404,
            )

    return _dependency


# TikTok identity: connect, callback, disconnect and refresh all gate on it.
require_tiktok_identity = Depends(require_flag(Flag.TIKTOK_IDENTITY))
