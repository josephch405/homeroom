"""Read one ordinary deck from a collection supplied by the host."""
import time


class Blocked(Exception):
    """An enumerated result. No exception text is sent to the dashboard."""


def target(col, name):
    deck = col.decks.by_name(name)
    if (not deck or deck["dyn"] or deck["name"] != name or "::" in name
            or name.casefold() == "default"):
        raise Blocked("deck_missing")
    return deck["id"]


def report(col, name, history=False):
    since = int((time.time() - 7 * 86400) * 1000)
    did = target(col, name)
    n, answers = col.db.first("""
        SELECT count(DISTINCT c.id), count(r.id)
          FROM cards c LEFT JOIN revlog r
            ON c.id=r.cid AND r.id>=? AND r.ease>0 AND r.type IN (0,1,2,3)
         WHERE coalesce(nullif(c.odid,0), c.did)=?""", since, did)
    result = {"cards": n, "answers_7d": answers}
    if history:
        rows = col.db.all("""
            SELECT c.id, r.id, r.ease, r.type, r.time
              FROM cards c JOIN revlog r ON c.id=r.cid
             WHERE coalesce(nullif(c.odid,0), c.did)=?
               AND r.ease BETWEEN 1 AND 4 AND r.type IN (0,1,2,3)
          ORDER BY r.id DESC LIMIT 1001""", did)
        result["history"] = {
            "truncated": len(rows) > 1000,
            "events": [{"card_id": str(cid), "at_ms": at, "rating": rating, "kind": kind, "duration_ms": duration}
                       for cid, at, rating, kind, duration in rows[:1000]],
        }
    return result
