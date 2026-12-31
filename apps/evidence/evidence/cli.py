"""Offline example, research indexing, API comparisons, calibration and evaluation."""

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

from .calibration import Example, configured_calibration, train
from .evaluation import EvaluationError, agreement, evaluate, save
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
    if args.command == "guidelines":
        from .guidelines import load_guidelines

        return load_guidelines(args.sheet)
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
    if args.command == "evaluate":
        result = evaluate(args.folder, args.reports, args.seed)
        save(result, args.output)
        return {k: result[k] for k in ("questions", "families", "attempts", "warnings")}
    if args.command == "agreement":
        return agreement(args.first, args.second, args.seed)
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
    guidelines = commands.add_parser(
        "guidelines",
        help="replace the collection by seven guidelines with draft relations",
    )
    guidelines.add_argument(
        "--sheet", type=Path, help="also write the form for checking the drafts"
    )
    commands.add_parser(
        "probe", help="measure retrieval on ten fixed development questions"
    )
    calibrate = commands.add_parser("calibrate", help="fit labelled development pairs")
    calibrate.add_argument("labels", type=Path)
    calibrate.add_argument("--output", type=Path, required=True)
    for level in ("low", "high"):
        calibrate.add_argument("--" + level, type=float, required=True)
    evaluation = commands.add_parser(
        "evaluate", help="compute the thesis metrics from adjudicated ratings"
    )
    evaluation.add_argument("folder", type=Path)
    evaluation.add_argument("--reports", type=Path, nargs="+", required=True)
    evaluation.add_argument("--output", type=Path, required=True)
    raters = commands.add_parser(
        "agreement", help="compare two raters' copies of one sheet"
    )
    raters.add_argument("first", type=Path)
    raters.add_argument("second", type=Path)
    for cmd in (evaluation, raters):
        cmd.add_argument("--seed", type=int, required=True)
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
    except EvaluationError as exc:
        parser.exit(1, f"{exc}\n")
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
