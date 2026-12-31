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
import uuid
from collections.abc import Awaitable, Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, NamedTuple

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


class _Job(NamedTuple):
    """One cron entry: the callable and which provider clients it receives.

    Client order, when needed, is Instagram then TikTok.
    """

    fn: Callable[..., Awaitable[dict[str, Any]]]
    needs_instagram: bool = False
    needs_tiktok: bool = False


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


_JOBS: dict[str, _Job] = {
    JOB_NOTIFY_REMINDERS: _Job(send_due_reminders),
    JOB_TOKEN_CLEANUP: _Job(cleanup_tokens),
    JOB_AUTOLINK_SCAN: _Job(scan_autolink),
    JOB_TOKEN_REFRESH: _Job(refresh_due_tokens, needs_instagram=True),
    JOB_METRIC_SYNC: _Job(_run_metric_sync, needs_instagram=True, needs_tiktok=True),
}


async def _persist_failure_run(name: str, started: datetime, run_id: uuid.UUID) -> None:
    """Update the crash-marker row, or insert it when the job session rolled it back.

    The ``ok=false`` row is created before the work starts. A mid-run commit
    can leave that row in place; a later failure updates it instead of
    inserting a second one.
    """

    finished = datetime.now(timezone.utc)
    summary = {"error": "job failed"}
    async with async_session_factory() as db:
        row = await db.get(JobRun, run_id)
        if row is None:
            db.add(
                JobRun(
                    id=run_id,
                    job=name,
                    started_at=started,
                    finished_at=finished,
                    ok=False,
                    summary=summary,
                )
            )
        else:
            row.finished_at = finished
            row.ok = False
            row.summary = summary
        await db.commit()


async def _run(name: str) -> dict[str, Any]:
    job = _JOBS[name]
    started = datetime.now(timezone.utc)
    async with async_session_factory() as db:
        run = JobRun(job=name, started_at=started, ok=False)
        db.add(run)
        await db.flush()
        run_id = run.id
        try:
            clients: list[Any] = []
            if job.needs_instagram:
                clients.append(get_instagram_client())
            if job.needs_tiktok:
                clients.append(get_tiktok_client())
            result = await job.fn(db, *clients)
            run.ok = True
            run.summary = result
            run.finished_at = datetime.now(timezone.utc)
            await db.commit()
            return result
        except Exception:
            await db.rollback()
            try:
                await _persist_failure_run(name, started, run_id)
            except Exception:  # noqa: BLE001 — best-effort persist of failure row
                pass
            raise
        finally:
            if job.needs_instagram:
                await close_instagram_client()
            if job.needs_tiktok:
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
