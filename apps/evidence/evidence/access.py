"""Who may open which part of the dashboard.

    ratings/users.json    name, role, granted parts, rater place, and a hash of the personal code

An admin gives access under Users. The service token always works as an admin called Owner, so
the first users can be added and nobody is locked out. Every route checks this on the server.

The pages with the test questions and the ratings need more: a personal code that was entered
in the last hours. The token does not open them, not even for its owner.
"""

import base64
import hashlib
import hmac
import secrets
import time
from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from .pipeline import ServiceError
from .ratings import SEATS, Name, Rating, file_name, folder, read, save

Section = Literal[
    "workflow",
    "data",
    "relations",
    "papers",
    "calculation",
    "experiments",
    "questions",
    "live",
    "demo",
    "review",
    "rate",
]
# An admin opens everything. Reviewing and rating count only for people who were given it.
LAB = (
    "workflow",
    "data",
    "relations",
    "papers",
    "calculation",
    "experiments",
    "questions",
    "live",
    "demo",
)
SECTIONS = (*LAB, "review", "rate")
OWNER = {"name": "", "role": "admin", "access": [], "seat": None, "hash": "owner"}
DAY = 60 * 60 * 24
DAYS = {"admin": 7, "dentist": 60}
CODE_HOURS = 12


class Access(Rating):
    role: Literal["admin", "dentist"]
    access: Annotated[tuple[Section, ...], Field(max_length=len(SECTIONS))] = ()


class NewPerson(Access):
    name: Name


class Entry(Rating):
    code: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]


def hashed(code: str) -> str:
    # The codes are random and long, so a plain hash cannot be guessed back.
    return hashlib.sha256(code.encode()).hexdigest()


def people() -> list[dict]:
    """Dentists that were added before there were roles keep their name, code and place."""
    stored = read(folder() / "users.json", None)
    if stored is not None:
        return stored
    return [
        {
            "name": p["name"],
            "role": "dentist",
            "access": ["review", "rate"],
            "seat": p["seat"],
            "hash": hashed(p["code"]),
        }
        for p in read(folder() / "dentists.json", [])
    ]


def parts(person: dict) -> list[str]:
    own = set(person["access"])
    if person["role"] == "admin":
        own |= set(LAB)
    return [s for s in SECTIONS if s in own]


def opens(person: dict) -> list[str]:
    return list(SECTIONS) if person["role"] == "admin" else parts(person)


def code_entered(person: dict) -> bool:
    """Whether this person typed their own code in the last hours."""
    return time.time() - person.get("entered", 0) < CODE_HOURS * 3600


def described(person: dict) -> dict:
    """A user for the admin page. Never with the hash of the code."""
    return {
        "name": person["name"],
        "role": person["role"],
        "access": parts(person),
        "rater": person["seat"] is not None,
        "has_data": has_data(person),
    }


# Signing in


def find(code: str, token: str) -> dict | None:
    if token and hmac.compare_digest(code.encode(), token.encode()):
        return OWNER
    entered, found = hashed(code.lower()), None
    for person in people():
        if hmac.compare_digest(person["hash"], entered):
            found = person
    return found


def signature(person: dict, text: str, token: str) -> str:
    # With the hash of the code in it, a new code ends the earlier sessions.
    key = hashlib.sha256(f"session:{token}:{person['hash']}".encode()).digest()
    return hmac.new(key, text.encode(), hashlib.sha256).hexdigest()


def session(person: dict, token: str) -> tuple[str, int]:
    seconds = DAYS[person["role"]] * DAY
    name = base64.urlsafe_b64encode(person["name"].encode()).decode().rstrip("=")
    text = f"{name}.{int(time.time())}"
    return f"{text}.{signature(person, text, token)}", seconds


def signed_in(cookie: str, token: str) -> dict | None:
    if not cookie.isascii() or cookie.count(".") != 2:
        return None
    name, entered, sent = cookie.split(".")
    try:
        name = base64.urlsafe_b64decode(name + "=" * (-len(name) % 4)).decode()
        age = time.time() - int(entered)
    except ValueError:
        return None
    person = next((p for p in people() if p["name"] == name), None) if name else OWNER
    if not person or not -60 < age < DAYS[person["role"]] * DAY:
        return None
    text = cookie.rpartition(".")[0]
    good = hmac.compare_digest(signature(person, text, token), sent)
    if not good:
        return None
    return {**person, "entered": int(entered)} if name else person


# Changes, used by the editor service


def rated(person: dict, *, tryout: bool = False) -> bool:
    own = f"{file_name(person['name'])}.json"
    return any(
        tryout or path.parent.name != "tryout"
        for path in (folder() / "rounds").glob(f"*/{own}")
    )


def has_data(person: dict) -> bool:
    own = f"{file_name(person['name'])}.json"
    return rated(person, tryout=True) or (folder() / "questions" / own).exists()


def new_code(person: dict) -> str:
    # Without letters and digits that look alike.
    code = "".join(secrets.choice("abcdefghjkmnpqrstuvwxyz23456789") for _ in range(12))
    person["hash"] = hashed(code)
    return code


def grant(person: dict, change: Access, everyone: list[dict]) -> None:
    allowed = SECTIONS if change.role == "dentist" else ("review", "rate")
    person["role"] = change.role
    person["access"] = [s for s in allowed if s in change.access]
    if "rate" not in change.access:
        # Someone with real ratings keeps the place, or the round could not be scored.
        if not rated(person):
            person["seat"] = None
    elif person["seat"] is None:
        taken = {p["seat"] for p in everyone if p is not person}
        free = [s for s in range(SEATS) if s not in taken]
        if not free:
            raise ServiceError("RATERS_COMPLETE", 409)
        person["seat"] = free[0]


def lookup(name: str) -> tuple[list[dict], dict]:
    everyone = people()
    person = next((p for p in everyone if p["name"] == name), None)
    if not person:
        raise ServiceError("UNKNOWN_USER", 404)
    return everyone, person


def store(everyone: list[dict]) -> None:
    save(folder() / "users.json", everyone)


def add_person(new: NewPerson) -> dict:
    everyone = people()
    if not file_name(new.name):
        raise ServiceError("INVALID_INPUT", 422)
    if any(file_name(p["name"]) == file_name(new.name) for p in everyone):
        raise ServiceError("USER_EXISTS", 409)
    person = {"name": new.name, "seat": None}
    code = new_code(person)
    grant(person, new, everyone)
    store([*everyone, person])
    return {**described(person), "code": code}


def change_access(name: str, change: Access) -> dict:
    everyone, person = lookup(name)
    grant(person, change, everyone)
    store(everyone)
    return described(person)


def replace_code(name: str) -> dict:
    everyone, person = lookup(name)
    code = new_code(person)
    store(everyone)
    return {"name": name, "code": code}


def remove_person(name: str) -> dict:
    """Ratings are research data, so their author stays. Access can still be taken away."""
    everyone, person = lookup(name)
    if has_data(person):
        raise ServiceError("USER_HAS_RATINGS", 409)
    store([p for p in everyone if p is not person])
    return {"name": name}
