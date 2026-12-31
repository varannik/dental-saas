"""Turn an exported packet into a rating round, and the finished ratings back into sheets.

    python scripts/rating.py start PACKET --name pilot --title "Practice" --shared 20
    python scripts/rating.py collect PACKET --name pilot

PACKET is the folder that scripts/review.py wrote with --reports. Its answer key stays there.
"""

import argparse
import csv
import json
import os
import random
import re
from collections import defaultdict
from pathlib import Path

from evidence import access
from evidence.pipeline import ARMS
from evidence.ratings import SEATS, answer_done, file_name, passage_done, review_done

RATINGS = Path(__file__).resolve().parents[1] / "research/ratings"
RATED = ("L", "T", "A", "D")  # The versions in the declared tests.


def rows(path: Path) -> list[dict]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def plain(text: str) -> str:
    """Undo the apostrophe that keeps a cell from being a spreadsheet formula."""
    return re.sub(r"^'(?=\s*[=+\-@])", "", text)


def seats(questions: list[str], shared: int, rng: random.Random) -> list[set[str]]:
    """Shared questions go to both dentists. The rest is divided evenly."""
    if not 0 <= shared <= len(questions):
        raise ValueError("More shared questions than questions")
    order = rng.sample(sorted(questions), len(questions))
    both, rest = order[:shared], order[shared:]
    return [{*both, *rest[n::SEATS]} for n in range(SEATS)]


def start(
    packet: Path, ratings: Path, name: str, title: str, shared: int, arms: str, seed: int
) -> dict:
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,40}", name) or name == "tryout":
        raise ValueError("Use small letters, digits and hyphens for the name")
    if not set(RATED) <= set(arms) <= set(ARMS):
        raise ValueError("The declared tests need the versions L, T, A and D")
    manifest_path = packet / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    if "arms" in manifest:
        raise ValueError("This packet already belongs to a rating round")
    all_keys = rows(packet / "answer-key.csv")
    key = [r for r in all_keys if r["arm"] in arms]
    texts = {r["id"]: r for r in rows(packet / "answers.csv")}
    claims, passages = defaultdict(list), defaultdict(list)
    for r in rows(packet / "claims.csv"):
        claims[r["id"]].append(r)
    for r in rows(packet / "contexts.csv"):
        passages[r["id"]].append(r)
    items, asked = {}, {}
    for r in key:
        code = r["id"]
        if r["error"]:
            continue
        numbers = {p["passage_id"]: n for n, p in enumerate(passages[code], 1)}
        mine = sorted(claims[code], key=lambda c: int(c["claim_number"]))
        parts = [
            {
                "text": plain(c["text"]),
                "cited": [numbers[i] for i in c["citations"].split() if i in numbers],
            }
            for c in mine
        ]
        items[code] = {
            "question": plain(texts[code]["question"]),
            # The full text would show the citations, and with them the kind of system.
            "answer": "\n".join(p["text"] for p in parts)
            or plain(texts[code]["answer"]),
            "claims": parts,
            "passages": [
                {
                    "passage": plain(p["passage"]),
                    "where": p["attribution"].split("). ")[0] + "), " + p["anchor"],
                }
                for p in passages[code]
            ],
        }
        asked[code] = r["question_id"]
    rng = random.Random(seed)
    order = []
    for mine in seats(sorted(set(asked.values())), shared, rng):
        codes = sorted(c for c, q in asked.items() if q in mine)
        rng.shuffle(codes)
        order.append(codes)
    target = ratings / "rounds" / name
    target.mkdir(parents=True, exist_ok=False)
    (target / "round.json").write_text(
        json.dumps(
            {"title": title, "seats": order, "items": items},
            indent=2,
            ensure_ascii=False,
        )
    )
    manifest_path.write_text(
        json.dumps({**manifest, "arms": list(arms), "round": name}, indent=2) + "\n"
    )
    (ratings / "active.txt").write_text(name + "\n")
    return {"answers": len(items), "per_dentist": [len(o) for o in order]}


def answer_row(code: str, item: dict, rated: dict, passages: dict | None) -> dict:
    answered = bool(item["claims"])
    return {
        "id": code,
        "question": item["question"],
        "answer": item["answer"],
        "correct": rated["correct"] if answered else "not_applicable",
        "complete": rated["complete"] or "",
        "severity": rated["severity"] or "",
        "certainty_appropriate": rated["certainty_appropriate"] or "",
        "abstention_appropriate": rated["abstention_appropriate"] or "",
        "context_sufficient": (passages or {}).get("sufficient") or "",
        "rationale": rated["note"],
    }


def claim_rows(code: str, item: dict, rated: dict, passages: dict | None) -> list[dict]:
    out = []
    for n, (claim, mark) in enumerate(zip(item["claims"], rated["claims"], strict=True)):
        check = passages["claims"][n] if item["passages"] else None
        out.append(
            {
                "id": code,
                "claim_number": n + 1,
                "text": claim["text"],
                "reference_support": mark["support"],
                "context_support": check["support"] if check else "not_applicable",
                "citation_valid": (check["citation"] or "")
                if check and claim["cited"]
                else "not_applicable",
                "severity": "",
                "rationale": ("UNSURE. " if mark["unsure"] else "") + mark["source"],
            }
        )
    return out


def write(path: Path, table: list[dict]) -> None:
    if not table:
        return

    def cell(value):
        risky = isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@"))
        return "'" + value if risky else value

    with path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(table[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows({k: cell(v) for k, v in r.items()} for r in table)


def merge(sheets: list[dict], columns: tuple[str, ...]) -> tuple[list[dict], list[dict]]:
    """Equal and single ratings are kept. A disagreement stays blank until it is settled."""
    merged, open_ = [], []
    for key in dict.fromkeys(k for s in sheets for k in s):
        found = [s[key] for s in sheets if key in s]
        row = dict(found[0])
        for column in columns:
            values = [r[column] for r in found]
            if len(set(values)) > 1:
                row[column] = ""
                open_.append(
                    {
                        "id": row["id"],
                        "claim_number": row.get("claim_number", ""),
                        "text": row.get("text", row.get("question", "")),
                        "column": column,
                        "dentist_1": values[0],
                        "dentist_2": values[1],
                        "rationale_1": found[0]["rationale"],
                        "rationale_2": found[1]["rationale"],
                    }
                )
        merged.append(row)
    return merged, open_


def references(ratings: Path, people: list[dict], asked: set[str]) -> list[dict]:
    """The decisions on the questions as references.csv, blank where the dentists differ."""
    found: dict[str, list[dict]] = defaultdict(list)
    for person in people:
        path = ratings / "questions" / f"{file_name(person['name'])}.json"
        if path.exists():
            for key, review in json.loads(path.read_text())["reviews"].items():
                if key in asked and review_done(review):
                    found[key].append(review)
    names = {"keep": "keep", "revise": "revise", "remove": "exclude"}
    table = []
    for key in sorted(asked):
        choices = {names[r["decision"]] for r in found[key]}
        # The right action does not matter for a question that is left out.
        actions = {r["action"] or "" for r in found[key]}
        table.append(
            {
                "id": key,
                "keep_revise_exclude": choices.pop() if len(choices) == 1 else "",
                "allowed_action": actions.pop() if len(actions) == 1 else "",
                "reviewers": len(found[key]),
                "rationale": " | ".join(r["note"] for r in found[key] if r["note"]),
            }
        )
    return table


def collect(packet: Path, ratings: Path, name: str) -> dict:
    manifest = json.loads((packet / "manifest.json").read_text())
    if manifest.get("round") != name:
        raise ValueError("The packet and the round do not belong together")
    folder = ratings / "rounds" / name
    data = json.loads((folder / "round.json").read_text())
    os.environ["EVIDENCE_RATINGS_DIR"] = str(ratings)
    people = [p for p in access.people() if p["seat"] is not None]
    if len(people) != SEATS:
        raise ValueError("Both dentists are needed")
    answers, claims = [], []
    for person in sorted(people, key=lambda p: p["seat"]):
        own = file_name(person["name"])
        rated = json.loads((folder / f"{own}.json").read_text())
        a, c = {}, {}
        for code in data["seats"][person["seat"]]:
            item = data["items"][code]
            one, two = rated["answers"].get(code), rated["passages"].get(code)
            if not answer_done(item, one) or not passage_done(item, two):
                raise ValueError(f"{person['name']} has not finished the ratings")
            a[code] = answer_row(code, item, one, two)
            for row in claim_rows(code, item, one, two):
                c[code, row["claim_number"]] = row
        target = packet / f"dentist-{own}"
        target.mkdir(exist_ok=True)
        write(target / "answers.csv", list(a.values()))
        write(target / "claims.csv", list(c.values()))
        answers.append(a)
        claims.append(c)
    rated_folder = packet / "rated"
    rated_folder.mkdir(exist_ok=False)
    merged, open_a = merge(answers, ("correct",))
    merged_claims, open_c = merge(claims, ("reference_support", "context_support"))
    write(rated_folder / "answers.csv", merged)
    write(rated_folder / "claims.csv", merged_claims)
    write(rated_folder / "disagreements.csv", open_a + open_c)
    write(
        rated_folder / "answer-key.csv",
        [r for r in rows(packet / "answer-key.csv") if r["arm"] in manifest["arms"]],
    )
    keys = rows(rated_folder / "answer-key.csv")
    table = references(ratings, people, {r["question_id"] for r in keys})
    if any(r["reviewers"] for r in table):
        write(rated_folder / "references.csv", table)
    for file in ("manifest.json", "coordinator.csv"):
        (rated_folder / file).write_bytes((packet / file).read_bytes())
    return {"answers": len(merged), "disagreements": len(open_a) + len(open_c)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("start", "collect"))
    parser.add_argument("packet", type=Path)
    parser.add_argument("--name", required=True)
    parser.add_argument("--title", default="Answer rating")
    parser.add_argument("--shared", type=int, default=0)
    parser.add_argument("--arms", default="".join(RATED))
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--ratings", type=Path, default=RATINGS)
    args = parser.parse_args()
    if args.action == "start":
        done = start(
            args.packet, args.ratings, args.name, args.title, args.shared, args.arms, args.seed
        )
    else:
        done = collect(args.packet, args.ratings, args.name)
    print(json.dumps(done))
