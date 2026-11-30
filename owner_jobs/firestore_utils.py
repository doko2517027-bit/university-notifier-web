"""Small helpers for bounded, retryable Firestore reads in scheduled jobs."""

from __future__ import annotations

import time
from typing import Any


def fetch_documents(
    query: Any,
    *,
    label: str,
    timeout_seconds: int = 60,
    attempts: int = 3,
) -> list[Any]:
    """Materialize a Firestore query before slow per-document work begins.

    Firestore's streaming iterator must not remain open while Playwright or
    notification delivery processes each document. If a short read fails,
    retry the whole read before any caller can perform side effects.
    """
    if attempts < 1:
        raise ValueError("attempts must be at least 1")

    last_error: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            documents = list(query.stream(timeout=timeout_seconds))
            print(f"Firestore取得完了: {label} ({len(documents)}件)", flush=True)
            return documents
        except Exception as error:
            last_error = error
            print(
                f"Firestore取得失敗: {label} "
                f"({attempt}/{attempts}回目): {error}",
                flush=True,
            )
            if attempt < attempts:
                time.sleep(min(2 ** (attempt - 1), 8))

    assert last_error is not None
    raise RuntimeError(f"Firestoreの読み取りに失敗しました: {label}") from last_error
