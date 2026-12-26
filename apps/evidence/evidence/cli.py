"""Offline example, research indexing, API comparisons and supervised calibration."""

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

from .calibration import Example, configured_calibration, train
from .experiments import DEMO_QUESTION, FixtureAPI, compare, development_rows
from .pipeline import ServiceError
from .providers import Providers, Settings, http_client
from .runtime import ask_question, open_index
from .schema import Question, snapshot


async def execute(args: argparse.Namespace) -> dict:
    if args.command == "demo":
        return await compare(DEMO_QUESTION, snapshot(demo=True), FixtureAPI())
    if args.command == "index":
        from .index import build_index

        return build_index()
    if args.command == "calibrate":
        rows = [
            Example.model_validate_json(line)
            for line in args.labels.read_bytes().splitlines()
            if line.strip()
        ]
        fit, report = train(rows, args.low, args.high)
        with args.output.open("x") as target:
            target.write(fit.model_dump_json(indent=2) + "\n")
        return report
    if args.command == "probe":
        from .index import ResearchIndex, probe

        index = ResearchIndex()
        try:
            return probe(index)
        finally:
            index.close()
    if args.snapshot and os.getenv("EVIDENCE_SNAPSHOT"):
        raise ServiceError("CHOOSE_ONE_CORPUS")
    question = Question(question=sys.stdin.read(2001)).question
    active = open_index() if os.getenv("EVIDENCE_SNAPSHOT") else None
    try:
        corpus = active.corpus if active else snapshot(args.snapshot)
        calibration = configured_calibration()
        async with http_client() as client:
            api = Providers(Settings.from_env(), client)
            if args.command == "compare":
                result = await compare(
                    question, corpus, api, index=active, calibration=calibration
                )
                if args.family and not result["counts"]["failed"]:
                    result["development_rows"] = development_rows(result, args.family)
                return result
            return (
                await ask_question(question, corpus, api, active, calibration)
            ).model_dump(mode="json")
    finally:
        if active:
            active.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser(
        "demo", help="one fictional fixture across all six arms, offline"
    )
    commands.add_parser("index", help="build the research collection and graph")
    commands.add_parser(
        "probe", help="measure retrieval on ten fixed development questions"
    )
    calibrate = commands.add_parser("calibrate", help="fit labelled development pairs")
    calibrate.add_argument("labels", type=Path)
    calibrate.add_argument("--output", type=Path, required=True)
    for level in ("low", "high"):
        calibrate.add_argument("--" + level, type=float, required=True)
    for name, help_text in (("ask", "D only"), ("compare", "all six arms")):
        cmd = commands.add_parser(
            name, help=f"read a question from stdin, call the text API ({help_text})"
        )
        cmd.add_argument("--snapshot", type=Path, help="reviewed snapshot JSON")
        if name == "compare":
            cmd.add_argument(
                "--family",
                help="emit unlabelled development rows for this question family",
            )
    try:
        result = asyncio.run(execute(parser.parse_args()))
    except ServiceError as exc:
        parser.exit(1, f"{exc.code}\n")
    except (OSError, ValueError):
        parser.exit(
            1,
            "Invalid input, changed corpus assets, or unavailable file. Check command settings.\n",
        )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if result.get("counts", {}).get("failed"):
        sys.exit(1)


if __name__ == "__main__":
    main()
