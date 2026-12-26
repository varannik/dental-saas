"""Check bundled excerpts and offsets against a supplied PMC OAI record."""

import re
import sys
from xml.etree import ElementTree

from evidence.schema import snapshot

root = ElementTree.parse(sys.argv[1])
for element in root.iter():
    element.tag = element.tag.split("}")[-1]
article = root.find(".//article")
if (
    article is None
    or article.findtext(".//article-id[@pub-id-type='doi']")
    != "10.1186/s12903-019-0830-5"
):
    raise SystemExit("Expected Seifo et al. (2019), PMC6626340.")
if (
    article.findtext(".//license/license_ref")
    != "https://creativecommons.org/licenses/by/4.0/"
):
    raise SystemExit("Check current article rights before proceeding.")
for item in snapshot().assertions:
    match = re.fullmatch(r"Abstract / (\w+) / (Par\d+) \[(\d+),(\d+)\)", item.anchor)
    if not match:
        raise SystemExit(f"Missing source coordinates for {item.id}")
    title, paragraph, start, end = match.groups()
    tag = article.find(f".//abstract/sec[title='{title}']/p[@id='{paragraph}']")
    if tag is None or "".join(tag.itertext())[int(start) : int(end)] != item.passage:
        raise SystemExit(f"Source text changed for {item.id}. Review the snapshot.")
    print(f"{item.id} matches {item.anchor}")
