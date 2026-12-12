"""Genre and style for each record, from Discogs.

New records get them when their Discogs pressing is picked. Records added before that are filled in by a slow
background run (Discogs allows about 60 lookups a minute with a token, 25 without), which can be stopped and
started again: it only looks at records that have a Discogs number and no genre yet.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any

import httpx

from . import activity, db, discogs

log = logging.getLogger("petesvinyl.genres")

# Discogs' own list of genres, for picking one by hand.
GENRES = ["Blues", "Brass & Military", "Children's", "Classical", "Electronic", "Folk, World, & Country",
          "Funk / Soul", "Hip Hop", "Jazz", "Latin", "Non-Music", "Pop", "Reggae", "Rock", "Stage & Screen"]

_state: dict[str, Any] = {"running": False, "done": 0, "total": 0, "failed": 0, "started": None, "finished": None,
                          "message": ""}
_task: asyncio.Task | None = None


def from_release(release: dict[str, Any]) -> dict[str, str]:
    """The genre and style fields for a record, from a Discogs release or search result."""
    genres = release.get("genres") or release.get("genre") or []
    styles = release.get("styles") or release.get("style") or []
    # Genres are kept apart with "; " because one of Discogs' genres ("Folk, World, & Country") has commas in it.
    return {"genre": "; ".join(dict.fromkeys(genres)), "style": ", ".join(dict.fromkeys(styles))}


def to_fill() -> list[dict[str, Any]]:
    return [r for r in db.list_records() if r.get("discogs_release_id") and not (r.get("genre") or "").strip()]


def status() -> dict[str, Any]:
    records = db.list_records()
    waiting = sum(1 for r in records if r.get("discogs_release_id") and not (r.get("genre") or "").strip())
    seconds = 1.5 if discogs.is_configured() else 2.6
    return {**_state, "have": sum(1 for r in records if (r.get("genre") or "").strip()), "waiting": waiting,
            "no_discogs": sum(1 for r in records if not r.get("discogs_release_id") and not (r.get("genre") or "").strip()),
            "minutes": max(1, round(waiting * seconds / 60)) if waiting else 0, "genres": GENRES}


async def _lookup(release_id: str) -> dict[str, Any]:
    for wait in (0, 30, 60, 90):
        if wait:
            await asyncio.sleep(wait)   # Discogs said "too many requests": give it a rest, then carry on
        try:
            return await discogs.release(release_id)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code != 429:
                raise
    raise RuntimeError("Discogs kept saying it was too busy")


async def _run() -> None:
    todo = to_fill()
    _state.update({"running": True, "done": 0, "total": len(todo), "failed": 0, "started": db.now(),
                   "finished": None, "message": ""})
    pause = 1.5 if discogs.is_configured() else 2.6
    try:
        for rec in todo:
            try:
                found = from_release(await _lookup(rec["discogs_release_id"]))
                db.update_record(rec["id"], found)
                if not found["genre"]:
                    _state["failed"] += 1
            except Exception as exc:  # noqa: BLE001 - one bad record mustn't stop the rest
                _state["failed"] += 1
                log.warning("Genre lookup failed for record %s: %s", rec["id"], exc)
            _state["done"] += 1
            await asyncio.sleep(pause)
        _state["message"] = (f"Filled in {_state['done'] - _state['failed']} genres"
                             + (f"; {_state['failed']} couldn't be found" if _state["failed"] else "") + ".")
        activity.record("Discogs", "Genres filled in", True, _state["message"])
    except asyncio.CancelledError:
        _state["message"] = f"Stopped after {_state['done']} of {_state['total']}. Press the button again to carry on."
        raise
    finally:
        _state.update({"running": False, "finished": db.now()})


def start() -> dict[str, Any]:
    global _task
    if not (_task and not _task.done()):
        _task = asyncio.get_running_loop().create_task(_run())
    return status()


def stop() -> dict[str, Any]:
    if _task and not _task.done():
        _task.cancel()
    return status()

