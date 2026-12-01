"""Background-job runner (buzz-ops engineering/architecture.md §10 / §1.3).

A scheduler (Railway Cron) invokes one job per command, e.g.::

    poetry run python scripts/run_job.py token_cleanup
    poetry run python scripts/run_job.py autolink_scan
    poetry run python scripts/run_job.py token_refresh
    poetry run python scripts/run_job.py metric_sync
    poetry run python scripts/run_job.py notify_reminders

Each job opens its own session, runs, commits, and prints a JSON summary. The
IG-backed jobs use the real ``get_instagram_client``. Exit code is non-zero on
failure so the scheduler can alert. Every invocation also writes a ``job_runs``
row for thin observability.
"""

from __future__ import annotations

import asyncio
import json
import logging
import sys
from collections.abc import Awaitable, Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from sqlalchemy.ext.asyncio import AsyncSession  # noqa: E402

from app.deps.db import async_session_factory  # noqa: E402
from app.jobs.autolink_scan import scan_autolink  # noqa: E402
from app.jobs.metric_sync import sync_metrics  # noqa: E402
from app.jobs.names import (  # noqa: E402
    JOB_AUTOLINK_SCAN,
    JOB_METRIC_SYNC,
    JOB_NOTIFY_REMINDERS,
    JOB_TOKEN_CLEANUP,
    JOB_TOKEN_REFRESH,
)
from app.jobs.notify_reminders import send_due_reminders  # noqa: E402
from app.jobs.tiktok_metric_sync import sync_tiktok_metrics  # noqa: E402
from app.jobs.token_cleanup import cleanup_tokens  # noqa: E402
from app.jobs.token_refresh import refresh_due_tokens  # noqa: E402
from app.models.job_run import JobRun  # noqa: E402
from app.services.instagram import (  # noqa: E402
    InstagramClient,
    close_instagram_client,
    get_instagram_client,
)
from app.services.tiktok import (  # noqa: E402
    TikTokClient,
    close_tiktok_client,
    get_tiktok_client,
)

# job name -> (callable, needs_instagram_client). Kept a 2-tuple: existing tests
# replace entries with their own (callable, bool) pairs.
_JOBS: dict[str, tuple[Callable[..., Awaitable[dict[str, Any]]], bool]] = {
    JOB_NOTIFY_REMINDERS: (send_due_reminders, False),
    JOB_TOKEN_CLEANUP: (cleanup_tokens, False),
    JOB_AUTOLINK_SCAN: (scan_autolink, False),
    JOB_TOKEN_REFRESH: (refresh_due_tokens, True),
    JOB_METRIC_SYNC: (sync_metrics, True),
}

# Jobs that also need a TikTok client. Kept separate so _JOBS stays a 2-tuple.
_NEEDS_TIKTOK = frozenset({JOB_METRIC_SYNC})


async def _run_metric_sync(
    db: AsyncSession, ig: InstagramClient, tt: TikTokClient
) -> dict[str, Any]:
    """Instagram pass, then the TikTok pass.

    Each pass isolates its own per-org failures, so one platform being down
    still refreshes the other. The TikTok summary is merged into the same
    ``job_runs`` row.
    """

    summary = await sync_metrics(db, ig)
    summary.update(await sync_tiktok_metrics(db, tt))
    return summary


async def _persist_failure_run(name: str, started: datetime) -> None:
    """Write JobRun(ok=False) in a fresh session after the job session rolled back."""
    async with async_session_factory() as db:
        db.add(
            JobRun(
                job=name,
                started_at=started,
                finished_at=datetime.now(timezone.utc),
                ok=False,
                summary={"error": "job failed"},
            )
        )
        await db.commit()


async def _run(name: str) -> dict[str, Any]:
    fn, needs_ig = _JOBS[name]
    needs_tt = name in _NEEDS_TIKTOK
    started = datetime.now(timezone.utc)
    async with async_session_factory() as db:
        run = JobRun(job=name, started_at=started, ok=False)
        db.add(run)
        await db.flush()
        try:
            if name == JOB_METRIC_SYNC and needs_ig:
                result = await _run_metric_sync(db, get_instagram_client(), get_tiktok_client())
            elif needs_ig:
                result = await fn(db, get_instagram_client())
            else:
                result = await fn(db)
            run.ok = True
            run.summary = result
            run.finished_at = datetime.now(timezone.utc)
            await db.commit()
            return result
        except Exception:
            await db.rollback()
            try:
                await _persist_failure_run(name, started)
            except Exception:  # noqa: BLE001 — best-effort persist of failure row
                pass
            raise
        finally:
            if needs_ig:
                await close_instagram_client()
            if needs_tt:
                await close_tiktok_client()


def main() -> None:
    if len(sys.argv) != 2 or sys.argv[1] not in _JOBS:
        sys.stderr.write(f"usage: run_job.py <{' | '.join(_JOBS)}>\n")
        raise SystemExit(2)

    # Cron entrypoint only — keep stdout JSON clean; do not configure at import.
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        stream=sys.stderr,
    )
    for _noisy in ("httpx", "httpcore", "sqlalchemy.engine", "asyncpg", "asyncio"):
        logging.getLogger(_noisy).setLevel(logging.WARNING)

    name = sys.argv[1]
    result = asyncio.run(_run(name))
    print(json.dumps({"job": name, **result}))


if __name__ == "__main__":
    main()
