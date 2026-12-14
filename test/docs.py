"""Check the repository's relative Markdown links and simple section anchors."""
from pathlib import Path
import re

pages = [
    Path("README.md"),
    Path("SPECIFICATION.md"),
    Path("demo/README.md"),
    Path("conformance/README.md"),
    Path("ROADMAP.md"),
    Path("CONTRIBUTING.md"),
    Path("SECURITY.md"),
    Path("CHANGELOG.md"),
    *Path("docs").glob("*.md"),
    *Path("exercises").rglob("README.md"),
]
errors = []
links = 0
for page in pages:
    for url in re.findall(r"\]\(([^)\s]+)\)", page.read_text(encoding="utf-8")):
        if "://" in url:
            continue
        links += 1
        path, _, anchor = url.partition("#")
        target = page.parent / path if path else page
        if not target.is_file():
            errors.append(f"{page} links to missing {url}")
        elif anchor:
            headings = re.findall(r"^#+ (.+)$", target.read_text(encoding="utf-8"), re.MULTILINE)
            if anchor not in {re.sub(r"[^\w -]", "", h.lower()).replace(" ", "-") for h in headings}:
                errors.append(f"{page} links to missing section {url}")
if errors:
    raise SystemExit("\n".join(errors))
print(f"Checked {links} local links across {len(pages)} documents")
