"""Development-only stress check on isolated fictional methods statements."""

import json
from collections import Counter

from review import BANK

from evidence.nli import MODEL, THRESHOLD, Classifier, compile_pairs
from evidence.pipeline import compare
from evidence.schema import snapshot


def main() -> None:
    classifier = Classifier()
    first, second, _ = snapshot(demo=True).assertions
    rows = []
    for line in BANK.read_text().splitlines():
        item = json.loads(line)
        if "fictional_pair" not in item:
            continue
        x, y = item["fictional_pair"]
        # Hold the annotations equal to test the model without a polarity shortcut.
        a = first.model_copy(update={"passage": x})
        b = first.model_copy(
            update={"passage": y, "id": second.id, "source_id": second.source_id}
        )
        (pair,) = compile_pairs(
            (a, b), {a.id: (0, len(x)), b.id: (0, len(y))}, classifier
        )
        rows.append(
            {
                "family": item["family"],
                "label": compare(a, b, pair).label,
                "forward": pair.forward.model_dump(),
                "reverse": pair.reverse.model_dump(),
            }
        )
    print(
        json.dumps(
            {
                "fictional": True,
                "model": MODEL,
                "threshold": THRESHOLD,
                "counts": Counter(r["label"] for r in rows),
                "rows": rows,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
