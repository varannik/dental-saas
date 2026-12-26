"""Check the dedicated Python 3.12 environment against the reviewed dependency list."""

import argparse
from importlib.metadata import distributions
from pathlib import Path

from packaging.utils import canonicalize_name

ALLOWED = {
    "MIT",
    "MIT License",
    "BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0",
    "Apache License, Version 2.0",
    "Apache 2.0",
    "LGPL-3.0-only",
    "MPL-2.0 AND MIT",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "Apache-2.0",
    "Apache-2.0 OR BSD-2-Clause",
    "MPL-2.0",
    "PSF-2.0",
}

parser = argparse.ArgumentParser()
parser.add_argument("--research", action="store_true")
profile = "research" if parser.parse_args().research else "dev"
pins = Path(__file__).resolve().parents[1] / f"requirements-{profile}.txt"
expected = {}
for line in pins.read_text().splitlines():
    name, version = line.split("==")
    expected[canonicalize_name(name)] = version

found = {}
for dist in distributions():
    key = canonicalize_name(dist.name)
    if key in ("pip", "dental-evidence"):
        continue
    license_id = dist.metadata.get("License-Expression") or dist.metadata.get("License")
    if (
        key in {"tokenizers", "huggingface-hub"}
        and license_id in (None, "Apache")
        and (
            "License :: OSI Approved :: Apache Software License"
            in dist.metadata.get_all("Classifier", [])
        )
    ):
        license_id = "Apache-2.0"
    if license_id not in ALLOWED:
        raise SystemExit(f"Review the declared license of {dist.name} {dist.version}")
    found[key] = dist.version

if found != expected:
    changed = sorted(
        k for k in found.keys() | expected.keys() if found.get(k) != expected.get(k)
    )
    raise SystemExit(f"Unpinned, missing or unexpected versions: {', '.join(changed)}")
print(f"Verified versions and declared licenses for {len(found)} packages.")
