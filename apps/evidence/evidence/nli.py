"""Score English source spans offline. The question and answer providers are independent."""

import json
from itertools import combinations
from pathlib import Path

from .corpus import ROOT, download, file_hash
from .schema import Assertion, Direction, Inference

REVISION = "72a1ce83a0144efaf828b3c3844320a61197a53d"
MODEL = f"Xenova/DeBERTa-v3-base-mnli-fever-anli@{REVISION}/onnx/model_fp16.onnx"
FILES = {
    "config.json": "4a5f8b1df58dba69e3588255c297e6ad1a70dc8b6312990959f3a3032c892738",
    "tokenizer.json": "a86f883318afa11c8c10466f1bf4efaeb6ded28a52cbe57217a8fa0d0a2a87df",
    "onnx/model_fp16.onnx": "fc9f40dc419fd289e1ae266ca38e52cbd683defe55387e4aa76b66a1e4d985fb",
}
THRESHOLD = 0.80


def fetch_nli() -> None:
    for name, expected in FILES.items():
        download(
            f"https://huggingface.co/Xenova/DeBERTa-v3-base-mnli-fever-anli/resolve/{REVISION}/{name}",
            ROOT / "nli" / Path(name).name,
            expected,
        )


class Classifier:
    def __init__(self, directory: Path = ROOT / "nli"):
        import onnxruntime as ort  # type: ignore[import-untyped]
        from tokenizers import Tokenizer  # type: ignore[import-untyped]

        for key, expected in FILES.items():
            if file_hash(directory / Path(key).name) != expected:
                raise ValueError("Unexpected inference asset")
        labels = json.loads((directory / "config.json").read_text())["id2label"]
        if labels != {"0": "entailment", "1": "neutral", "2": "contradiction"}:
            raise ValueError("Unexpected label order")
        self.tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        self.tokenizer.no_truncation()
        self.tokenizer.no_padding()
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.log_severity_level = 3
        self.session = ort.InferenceSession(
            str(directory / "model_fp16.onnx"), opts, providers=["CPUExecutionProvider"]
        )

    def score(self, premise: str, hypothesis: str) -> Direction:
        import numpy as np

        ids = np.array([self.tokenizer.encode(premise, hypothesis).ids], dtype=np.int64)
        if ids.shape[1] > 512:
            raise ValueError(
                "Pair exceeds 512 tokens. Review the source spans before indexing."
            )
        values = self.session.run(
            None, {"input_ids": ids, "attention_mask": np.ones_like(ids)}
        )[0][0].astype(np.float64)
        if values.shape != (3,) or not np.all(np.isfinite(values)):
            raise ValueError("Invalid inference logits")
        p = np.exp(values - values.max())
        p /= p.sum()
        return Direction(
            entailment=float(p[0]), neutral=float(p[1]), contradiction=float(p[2])
        )


def compile_pairs(
    edges: tuple[Assertion, ...],
    spans: dict[str, tuple[int, int]],
    classifier: Classifier,
) -> tuple[Inference, ...]:
    result = []
    for a, b in combinations(sorted(edges, key=lambda e: e.id), 2):
        if not a.needs_inference(b):
            continue
        # Never infer from documents outside the exact passage selected for this edge.
        for entry in (a, b):
            span = spans.get(entry.id)
            if (
                not span
                or len(span) != 2
                or not 0 <= span[0] < span[1] <= len(entry.passage)
            ):
                raise ValueError(f"Missing or invalid statement offsets for {entry.id}")
        left, right = spans[a.id], spans[b.id]
        x, y = a.passage[slice(*left)], b.passage[slice(*right)]
        result.append(
            Inference(
                left=a.id,
                right=b.id,
                left_span=left,
                right_span=right,
                forward=classifier.score(x, y),
                reverse=classifier.score(y, x),
            )
        )
    return tuple(result)
