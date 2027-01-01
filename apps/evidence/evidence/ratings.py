"""What the dentists rate and what they decide, stored in one file per dentist.

    ratings/users.json                         who may sign in, see access.py
    ratings/question-set.json                  the questions that were opened for review
    ratings/questions/<dentist>.json           what one dentist decided about them
    ratings/active.txt                         the round in use, else the built-in try-out
    ratings/rounds/<round>/round.json          blinded answers and who rates which
    ratings/rounds/<round>/<dentist>.json      the ratings of one dentist

The key from answer to system version is never in this folder. scripts/rating.py joins them.
"""

import json
import os
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Literal

from pydantic import ConfigDict, Field, StringConstraints

from .pipeline import ServiceError
from .schema import Record

TRYOUT = Path(__file__).parent / "rate/tryout.json"
SEATS = 2
Grade = Literal["yes", "partial", "no"]
YesNo = Literal["yes", "no"]
Support = Literal["supported", "unsupported", "wrong"]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)
]
Seconds = Annotated[int, Field(ge=0, le=86400)]


class Rating(Record):
    # Lists arrive from JSON as lists, which strict tuples refuse.
    model_config = ConfigDict(strict=False)


class ClaimRating(Rating):
    support: Support | None = None
    source: Note = ""
    unsure: bool = False


class AnswerRating(Rating):
    """Part 1, without the passages that the system used. Unfinished ratings are kept too."""

    correct: Grade | None = None
    complete: Grade | None = None
    severity: Literal["none", "minor", "major", "critical"] | None = None
    certainty_appropriate: YesNo | None = None
    abstention_appropriate: YesNo | None = None
    note: Note = ""
    claims: tuple[ClaimRating, ...] = ()
    seconds: Seconds = 0


class PassageCheck(Rating):
    support: Support | None = None
    citation: YesNo | None = None


class PassageRating(Rating):
    """Part 2, against the passages that the system used."""

    sufficient: Grade | None = None
    claims: tuple[PassageCheck, ...] = ()
    seconds: Seconds = 0


class QuestionReview(Rating):
    """Is this a good test question, and what is the right reply to it?"""

    decision: Literal["keep", "revise", "remove"] | None = None
    action: Literal["direct", "qualified", "clarify", "abstain", "out_of_scope"] | None = (
        None
    )
    draft_correct: YesNo | None = None
    correction: Note = ""
    note: Note = ""
    seconds: Seconds = 0


def folder() -> Path:
    path = os.getenv("EVIDENCE_RATINGS_DIR", "")
    if not path or not Path(path).is_dir():
        raise ServiceError("RATINGS_NOT_AVAILABLE", 503)
    return Path(path)


def read(path: Path, default):
    return json.loads(path.read_text(encoding="utf8")) if path.exists() else default


def save(path: Path, data) -> None:
    """Replace the file in one step, so it is never half written."""
    draft = path.with_name(f".{path.name}.tmp")
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        draft.write_text(
            json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf8"
        )
        draft.replace(path)
    except OSError:
        raise ServiceError("RATING_NOT_SAVED", 503) from None


def file_name(name: str) -> str:
    return re.sub(r"\W+", "-", name.casefold()).strip("-_")


def active_round() -> tuple[str, dict]:
    path = folder() / "active.txt"
    key = path.read_text(encoding="utf8").strip() if path.exists() else ""
    if not key:
        return "tryout", json.loads(TRYOUT.read_text(encoding="utf8"))
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,40}", key):
        raise ServiceError("ROUND_NOT_FOUND", 503)
    data = read(folder() / "rounds" / key / "round.json", None)
    if not data:
        raise ServiceError("ROUND_NOT_FOUND", 503)
    return key, data


def sheet_path(key: str, person: dict) -> Path:
    return folder() / "rounds" / key / f"{file_name(person['name'])}.json"


def ratings_of(key: str, person: dict) -> dict:
    empty = {
        "dentist": person["name"],
        "round": key,
        "part": 1,
        "answers": {},
        "passages": {},
    }
    return read(sheet_path(key, person), empty)


def answer_done(item: dict, rated: dict | None) -> bool:
    if not rated:
        return False
    if not item["claims"]:
        return rated["abstention_appropriate"] is not None
    return (
        rated["correct"] is not None
        and len(rated["claims"]) == len(item["claims"])
        and all(
            c["support"] and (c["support"] != "wrong" or c["source"])
            for c in rated["claims"]
        )
    )


def passage_done(item: dict, rated: dict | None) -> bool:
    if not item["claims"] or not item["passages"]:
        return True  # Nothing to compare.
    return bool(
        rated
        and len(rated["claims"]) == len(item["claims"])
        and all(c["support"] for c in rated["claims"])
    )


def progress(data: dict, person: dict, rated: dict) -> dict:
    order, items = data["seats"][person["seat"]], data["items"]
    return {
        "total": len(order),
        "answers": sum(answer_done(items[i], rated["answers"].get(i)) for i in order),
        "passages": sum(
            passage_done(items[i], rated["passages"].get(i)) for i in order
        ),
    }


def assignment(person: dict, preview: int | None = None) -> dict:
    """What one dentist may see now. The passages stay hidden until part 1 is finished.

    A preview shows the first place at the given part, empty, to an admin who does not rate.
    """
    key, data = active_round()
    if preview:
        person = {"name": person["name"], "seat": 0}
        rated = {"part": preview, "answers": {}, "passages": {}}
    else:
        rated = ratings_of(key, person)
    items = []
    for code in data["seats"][person["seat"]]:
        item = data["items"][code]
        part_one = {
            "id": code,
            "question": item["question"],
            "answer": item["answer"],
            "claims": [c["text"] for c in item["claims"]],
        }
        if rated["part"] > 1:
            part_one["passages"] = item["passages"]
            part_one["cited"] = [c["cited"] for c in item["claims"]]
        items.append(part_one)
    return {
        "name": person["name"],
        "title": data["title"],
        "tryout": key == "tryout",
        "preview": bool(preview),
        "part": rated["part"],
        "items": items,
        "answers": rated["answers"],
        "passages": rated["passages"],
        "progress": progress(data, person, rated),
    }


def rate(
    person: dict, code: str, part: int, change: AnswerRating | PassageRating
) -> dict:
    key, data = active_round()
    if code not in data["seats"][person["seat"]]:
        raise ServiceError("UNKNOWN_ANSWER", 404)
    rated = ratings_of(key, person)
    # Part 1 is closed once the passages were shown, or they could change the rating.
    if rated["part"] != part:
        raise ServiceError("PART_CLOSED", 409)
    if len(change.claims) != len(data["items"][code]["claims"]):
        raise ServiceError("INVALID_INPUT", 422)
    rated["answers" if part == 1 else "passages"][code] = {
        **change.model_dump(mode="json"),
        "saved": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    save(sheet_path(key, person), rated)
    return {"progress": progress(data, person, rated)}


def finish(person: dict, part: int) -> dict:
    key, data = active_round()
    rated = ratings_of(key, person)
    if rated["part"] != part:
        raise ServiceError("PART_CLOSED", 409)
    done = progress(data, person, rated)
    if done["answers" if part == 1 else "passages"] != done["total"]:
        raise ServiceError("RATINGS_MISSING", 409)
    rated["part"] = part + 1
    save(sheet_path(key, person), rated)
    return assignment(person)


def question_set() -> list[dict]:
    return read(folder() / "question-set.json", [])


def reviews_of(person: dict) -> dict:
    path = folder() / "questions" / f"{file_name(person['name'])}.json"
    return read(path, {"dentist": person["name"], "reviews": {}})


def review_done(review: dict | None) -> bool:
    if not review or not review["decision"]:
        return False
    if review["decision"] == "remove":
        return bool(review["note"])
    return bool(
        review["action"]
        and review["draft_correct"]
        and (review["draft_correct"] == "yes" or review["correction"])
        and (review["decision"] == "keep" or review["note"])
    )


def visible(item: dict, review: dict | None) -> dict:
    """The draft answer appears after the decision on the question, so it cannot steer it."""
    if review and review["decision"]:
        return item
    return {k: v for k, v in item.items() if k != "draft"}


def questions_for(person: dict, *, preview: bool = False) -> dict:
    items = question_set()
    if preview:  # For an admin, who can read the drafts anyway.
        return {"name": person["name"], "preview": True, "items": items, "reviews": {}}
    reviews = reviews_of(person)["reviews"]
    return {
        "name": person["name"],
        "items": [visible(i, reviews.get(i["id"])) for i in items],
        "reviews": {i["id"]: reviews[i["id"]] for i in items if i["id"] in reviews},
    }


def review_question(person: dict, key: str, change: QuestionReview) -> dict:
    item = next((i for i in question_set() if i["id"] == key), None)
    if not item:
        raise ServiceError("UNKNOWN_QUESTION", 404)
    data = reviews_of(person)
    data["reviews"][key] = {
        # Repeated, so that the file can be read on its own.
        "question": item["question"],
        **change.model_dump(mode="json"),
        "saved": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    save(folder() / "questions" / f"{file_name(person['name'])}.json", data)
    return {"item": visible(item, data["reviews"][key])}


# The admin's side.


class LibraryPassage(Rating):
    anchor: Annotated[str, StringConstraints(max_length=300)]
    passage: Annotated[str, StringConstraints(max_length=20000)]
    where: Annotated[str, StringConstraints(max_length=300)]
    attribution: Annotated[str, StringConstraints(max_length=1000)]


class Library(Rating):
    library: tuple[LibraryPassage, ...] = Field(default=(), max_length=20000)


class ReviewBy(Rating):
    person: Name
    change: QuestionReview


class AnswerBy(Rating):
    person: Name
    change: AnswerRating


class PassageBy(Rating):
    person: Name
    change: PassageRating


class Part(Rating):
    part: Literal[1, 2]


class FinishBy(Part):
    person: Name


def open_questions(rows: list[dict], library: list[dict]) -> dict:
    """Give the dentists every draft question that the coordinator has not removed.

    The type and the topic stay out, because they tell what the question is a trap for.
    Reviews are kept by question, so opening the questions again loses none.
    """
    places: dict[str, list[dict]] = {}
    for part in library:
        places.setdefault(part["anchor"], []).append(
            {"passage": part["passage"], "where": part["where"]}
        )
    items = []
    for row in rows:
        if row["decision"] == "remove":
            continue
        if missing := [a for a in row["anchors"] if a not in places]:
            raise ServiceError(f"PASSAGE_NOT_FOUND: {missing[0]}", 409)
        items.append(
            {
                "id": row["id"],
                "question": row["question"],
                "passages": [p for a in row["anchors"] for p in places[a]],
                "draft": row["reference"],
            }
        )
    # The bank is sorted by type. By ID the order is mixed and stays the same.
    items.sort(key=lambda item: item["id"])
    save(folder() / "question-set.json", items)
    return {"questions": len(items)}


def overview(users: list[dict]) -> dict:
    """All ratings by dentist, for the admin. Without the system versions."""
    key, data = active_round()
    people = []
    asked = question_set()
    for person in users:
        reviews = reviews_of(person)["reviews"]
        if person["seat"] is None and "review" not in person["access"] and not reviews:
            continue
        rated, rows = None, []
        if person["seat"] is not None:
            rated = ratings_of(key, person)
            for code in data["seats"][person["seat"]]:
                if code not in rated["answers"]:
                    continue
                item = data["items"][code]
                rows.append(
                    {
                        "id": code,
                        "question": item["question"],
                        "answer": item["answer"],
                        "claims": [c["text"] for c in item["claims"]],
                        "rating": rated["answers"][code],
                        "passages": rated["passages"].get(code),
                        "done": answer_done(item, rated["answers"][code]),
                    }
                )
        times = [r["rating"]["seconds"] for r in rows if r["done"]]
        people.append(
            {
                "name": person["name"],
                "part": rated and rated["part"],
                "progress": rated and progress(data, person, rated),
                "seconds": round(sum(times) / len(times)) if times else None,
                "rows": rows,
                "reviews": [
                    {**item, "review": r, "done": review_done(r)}
                    for item in asked
                    if (r := reviews.get(item["id"]))
                ],
            }
        )
    return {
        "questions": len(asked),
        "round": key,
        "title": data["title"],
        "dentists": people,
    }
