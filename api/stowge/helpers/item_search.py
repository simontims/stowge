"""Text search over items, shared by the app and the public API."""

from sqlalchemy import exists as sql_exists
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..models import ItemContentsEntry, ItemTag, Location, Part, Tag


def _words(q: str | None) -> list[str]:
    return (q or "").split()


def _entry_has(word: str):
    return or_(
        ItemContentsEntry.name.icontains(word, autoescape=True),
        ItemContentsEntry.note.icontains(word, autoescape=True),
    )


def apply_text_search(query, q: str | None):
    """Every word must be somewhere in the item, in any order: its name, description, tags, location,
    status or contents. The query must already be joined to Location."""
    for word in _words(q):
        query = query.filter(
            or_(
                Part.name.icontains(word, autoescape=True),
                Part.description.icontains(word, autoescape=True),
                sql_exists().where(
                    ItemTag.item_id == Part.id,
                    ItemTag.tag_id == Tag.id,
                    Tag.name.icontains(word, autoescape=True),
                ),
                Location.name.icontains(word, autoescape=True),
                Part.status.icontains(word, autoescape=True),
                sql_exists().where(ItemContentsEntry.item_id == Part.id, _entry_has(word)),
            )
        )
    return query


def contents_matches(db: Session, item_ids: list[str], q: str | None) -> dict[str, str]:
    """The first contents entry of each item that has a searched word, so a list can show why it matched."""
    words = _words(q)
    if not words or not item_ids:
        return {}
    rows = (
        db.query(ItemContentsEntry.item_id, ItemContentsEntry.name, ItemContentsEntry.note)
        .filter(ItemContentsEntry.item_id.in_(item_ids), or_(*(_entry_has(word) for word in words)))
        .order_by(ItemContentsEntry.sort_order)
        .all()
    )
    found: dict[str, str] = {}
    for item_id, name, note in rows:
        in_name = any(word.lower() in name.lower() for word in words)
        found.setdefault(str(item_id), name if in_name or not note else f"{name} ({note})")
    return found
