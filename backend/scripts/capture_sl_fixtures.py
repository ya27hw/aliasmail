from __future__ import annotations

import argparse
import getpass
import json
import re
from pathlib import Path

import httpx

OUT = Path(__file__).resolve().parents[1] / "tests" / "fixtures"
EMAIL_RE = re.compile(r"[\w.+-]+@[\w.-]+\.\w+")


def scrub(data, key: str) -> str:
    text = json.dumps(data, indent=2, ensure_ascii=False)
    text = text.replace(key, "<API_KEY>")
    return EMAIL_RE.sub("redacted@example.test", text)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="https://app.simplelogin.io")
    args = parser.parse_args()
    key = getpass.getpass("SimpleLogin API key (hidden): ").strip()
    if not key:
        raise SystemExit("no key entered")

    with httpx.Client(base_url=args.base_url.rstrip("/"),
                      headers={"Authentication": key}, timeout=20) as http:
        def get(path, params=None):
            resp = http.get(path, params=params)
            resp.raise_for_status()
            return resp.json()

        results = {
            "user_info.json": get("/api/user_info"),
            "aliases_page0.json": get("/api/v2/aliases", {"page_id": "0"}),
        }
        aliases = results["aliases_page0.json"].get("aliases", [])
        if aliases:
            results["contacts_page0.json"] = get(
                f"/api/aliases/{aliases[0]['id']}/contacts", {"page_id": "0"})

    scrubbed = {name: scrub(data, key) for name, data in results.items()}
    if any(key in text for text in scrubbed.values()):
        raise SystemExit("the key appeared in a response; nothing was written. Check the response format before continuing.")
    OUT.mkdir(parents=True, exist_ok=True)
    for name, text in scrubbed.items():
        (OUT / name).write_text(text, encoding="utf-8")
    print(f"Wrote {len(scrubbed)} fixture files to {OUT}")
    print("Key found in any file: False")


if __name__ == "__main__":
    main()
