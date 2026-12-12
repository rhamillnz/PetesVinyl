"""Auctions and fairs that records go away to (and come back from), and Pete's own named collections.

A record can only be away at one event at a time, because there's only one copy of it. It can be in any number of
collections. Every trip is kept, so a record's page can show where it has been and what happened.
"""
from __future__ import annotations

from datetime import date
from typing import Any

from . import db

KINDS = {"auction": "Auction", "fair": "Record fair", "collection": "Collection"}
EVENT_KINDS = db.EVENT_KINDS
SOLD_PLATFORM = {"auction": "cordys", "fair": "fair"}


class GroupError(ValueError):
    """Something Pete asked for that can't be done, with a plain-English reason."""


def _day(when: str | None) -> str:
    """A date typed on the screen (YYYY-MM-DD), or today. Dates in the past are fine: fairs get entered afterwards."""
    if not when:
        return date.today().isoformat()
    try:
        return date.fromisoformat(when[:10]).isoformat()
    except ValueError as exc:
        raise GroupError("That date doesn't look right.") from exc


def _stamp(day: str) -> str:
    """A day as the timestamp style the records table uses (midday, so it can't slip to the day before)."""
    return f"{day}T12:00:00+00:00"


def _rows(sql: str, params: list[Any] | tuple[Any, ...] = ()) -> list[dict[str, Any]]:
    with db._lock:
        return [dict(r) for r in db.connect().execute(sql, params).fetchall()]


def _run(sql: str, params: list[Any] | tuple[Any, ...] = ()) -> int:
    with db._lock:
        conn = db.connect()
        cur = conn.execute(sql, params)
        conn.commit()
        return int(cur.lastrowid or 0)


def get(group_id: int) -> dict[str, Any]:
    found = _rows("SELECT * FROM groups WHERE id = ?", (group_id,))
    if not found:
        raise GroupError("That auction, fair or collection isn't there any more.")
    return found[0]


def list_groups() -> list[dict[str, Any]]:
    groups = _rows("SELECT * FROM groups ORDER BY COALESCE(NULLIF(sale_date, ''), NULLIF(drop_off, ''), created_at)")
    counts = _rows("""SELECT group_id,
        SUM(CASE WHEN back_at IS NULL THEN 1 ELSE 0 END) AS out_now,
        SUM(CASE WHEN outcome = 'sold' THEN 1 ELSE 0 END) AS sold,
        SUM(CASE WHEN outcome = 'sold' THEN COALESCE(price, 0) ELSE 0 END) AS sold_total,
        SUM(CASE WHEN outcome IN ('home', 'moved') THEN 1 ELSE 0 END) AS back,
        COUNT(*) AS total FROM group_records GROUP BY group_id""")
    by_id = {c["group_id"]: c for c in counts}
    for g in groups:
        c = by_id.get(g["id"], {})
        g.update({"out_now": c.get("out_now") or 0, "sold": c.get("sold") or 0, "sold_total": c.get("sold_total") or 0,
                  "back": c.get("back") or 0, "total": c.get("total") or 0, "kind_name": KINDS.get(g["kind"], g["kind"])})
    return groups


def save(fields: dict[str, Any], group_id: int | None = None) -> dict[str, Any]:
    name = (fields.get("name") or "").strip()
    kind = fields.get("kind") or "auction"
    if not name:
        raise GroupError("Please give it a name, for example \"Cordy's February auction\".")
    if kind not in KINDS:
        raise GroupError("Pick auction, record fair or collection.")
    values = [name, (fields.get("code") or "").strip().upper(), _day(fields["drop_off"]) if fields.get("drop_off") else "",
              _day(fields["sale_date"]) if fields.get("sale_date") else "", (fields.get("notes") or "").strip()]
    if group_id is None:
        group_id = _run("INSERT INTO groups (name, code, drop_off, sale_date, notes, kind, created_at) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?)", [*values, kind, db.now()])
    else:
        old = get(group_id)
        if old["kind"] != kind and _rows("SELECT 1 FROM group_records WHERE group_id = ? LIMIT 1", (group_id,)):
            raise GroupError("It already has records in it, so it can't change between an event and a collection.")
        _run("UPDATE groups SET name = ?, code = ?, drop_off = ?, sale_date = ?, notes = ?, kind = ? WHERE id = ?",
             [*values, kind, group_id])
    return get(group_id)


def delete(group_id: int) -> None:
    """Forget an event or collection. Records still away at it are back home; sales already saved stay saved."""
    group = get(group_id)
    if group["kind"] == "auction":
        for row in _rows("SELECT record_id FROM group_records WHERE group_id = ? AND back_at IS NULL", (group_id,)):
            _cordys_off(row["record_id"])
    _run("DELETE FROM group_records WHERE group_id = ?", (group_id,))
    _run("DELETE FROM groups WHERE id = ?", (group_id,))


def _cordys_off(record_id: int) -> None:
    rec = db.get_record(record_id)
    if rec and rec.get("cordys_status") == "listed":
        db.update_record(record_id, {"cordys_status": "not_listed"})


def members(group_id: int) -> list[dict[str, Any]]:
    """The records in a group, newest trip first for each, with what happened to them there."""
    rows = _rows("SELECT * FROM group_records WHERE group_id = ? ORDER BY id", (group_id,))
    latest: dict[int, dict[str, Any]] = {}
    for row in rows:
        latest[row["record_id"]] = row   # a record sent twice to the same event: the last trip counts
    out = []
    for record_id, trip in latest.items():
        rec = db.get_record(record_id)
        if rec:
            out.append({"record": rec, "trip": trip})
    return out


def add(group_id: int, record_ids: list[int], when: str | None = None) -> dict[str, Any]:
    """Check records out to an event (or add them to a collection).

    A record already away somewhere else is moved: that trip is closed as "moved". Sold records are skipped.
    """
    group = get(group_id)
    day = _day(when)
    added, moved, skipped = 0, [], []
    for record_id in dict.fromkeys(record_ids):
        rec = db.get_record(record_id)
        if rec is None:
            continue
        if group["kind"] not in EVENT_KINDS:
            if group_id not in rec["group_ids"]:
                _run("INSERT INTO group_records (group_id, record_id, added_at) VALUES (?, ?, ?)",
                     [group_id, record_id, _stamp(day)])
                added += 1
            continue
        if rec.get("sold_at"):
            skipped.append(rec)
            continue
        away = rec.get("away")
        if away and away["id"] == group_id:
            continue
        if away:
            _run("UPDATE group_records SET back_at = ?, outcome = 'moved' WHERE record_id = ? AND group_id = ? "
                 "AND back_at IS NULL", [_stamp(day), record_id, away["id"]])
            if away["kind"] == "auction" and group["kind"] != "auction":
                _cordys_off(record_id)
            moved.append(away["name"])
        _run("INSERT INTO group_records (group_id, record_id, added_at) VALUES (?, ?, ?)",
             [group_id, record_id, _stamp(day)])
        if group["kind"] == "auction" and rec.get("cordys_status") != "listed":
            db.update_record(record_id, {"cordys_status": "listed"})
        added += 1
    return {"added": added, "moved": len(moved), "moved_from": sorted(set(moved)),
            "skipped_sold": len(skipped)}


def remove(group_id: int, record_ids: list[int]) -> int:
    """Take records out of a collection, or undo a check-out that was a mistake (no trace is kept)."""
    group = get(group_id)
    removed = 0
    for record_id in dict.fromkeys(record_ids):
        rows = _rows("SELECT id, back_at FROM group_records WHERE group_id = ? AND record_id = ? ORDER BY id DESC",
                     (group_id, record_id))
        if not rows:
            continue
        if group["kind"] in EVENT_KINDS:
            if rows[0]["back_at"] is not None:
                continue   # already back: use "Not sold after all" or leave the history be
            _run("DELETE FROM group_records WHERE id = ?", (rows[0]["id"],))
            if group["kind"] == "auction":
                _cordys_off(record_id)
        else:
            _run("DELETE FROM group_records WHERE group_id = ? AND record_id = ?", (group_id, record_id))
        removed += 1
    return removed


def check_in(group_id: int, items: list[dict[str, Any]], when: str | None = None) -> dict[str, int]:
    """What happened to each record at an event.

    outcome "sold" (with a price), "home" (came back), "move" (stays away, now at another event, move_to),
    "out" (undo: it's still away), or "" (just save the lot number).
    """
    group = get(group_id)
    if group["kind"] not in EVENT_KINDS:
        raise GroupError("Collections are just lists, so there's nothing to check in.")
    day = _day(when or group.get("sale_date") or None)
    done = {"sold": 0, "home": 0, "moved": 0, "out": 0, "saved": 0}
    for item in items:
        record_id = int(item["record_id"])
        trips = _rows("SELECT * FROM group_records WHERE group_id = ? AND record_id = ? ORDER BY id DESC",
                      (group_id, record_id))
        rec = db.get_record(record_id)
        if not trips or rec is None:
            continue
        trip = trips[0]
        if "lot" in item and item["lot"] is not None:
            _run("UPDATE group_records SET lot = ? WHERE id = ?", [str(item["lot"]).strip()[:20], trip["id"]])
        outcome = item.get("outcome") or ""
        if outcome == "sold":
            price = item.get("price")
            if price is None or float(price) < 0:
                raise GroupError(f"Please type what {rec.get('album_title') or 'the record'} sold for.")
            if trip["back_at"] is None or trip["outcome"] == "sold":
                _run("UPDATE group_records SET back_at = ?, outcome = 'sold', price = ? WHERE id = ?",
                     [_stamp(day), float(price), trip["id"]])
                platform = SOLD_PLATFORM[group["kind"]]
                updates: dict[str, Any] = {"sold_price": float(price), "sold_platform": platform, "sold_at": _stamp(day)}
                if platform == "cordys":
                    updates["cordys_status"] = "sold"
                db.update_record(record_id, updates)
                done["sold"] += 1
        elif outcome == "home":
            if trip["back_at"] is None:
                _run("UPDATE group_records SET back_at = ?, outcome = 'home' WHERE id = ?", [_stamp(day), trip["id"]])
                if group["kind"] == "auction":
                    _cordys_off(record_id)
                done["home"] += 1
        elif outcome == "move":
            if trip["back_at"] is None and item.get("move_to"):
                target = get(int(item["move_to"]))
                if target["kind"] not in EVENT_KINDS or target["id"] == group_id:
                    raise GroupError("Pick another auction or fair to move it to.")
                add(target["id"], [record_id], day)
                done["moved"] += 1
        elif outcome == "out":
            reopen(group_id, record_id)
            done["out"] += 1
        else:
            done["saved"] += 1
    return done


def reopen(group_id: int, record_id: int) -> None:
    """Undo a check-in: the record is still away at this event (and not sold, if it was marked sold here)."""
    group = get(group_id)
    trips = _rows("SELECT * FROM group_records WHERE group_id = ? AND record_id = ? ORDER BY id DESC", (group_id, record_id))
    rec = db.get_record(record_id)
    if not trips or rec is None or trips[0]["back_at"] is None:
        return
    if rec.get("away"):
        raise GroupError(f"It's away at {rec['away']['name']} now. Take it off that first.")
    if trips[0]["outcome"] == "sold":
        db.update_record(record_id, {"sold_price": None, "sold_platform": "", "sold_at": None})
    _run("UPDATE group_records SET back_at = NULL, outcome = '', price = NULL WHERE id = ?", [trips[0]["id"]])
    if group["kind"] == "auction":
        db.update_record(record_id, {"cordys_status": "listed"})


def record_sold_elsewhere(record_id: int, price: float, platform: str) -> None:
    """Pete pressed "It sold!" on a record that's away: close its trip as sold too."""
    _run("UPDATE group_records SET back_at = ?, outcome = 'sold', price = ? WHERE record_id = ? AND back_at IS NULL "
         "AND group_id IN (SELECT id FROM groups WHERE kind IN ('auction', 'fair'))", [db.now(), price, record_id])


def record_unsold(record_id: int) -> None:
    """"Not sold after all": if the sale was at an event, it's back to being away there."""
    rows = _rows("SELECT gr.*, g.kind FROM group_records gr JOIN groups g ON g.id = gr.group_id WHERE gr.record_id = ? "
                 "AND g.kind IN ('auction', 'fair') ORDER BY gr.id DESC LIMIT 1", (record_id,))
    if rows and rows[0]["outcome"] == "sold":
        _run("UPDATE group_records SET back_at = NULL, outcome = '', price = NULL WHERE id = ?", [rows[0]["id"]])
        if rows[0]["kind"] == "auction":
            db.update_record(record_id, {"cordys_status": "listed"})


def history(record_id: int) -> list[dict[str, Any]]:
    return _rows("""SELECT g.id, g.name, g.kind, g.code, gr.added_at, gr.back_at, gr.outcome, gr.price, gr.lot
        FROM group_records gr JOIN groups g ON g.id = gr.group_id WHERE gr.record_id = ? ORDER BY gr.id""", (record_id,))


def merge(keep_id: int, other_id: int) -> None:
    """Two entries became one: the other entry's trips and collections now belong to the one being kept."""
    _run("""UPDATE group_records SET record_id = ? WHERE record_id = ? AND group_id NOT IN
        (SELECT group_id FROM group_records WHERE record_id = ?)""", [keep_id, other_id, keep_id])
    _run("DELETE FROM group_records WHERE record_id = ?", [other_id])
    # Both entries away at once can't be right for one record: keep only the latest open trip.
    open_trips = _rows("""SELECT gr.id FROM group_records gr JOIN groups g ON g.id = gr.group_id
        WHERE gr.record_id = ? AND gr.back_at IS NULL AND g.kind IN ('auction', 'fair') ORDER BY gr.id DESC""", (keep_id,))
    for trip in open_trips[1:]:
        _run("UPDATE group_records SET back_at = ?, outcome = 'moved' WHERE id = ?", [db.now(), trip["id"]])


def adopt_cordys_marks() -> int:
    """Once, after updating: records already marked "for sale at Cordy's" go into an auction Pete can rename."""
    if db.get_setting("GROUPS_ADOPTED") == "1":
        return 0
    db.set_setting("GROUPS_ADOPTED", "1")
    marked = [r["id"] for r in db.list_records() if r.get("cordys_status") == "listed" and not r.get("sold_at")
              and not r.get("away")]
    if not marked:
        return 0
    group = save({"name": "Cordy's auction (please add the date)", "kind": "auction",
                  "notes": "Made automatically from the records that were marked as for sale at Cordy's."})
    first = min((r["cordys_exported_at"] for r in db.list_records() if r["id"] in marked and r.get("cordys_exported_at")),
                default="")
    return add(group["id"], marked, first[:10] or None)["added"]
