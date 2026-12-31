"""The calculation page must show what the pipeline does, not a second version of it."""

import asyncio
from types import SimpleNamespace

from evidence.experiments import DEMO_QUESTION, FixtureAPI, compare
from evidence.explain import explain
from evidence.pipeline import Retrieval, retrieve
from evidence.schema import Passage, snapshot


class Index:
    corpus = snapshot(demo=True)

    def matches(self, question):
        return [a for a in self.corpus.assertions if a.slot.population == "adult"]

    def search(self, question):
        return [
            SimpleNamespace(passage=a, lexical=n, dense=None, score=0.5)
            for n, a in enumerate(self.corpus.assertions, 1)
        ]

    def retrieve(self, question, analysis):
        text = retrieve(question, analysis, self.corpus, "T")
        return Retrieval(
            text,
            retrieve(question, analysis, self.corpus, "A"),
            tuple(
                Passage(**a.model_dump(include=set(Passage.model_fields)))
                for a in self.corpus.assertions
                if a.id in text
            ),
        )


def test_same_numbers_and_decisions_as_the_experiment():
    shown = explain(Index(), DEMO_QUESTION)
    report = asyncio.run(compare(DEMO_QUESTION, Index.corpus, FixtureAPI()))
    for arm, result in zip(shown["arms"], report["results"], strict=True):
        assert arm["arm"] == result["arm"]
        assert (arm["tier"], arm["reason"]) == (result["policy_tier"], result["reason"])
        assert arm["confidence"] == result["confidence"]
        if arm["arm"] in "ABCD":
            assert arm["candidates"] == result["candidates"]
    assert shown["ranks"]["e1"]["keyword"] == 1


def test_question_without_a_known_relation_uses_the_text():
    index = Index()
    index.matches = lambda question: []
    shown = explain(index, DEMO_QUESTION)
    assert shown["slots"] == [] and shown["matched_slots"] == 0
    tiers = {a["arm"]: a["tier"] for a in shown["arms"]}
    assert tiers == dict.fromkeys("LTAB", "unrestricted") | dict.fromkeys("CD", "abstain")
    assert all(a["candidates"] for a in shown["arms"] if a["arm"] != "L")
