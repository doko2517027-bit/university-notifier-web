"""Resume per-student checks across short Render cron runs."""

from __future__ import annotations

import os
import time
from collections.abc import Iterable, Iterator
from typing import Any


def select_shard(documents: Iterable[Any], count: int, index: int) -> list[Any]:
    """Assign each document to exactly one worker, in stable ID order."""
    if count < 1 or not 0 <= index < count:
        raise ValueError("Invalid shard configuration")
    return [
        document for position, document in enumerate(
            sorted(documents, key=lambda item: item.id)
        ) if position % count == index
    ]


def ordered_after_cursor(documents: Iterable[Any], cursor: str) -> list[Any]:
    ordered = sorted(documents, key=lambda document: document.id)
    if not ordered or not cursor:
        return ordered
    first = next(
        (index for index, document in enumerate(ordered) if document.id > cursor),
        0,
    )
    return ordered[first:] + ordered[:first]


def seconds_left() -> float | None:
    deadline = os.getenv("CARE_CRON_DEADLINE_EPOCH", "").strip()
    if not deadline:
        return None
    return float(deadline) - time.time()


def deadline_near(reserve_seconds: float) -> bool:
    remaining = seconds_left()
    return remaining is not None and remaining < reserve_seconds


def iter_user_batch(
    db: Any,
    documents: Iterable[Any],
    cursor_field: str,
    *,
    reserve_seconds: float,
    manual_target: bool = False,
) -> Iterator[Any]:
    """Yield users in a rotating order and checkpoint each finished user.

    A manual single-student check neither reads nor changes the cron cursor.
    The cursor advances after the caller finishes processing a user, including
    a handled login failure, but not if the process is stopped mid-user.
    """
    if manual_target:
        yield from documents
        return

    progress_ref = db.collection("system").document("cronProgress")
    progress = progress_ref.get().to_dict() or {}
    ordered = ordered_after_cursor(documents, str(progress.get(cursor_field) or ""))
    completed = 0
    for document in ordered:
        if deadline_near(reserve_seconds):
            print(
                f"{cursor_field}: 残り時間が少ないため次回に続行 "
                f"({completed}/{len(ordered)}件)",
                flush=True,
            )
            break
        yield document
        progress_ref.set(
            {cursor_field: document.id, f"{cursor_field}UpdatedAt": time.time()},
            merge=True,
        )
        completed += 1
    print(f"{cursor_field}: 今回完了 {completed}件", flush=True)
