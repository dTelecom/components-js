"""Escalate reviewed CVEs in CISA's Known Exploited Vulnerabilities catalog."""
import json
import re
import subprocess
import sys

URL = "https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json"


def check(aliases, catalog):
    entries = catalog["vulnerabilities"]
    known = {entry["cveID"] for entry in entries}
    if not known or len(known) != len(entries) or len(known) != catalog["count"]:
        raise ValueError("Incomplete CISA catalog")
    hits = sorted(known.intersection(aliases))
    if hits:
        raise SystemExit("Urgent review required for known exploitation of " + ", ".join(hits))
    print(f"Checked {len(aliases)} CVEs against CISA KEV {catalog['dateReleased']}")


if __name__ == "__main__":
    aliases = set(re.findall(r"\bCVE-\d{4}-\d{4,}\b", sys.stdin.read()))
    if aliases:
        raw = subprocess.check_output(["curl", "-qfsS", "--retry", "2", "--max-time", "30", URL])
        check(aliases, json.loads(raw))
