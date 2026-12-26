"""The small fixtures require no database packages. A configured index must be available."""

import asyncio
from typing import Protocol

from .calibration import Calibration
from .pipeline import Result, Retrieval, TextAPI, run
from .schema import Analysis, Snapshot


class Index(Protocol):
    corpus: Snapshot
    count: int

    def retrieve(self, question: str, analysis: Analysis) -> Retrieval: ...
    def close(self) -> None: ...
    def inspect(self, question: str) -> dict: ...


def open_index() -> Index:
    from .index import ResearchIndex

    return ResearchIndex()


async def prepare(question: str, corpus: Snapshot, api: TextAPI, index: Index | None):
    analysis = await api.analyze(question, corpus.vocabulary())
    plan = (
        await asyncio.to_thread(index.retrieve, question, analysis) if index else None
    )
    return analysis, plan


async def ask_question(
    question: str,
    corpus: Snapshot,
    api: TextAPI,
    index: Index | None,
    calibration: Calibration | None,
) -> Result:
    analysis, plan = await prepare(question, corpus, api, index)
    return await run(
        question, analysis, corpus, api, retrieval=plan, calibration=calibration
    )
