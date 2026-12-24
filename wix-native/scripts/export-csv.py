#!/usr/bin/env python3
"""Export wix-native/content JSON to Wix CMS import CSV files."""
import csv
import json
from pathlib import Path

KIT = Path(__file__).resolve().parents[1]
CONTENT = KIT / "content"
OUT = KIT / "cms"


def join_lines(value):
    if isinstance(value, list):
        parts = []
        for item in value:
            if isinstance(item, dict):
                parts.append(f"{item.get('title', '')} — {item.get('detail', '')}")
            else:
                parts.append(str(item))
        return "\n".join(parts)
    return "" if value is None else str(value)


def export_services():
    data = json.loads((CONTENT / "services.json").read_text(encoding="utf-8"))
    fields = [
        "slug", "num", "title", "shortTitle", "group", "status", "statusLabel",
        "featured", "sortOrder", "summary", "whatItIs", "whoItIsFor", "problems",
        "deliverables", "process", "outcomes", "limitations", "ctaLabel",
        "seoTitle", "seoDescription",
    ]
    path = OUT / "services.csv"
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        for s in data:
            row = {k: s.get(k, "") for k in fields}
            for key in ("whoItIsFor", "problems", "deliverables", "process", "outcomes", "limitations"):
                row[key] = join_lines(s.get(key, []))
            row["featured"] = "true" if s.get("featured") else "false"
            writer.writerow(row)
    print(f"Wrote {path.relative_to(KIT)} ({len(data)} rows)")


def export_resources():
    data = json.loads((CONTENT / "resources.json").read_text(encoding="utf-8"))
    fields = ["slug", "title", "category", "excerpt", "body", "published"]
    path = OUT / "resources.csv"
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        for r in data:
            row = {k: r.get(k, "") for k in fields}
            row["published"] = "true" if r.get("published") else "false"
            writer.writerow(row)
    print(f"Wrote {path.relative_to(KIT)} ({len(data)} rows)")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    export_services()
    export_resources()
