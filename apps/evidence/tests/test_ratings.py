"""Ratings: one file per dentist, no system versions, and a full way back to the scores."""

import asyncio
import csv
import json
from contextlib import AsyncExitStack, asynccontextmanager
from random import Random

import httpx
import pytest

from evidence import access, api, editor
from evidence.evaluation import EvaluationError, evaluate, load, question_id
from evidence.experiments import DEMO_QUESTION, FixtureAPI, compare
from evidence.pipeline import ServiceError
from evidence.providers import Settings
from evidence.ratings import open_questions, overview
from evidence.schema import snapshot
from scripts.rating import collect, references, seats, start
from scripts.review import answers

PASSAGE = {"anchor": "PMC1/Sec1/p1", "passage": "Text", "where": "Paper, Sec1/p1", "attribution": "Paper"}

KEY, OTHER = "q-0123456789ab", "q-ba9876543210"


@pytest.fixture
def ratings(tmp_path, monkeypatch):
    folder = tmp_path / "ratings"
    folder.mkdir()
    monkeypatch.setenv("EVIDENCE_RATINGS_DIR", str(folder))
    monkeypatch.setenv("EVIDENCE_TOKEN", "local")
    monkeypatch.setenv("EVIDENCE_EDITOR_URL", "http://editor")
    service = editor.create_editor()
    monkeypatch.setattr(api, "editor_client", lambda: client(service))
    return folder


def client(app, **options):
    transport = httpx.ASGITransport(app=app)
    return httpx.AsyncClient(transport=transport, base_url="http://r", **options)


@asynccontextmanager
async def lab():
    """The dashboard with its editor service, and a way to sign in."""
    app = api.create_app(Settings(token="local"), delay=0)
    async with app.router.lifespan_context(app), AsyncExitStack() as stack:

        async def sign_in(code=None):
            page = await stack.enter_async_context(client(app))
            if code:
                reply = await page.post("/evidence/session", json={"code": code})
                assert reply.status_code == 200, reply.text
            return page

        yield sign_in


def add(name, *sections, role="dentist"):
    return access.add_person(access.NewPerson(name=name, role=role, access=sections))


def dentist(name):
    return add(name, "review", "rate")


def everyone():
    return overview(access.people())["dentists"]


async def rate_all(page, support="supported"):
    """Rate everything as one dentist, through both parts."""
    data = (await page.get("/evidence/round")).json()
    for item in data["items"]:
        marks = [{"support": support, "source": "Paper"}] * len(item["claims"])
        body = {"correct": "yes", "abstention_appropriate": "yes", "claims": marks}
        reply = await page.put("/evidence/answers/" + item["id"], json=body)
        assert reply.status_code == 200, reply.text
    data = (await page.post("/evidence/finish", json={"part": 1})).json()
    for item in data["items"]:
        marks = [{"support": "supported"}] * len(item["claims"])
        await page.put("/evidence/passages/" + item["id"], json={"claims": marks})
    return (await page.post("/evidence/finish", json={"part": 2})).json()


def test_each_dentist_sees_and_changes_only_their_own_ratings(ratings):
    first, second = dentist("Dr. Sara Ahmadi"), dentist("Dr. Lee")

    async def exercise():
        async with lab() as sign_in:
            nobody = await sign_in()
            assert (await nobody.get("/evidence/round")).json() == {"detail": "SIGN_IN"}
            wrong = await nobody.post("/evidence/session", json={"code": "guess"})
            assert wrong.status_code == 401
            one = await sign_in(first["code"].upper() + " ")
            two = await sign_in(second["code"])
            data = (await one.get("/evidence/round")).json()
            assert data["tryout"] and data["name"] == "Dr. Sara Ahmadi"
            assert not any("passages" in item for item in data["items"])
            item = next(i for i in data["items"] if len(i["claims"]) == 2)
            path = "/evidence/answers/" + item["id"]
            mark = {"support": "wrong", "source": ""}
            body = {"correct": "no", "claims": [mark, mark]}
            # Kept, but not finished: "wrong" needs a reason.
            reply = (await one.put(path, json=body)).json()
            assert reply["progress"]["answers"] == 0
            body["claims"] = [{**mark, "source": "Table 3"}] * 2
            assert (await one.put(path, json=body)).json()["progress"]["answers"] == 1
            for bad in (
                {**body, "claims": [mark]},
                {**body, "correct": "maybe"},
                {**body, "arm": "D"},
            ):
                assert (await one.put(path, json=bad)).status_code == 422
            assert (await one.put("/evidence/answers/none", json=body)).status_code == 404
            early = await one.post("/evidence/finish", json={"part": 1})
            assert early.json() == {"detail": "RATINGS_MISSING"}
            assert (await two.get("/evidence/round")).json()["answers"] == {}
            assert (await rate_all(one))["part"] == 3
            # The passages were shown, so the first ratings are closed.
            late = await one.put(path, json=body)
            assert late.json() == {"detail": "PART_CLOSED"}

    asyncio.run(exercise())
    folder = ratings / "rounds/tryout"
    assert [p.name for p in folder.iterdir()] == ["dr-sara-ahmadi.json"]
    stored = json.loads((folder / "dr-sara-ahmadi.json").read_text())
    assert stored["dentist"] == "Dr. Sara Ahmadi" and len(stored["answers"]) == 6
    assert [len(p["rows"]) for p in everyone()] == [6, 0]


def test_questions_are_reviewed_by_name_and_hide_the_draft_first(ratings):
    row = {"id": KEY, "question": "Why?", "anchors": ["PMC1/Sec1/p1"]}
    row |= {"reference": "Because.", "decision": None, "proposed": "premise"}
    gone = {**row, "id": OTHER, "decision": "remove"}
    assert open_questions([row, gone], [PASSAGE]) == {"questions": 1}
    with pytest.raises(ServiceError, match="PASSAGE_NOT_FOUND"):
        open_questions([{**row, "anchors": ["PMC9/x"]}], [PASSAGE])
    first, second = dentist("Dr. Lee"), dentist("Dr. Kim")

    async def exercise():
        async with lab() as sign_in:
            one, two = await sign_in(first["code"]), await sign_in(second["code"])
            text = (await one.get("/evidence/review")).text
            assert "Because." not in text and "premise" not in text
            for body in ({"decision": "maybe"}, {"proposed": "x"}):
                assert (await one.put("/evidence/review/" + KEY, json=body)).status_code == 422
            assert (await one.put("/evidence/review/" + OTHER, json={})).status_code == 404
            body = {"decision": "keep", "action": "direct"}
            reply = await one.put("/evidence/review/" + KEY, json=body)
            assert reply.json()["item"]["draft"] == "Because."
            assert not everyone()[0]["reviews"][0]["done"]
            await one.put("/evidence/review/" + KEY, json={**body, "draft_correct": "yes"})
            assert "Because." not in (await two.get("/evidence/review")).text

    asyncio.run(exercise())
    stored = json.loads((ratings / "questions/dr-lee.json").read_text())
    assert stored["dentist"] == "Dr. Lee"
    assert stored["reviews"][KEY]["decision"] == "keep"
    one, two = everyone()
    assert one["reviews"][0]["done"] and two["reviews"] == []
    # Opening the questions again keeps the review.
    open_questions([row], [PASSAGE])
    assert everyone()[0]["reviews"][0]["done"]
    with pytest.raises(ServiceError, match="USER_HAS_RATINGS"):
        access.remove_person("Dr. Lee")


def test_every_route_needs_a_person_with_that_part(ratings):
    """A new route without a check fails here."""
    only = add("Dr. Rate", "rate")
    boss = add("Admin", role="admin")
    open_to = {
        "rate": {"/evidence/round", "/evidence/guidelines", "/evidence/finish"}
        | {"/evidence/answers/{code}", "/evidence/passages/{code}"},
    }
    # An admin can look at these pages, but only work that was given to them is saved.
    personal = {"/evidence/review/{key}", "/evidence/finish"}
    personal |= {"/evidence/answers/{code}", "/evidence/passages/{code}"}
    coded = personal | {"/evidence/review", "/evidence/round", "/evidence/guidelines"}
    coded |= {"/evidence/questions", "/evidence/questions/{key}"}
    coded |= {"/evidence/ratings", "/evidence/question-set"}
    app = api.create_app(Settings(token="local"))
    routes = [
        (method, route.path)
        for route in app.routes
        for method in getattr(route, "methods", None) or ()
        if method != "HEAD" and route.path != "/evidence/session"
    ]
    # Everything else is the page itself.
    outside = {path for _, path in routes if not path.startswith("/evidence/")}
    assert outside == {"/", "/rules", "/healthz"}
    routes = [r for r in routes if r[1] not in outside]
    assert len(routes) > 25

    async def exercise():
        async with lab() as sign_in:
            nobody = await sign_in()
            rater, admin = await sign_in(only["code"]), await sign_in(boss["code"])
            owner = await sign_in("local")
            bearer = {"Authorization": "Bearer local"}
            for method, path in routes:
                url = path.format(key=KEY, code="t-1", source_id="x", name="x")
                assert (await nobody.request(method, url)).status_code == 401, path
                refused = (await rater.request(method, url)).status_code == 403
                assert refused == (path not in open_to["rate"]), path
                refused = (await admin.request(method, url)).status_code == 403
                assert refused == (path in personal), path
                # The token does not replace a personal code.
                for reply in (
                    await owner.request(method, url),
                    await nobody.request(method, url, headers=bearer),
                ):
                    assert (reply.status_code == 403) == (path in coded), path

    asyncio.run(exercise())


def test_without_a_token_nothing_stored_is_open(ratings):
    async def exercise():
        app = api.create_app(Settings())
        async with app.router.lifespan_context(app), client(app) as page:
            assert (await page.get("/evidence/demo")).status_code == 200
            for path in ("users", "ratings", "questions", "round"):
                assert (await page.get("/evidence/" + path)).status_code == 503
        # With a collection, a missing token closes everything.
        app = api.create_app(Settings(), database=True)
        async with client(app) as page:
            assert (await page.get("/evidence/session")).json() == {"signed_in": False}
            assert (await page.get("/evidence/demo")).status_code == 503

    asyncio.run(exercise())


def test_admin_gives_and_takes_access(ratings):
    async def exercise():
        async with lab() as sign_in:
            admin = await sign_in("local")
            who = (await admin.get("/evidence/session")).json()
            assert who["name"] == "Owner" and not who["code_entered"]
            body = {"name": "Dr. Lee", "role": "dentist", "access": ["review", "rate"]}
            added = (await admin.post("/evidence/users", json=body)).json()
            page = await sign_in(added["code"])
            assert (await page.get("/evidence/round")).status_code == 200
            assert (await page.get("/evidence/demo")).status_code == 403
            path = "/evidence/users/Dr.%20Lee"
            for bad in ({"role": "owner"}, {"role": "dentist", "access": ["users"]}):
                assert (await admin.put(path, json=bad)).status_code == 422
            change = {"role": "dentist", "access": ["demo"]}
            assert (await page.put(path, json=change)).status_code == 403
            assert (await admin.put(path, json=change)).status_code == 200
            # Access changes at once, without signing in again.
            assert (await page.get("/evidence/demo")).status_code == 200
            assert (await page.get("/evidence/round")).status_code == 403
            listed = (await admin.get("/evidence/users")).text
            assert added["code"] not in listed and "hash" not in listed
            fresh = (await admin.post(path + "/code")).json()["code"]
            assert (await page.get("/evidence/demo")).status_code == 401
            page = await sign_in(fresh)
            assert (await admin.delete(path)).status_code == 200
            assert (await page.get("/evidence/demo")).status_code == 401
            await admin.delete("/evidence/session")
            assert (await admin.get("/evidence/users")).status_code == 401

    asyncio.run(exercise())
    assert json.loads((ratings / "users.json").read_text()) == []


def test_admin_sees_the_dentist_pages_as_a_preview(ratings, monkeypatch):
    row = {"id": KEY, "question": "Why?", "anchors": [], "reference": "Because."}
    open_questions([{**row, "decision": None}], [])
    boss = add("Admin", role="admin")

    async def exercise():
        async with lab() as sign_in:
            admin = await sign_in(boss["code"])
            data = (await admin.get("/evidence/round")).json()
            assert data["preview"] and data["part"] == 1
            assert not any("passages" in item for item in data["items"])
            data = (await admin.get("/evidence/round?part=2")).json()
            assert data["part"] == 2 and "passages" in data["items"][0]
            assert (await admin.get("/evidence/review")).json()["preview"]
            access.change_access("Admin", access.Access(role="admin", access=("rate",)))
            # With a place of their own, a part cannot be skipped any more.
            data = (await admin.get("/evidence/round?part=2")).json()
            assert not data["preview"] and data["part"] == 1
            # The code must be entered again after some hours. The rest stays open.
            later = access.time.time() + access.CODE_HOURS * 3600 + 5
            monkeypatch.setattr(access.time, "time", lambda: later)
            assert (await admin.get("/evidence/users")).status_code == 200
            for path in ("round", "review", "questions", "ratings"):
                reply = await admin.get("/evidence/" + path)
                assert reply.json() == {"detail": "CODE_NEEDED"}

    asyncio.run(exercise())
    assert not (ratings / "rounds").exists()


def test_session_cookie_cannot_be_forged_or_kept(ratings, monkeypatch):
    person = dentist("دکتر رضایی")
    record = access.people()[0]
    good, seconds = access.session(record, "local")
    name, entered, sign = good.split(".")
    assert access.signed_in(good, "local") == {**record, "entered": int(entered)}
    owner = access.session(access.OWNER, "local")[0].split(".")
    for bad in (
        f"{name}.{int(entered) + 1}.{sign}",
        f"{name}.{entered}.",
        f".{owner[1]}.{sign}",
        f"{name}.{owner[1]}.{owner[2]}",
        "x.y.z",
        "é.1.1",
        "..",
    ):
        assert access.signed_in(bad, "local") is None
    assert access.signed_in(good, "other token") is None
    monkeypatch.setattr(access.time, "time", lambda: int(entered) + seconds + 1)
    assert access.signed_in(good, "local") is None
    monkeypatch.undo()
    assert len(person["code"]) == 12


def test_sign_in_is_protected_from_other_websites(ratings, monkeypatch):
    person = dentist("Dr. Lee")

    async def exercise():
        async with lab() as sign_in:
            page = await sign_in()
            body = {"code": person["code"]}
            reply = await page.post("/evidence/session", json=body)
            cookie = reply.headers["set-cookie"].lower()
            assert "httponly" in cookie and "samesite=strict" in cookie
            assert "secure" not in cookie and person["code"] not in cookie
            for origin, code in (("http://r", 409), ("http://r:81", 403), ("null", 403)):
                sent = await page.post(
                    "/evidence/finish", json={"part": 1}, headers={"Origin": origin}
                )
                assert sent.status_code == code
            monkeypatch.setenv("EVIDENCE_PUBLIC_URL", "https://lab.example.com")
            reply = await page.post("/evidence/session", json=body)
            assert "secure" in reply.headers["set-cookie"].lower()

    asyncio.run(exercise())


def test_earlier_dentists_keep_their_code_and_place(ratings):
    old = [{"name": "Dr. Old", "code": "abcdefghjkmn", "seat": 0}]
    (ratings / "dentists.json").write_text(json.dumps(old))

    async def exercise():
        async with lab() as sign_in:
            page = await sign_in("abcdefghjkmn")
            assert (await page.get("/evidence/round")).json()["name"] == "Dr. Old"
            await (await sign_in("local")).post(
                "/evidence/users", json={"name": "Dr. New", "role": "dentist"}
            )
            assert (await page.get("/evidence/round")).status_code == 200

    asyncio.run(exercise())
    assert [p["name"] for p in access.people()] == ["Dr. Old", "Dr. New"]
    assert json.loads((ratings / "dentists.json").read_text()) == old


def test_names_are_unique_and_there_are_two_places_for_rating(ratings):
    dentist("Dr. Lee")
    with pytest.raises(ServiceError, match="USER_EXISTS"):
        add("dr lee")
    dentist("دکتر رضایی")
    with pytest.raises(ServiceError, match="RATERS_COMPLETE"):
        dentist("Third")
    add("Third", "review")
    nothing = access.Access(role="dentist")
    folder = ratings / "rounds/tryout"
    folder.mkdir(parents=True)
    (folder / "dr-lee.json").write_text("{}")
    # A try-out does not hold the place. A real round does.
    access.change_access("Dr. Lee", nothing)
    access.change_access("Third", access.Access(role="dentist", access=("rate",)))
    assert [p["seat"] for p in access.people()] == [None, 1, 0]
    folder.rename(ratings / "rounds/final")
    (ratings / "rounds/final/dr-lee.json").rename(ratings / "rounds/final/third.json")
    access.change_access("Third", nothing)
    assert access.people()[2]["seat"] == 0
    with pytest.raises(ServiceError, match="USER_HAS_RATINGS"):
        access.remove_person("Third")
    access.remove_person("Dr. Lee")


def test_editor_needs_the_token_for_people(ratings):
    async def exercise():
        async with client(editor.create_editor()) as page:
            for method, path in (
                ("POST", "users"),
                ("PUT", "users/x"),
                ("POST", "users/x/code"),
                ("DELETE", "users/x"),
                ("PUT", "answers/t-1"),
                ("PUT", "passages/t-1"),
                ("PUT", "review/" + KEY),
                ("POST", "finish"),
                ("POST", "question-set"),
            ):
                assert (await page.request(method, "/" + path)).status_code == 401

    asyncio.run(exercise())


def test_lab_files_are_checked_for_updates(ratings):
    async def exercise():
        async with lab() as sign_in:
            page = await sign_in()
            for path in ("/", "/static/lab.js", "/rules"):
                reply = await page.get(path)
                assert reply.headers["cache-control"] == "no-cache"
            reply = await page.get("/evidence/session")
            assert reply.headers["cache-control"] == "no-store"

    asyncio.run(exercise())


def test_question_decisions_become_references(ratings):
    (ratings / "questions").mkdir()
    done = {"decision": "keep", "action": "abstain", "draft_correct": "yes"}
    done |= {"correction": "", "note": ""}
    other = {**done, "action": "direct"}
    people = [{"name": "A B"}, {"name": "C D"}]
    for name, reviews in (("a-b", {"q": done, "r": done}), ("c-d", {"q": done, "r": other})):
        path = ratings / "questions" / f"{name}.json"
        path.write_text(json.dumps({"reviews": reviews}))
    table = {r["id"]: r for r in references(ratings, people, {"q", "r", "s"})}
    assert table["q"]["keep_revise_exclude"] == "keep"
    assert table["q"]["allowed_action"] == "abstain"
    assert table["r"]["allowed_action"] == "" == table["s"]["keep_revise_exclude"]


def test_questions_are_shared_or_divided_evenly():
    names = [f"q-{n}" for n in range(150)]
    one, two = seats(names, 50, Random(4))
    assert len(one) == len(two) == 100 and len(one & two) == 50
    assert one | two == set(names)


def test_ratings_of_four_versions_reach_the_scores(ratings, tmp_path):
    data = snapshot(demo=True)
    report = asyncio.run(compare(DEMO_QUESTION, data, FixtureAPI()))
    path = tmp_path / "report.json"
    path.write_text(json.dumps(report))
    packet = tmp_path / "packet"
    packet.mkdir()
    key = question_id(DEMO_QUESTION)
    bank = [{"question": DEMO_QUESTION, "id": key}]
    answers(packet, [path], bank, data.digest, Random(1))
    (packet / "manifest.json").write_text(json.dumps({"snapshot_hash": data.digest}))
    (packet / "coordinator.csv").write_text(f"id,family\n{key},demo\n")
    with pytest.raises(ValueError, match="declared tests"):
        start(packet, ratings, "pilot", "Pilot", 1, "LD", 3)
    done = start(packet, ratings, "pilot", "Pilot", 1, "LTAD", 3)
    assert done == {"answers": 4, "per_dentist": [4, 4]}
    text = (ratings / "rounds/pilot/round.json").read_text()
    blinded = json.loads(text)
    for word in ('"arm"', "tier", "profile", "confidence", "[e1]"):
        assert word not in text
    assert set(blinded) == {"title", "seats", "items"}
    people = [dentist("Dr. Lee"), dentist("Dr. Kim")]
    with pytest.raises((ValueError, FileNotFoundError)):
        collect(packet, ratings, "pilot")

    async def exercise():
        async with lab() as sign_in:
            for person, support in zip(people, ("supported", "unsupported"), strict=True):
                page = await sign_in(person["code"])
                assert not (await page.get("/evidence/round")).json()["tryout"]
                assert (await rate_all(page, support))["part"] == 3

    asyncio.run(exercise())
    result = collect(packet, ratings, "pilot")
    assert result["answers"] == 4 and result["disagreements"] > 0
    assert (packet / "dentist-dr-lee/claims.csv").exists()
    folder = packet / "rated"
    (folder / "references.csv").write_text(
        f"id,keep_revise_exclude,allowed_action\n{key},keep,direct\n"
    )
    # An open disagreement cannot slip into the results.
    with pytest.raises(EvaluationError, match="reference_support is blank"):
        load(folder, [path])
    with (folder / "claims.csv").open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    with (folder / "claims.csv").open("w", encoding="utf8", newline="") as f:
        writer = csv.DictWriter(f, list(rows[0]))
        writer.writeheader()
        writer.writerows({**r, "reference_support": "unsupported"} for r in rows)
    units, _, info = load(folder, [path])
    assert info["rated_arms"] == list("LTAD")
    assert [len(units[a]) for a in "LTABCD"] == [1, 1, 1, 0, 0, 1]
    assert units["L"][key].counts["hallucination_answers"] == (True, 1)
    scores = evaluate(folder, [path], seed=1, count=50)
    tested = [r for r in scores["comparisons"] if r["p_value"] is not None]
    assert {(r["first"], r["second"]) for r in tested} == {("D", b) for b in "LTA"}
