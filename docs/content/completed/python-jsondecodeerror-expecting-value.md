---
title: "Fix Python JSONDecodeError: Expecting Value"
description: "Fix Python json.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0). Diagnose empty responses, HTML error pages, BOMs, and invalid JSON fast."
category: errors
priority: 15
updated: "2026-12-16"
---

`json.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0)` means Python's JSON decoder inspected the very first character of your input and did not find the start of any valid JSON value (`{`, `[`, `"`, a number, `true`, `false`, or `null`). In almost every case, the input is empty, an HTML error page, a file with a UTF-8 byte-order mark (BOM), or non-JSON text such as a Python `dict` representation.

> **Fix broken JSON in 1 click:** Paste the raw payload into the [JSON Validator](/) to pinpoint the exact character causing the failure, inspect a plain-English explanation in [JSON Error Analyzer](/json-error-analyzer), or auto-clean common syntax errors with [JSON Repair](/json-repair).

## Diagnose `char 0` in 10 Seconds

Inspect the exact string Python received with `repr()`, which exposes empty strings, hidden BOM characters, and leading HTML tags:

```python
print("type:", type(raw), "len:", len(raw), "preview:", repr(raw[:80]))
```

Match `repr(raw[:80])` to the cause:

| Preview at `char 0` | Root Cause | First Fix |
|---|---|---|
| `''` or `'   \n'` | Empty string, empty file, HTTP `204`, or exhausted file pointer | Guard empty input; call `f.seek(0)` before re-reading |
| `'<!DOCTYPE html'` or `'<html>'` | HTTP `404`, `500`, `502`, rate-limit, or login redirect page | Check `response.status_code` and `Content-Type` |
| `'\ufeff{'` or `'ï»¿{'` | UTF-8 BOM from Excel, PowerShell, or Windows editors | Decode using `encoding="utf-8-sig"` |
| `"{'id': 1}"` or `"'ok'"` | Single quotes or Python `str(dict)` output | Serialize with `json.dumps()` at the producer |
| `'[1, 2, ]'` or `'{"a": }'` | Trailing comma (Python ≤ 3.12) or missing value | Remove trailing commas or run [JSON Repair](/json-repair) |
| `'Unauthorized'` | Plain-text API error body | Log `status_code` and fix auth/request parameters |

## Top 6 Causes of `JSONDecodeError: Expecting value`

### 1. Empty String, Empty File, or Exhausted File Handle

An empty string is not valid JSON. Calling `json.loads("")` or `json.load()` on an empty file raises `Expecting value: line 1 column 1 (char 0)`. The same error hits if you call `f.read()` to inspect a file and then call `json.load(f)` without rewinding—the file cursor is already at EOF:

```python
import json

# Bad: f.read() exhausts the file handle before json.load(f) runs
with open("config.json", encoding="utf-8") as f:
    preview = f.read()
    config = json.load(f)  # JSONDecodeError: Expecting value: line 1 column 1 (char 0)
```

Read once, verify the text is non-empty, and parse the string directly:

```python
import json
from pathlib import Path

# Fixed: read once and guard against empty files
text = Path("config.json").read_text(encoding="utf-8").strip()
if not text:
    raise ValueError("config.json is empty")

config = json.loads(text)
```

When another process writes the file concurrently, write to a temp file and swap it atomically with `os.replace()` so readers never observe a zero-byte file.

### 2. HTTP 204, 404, or 500 Returning HTML or an Empty Body

Calling `response.json()` blindly fails whenever a server returns `204 No Content`, an HTML `404`/`500`/`502` error page, a CDN challenge, or a redirect to a login screen. Because `<` is not a valid JSON value, parsing fails right at `char 0`.

```python
import requests

# Bad: calls .json() without checking HTTP status or Content-Type
response = requests.get("https://api.example.com/v1/orders/42", timeout=10)
order = response.json()
```

Verify the status code, handle `204`, and check `Content-Type` before decoding:

```python
import requests

# Fixed: validate status, empty body, and Content-Type first
response = requests.get("https://api.example.com/v1/orders/42", timeout=10)
response.raise_for_status()

if response.status_code == 204 or not response.text.strip():
    order = None
elif "json" not in response.headers.get("Content-Type", "").lower():
    raise ValueError(f"Non-JSON response: {response.text[:120]!r}")
else:
    order = response.json()
```

### 3. UTF-8 Byte-Order Mark (BOM) at Position 0

Files exported from Excel, Windows Notepad, or PowerShell often start with the 3-byte UTF-8 BOM (`0xEF 0xBB 0xBF`, or `\ufeff`). When decoded as `iso-8859-1` (a fallback when an HTTP response omits `charset=utf-8`), those bytes turn into `'ï»¿{'`, triggering `Expecting value: line 1 column 1 (char 0)`. Under plain `utf-8`, Python reports `Unexpected UTF-8 BOM (decode using utf-8-sig)`.

```python
import json

# Bad: plain utf-8 keeps a leading \ufeff BOM
with open("export.json", encoding="utf-8") as f:
    data = json.load(f)

# Fixed: utf-8-sig strips an optional BOM and works on normal UTF-8 too
with open("export.json", encoding="utf-8-sig") as f:
    data = json.load(f)
```

For raw HTTP bytes that may include a BOM, decode with `json.loads(response.content.decode("utf-8-sig"))`.

### 4. Single Quotes or Python `dict` `repr()` Instead of JSON

Converting a Python dictionary with `str(data)` produces single quotes and Python keywords (`True`, `False`, `None`) instead of RFC 8259 JSON (`true`, `false`, `null`). Top-level single-quoted strings (`"'hello'"`) or `True`/`None` raise `Expecting value: line 1 column 1 (char 0)`, while single-quoted dicts (`"{'a': 1}"`) fail at column 2.

```python
import json

payload = {"user": "Ada", "active": True, "notes": None}

# Bad: str(payload) writes Python literal syntax, not JSON
broken = str(payload)

# Fixed: always serialize with json.dumps()
valid_json = json.dumps(payload)
parsed = json.loads(valid_json)
```

To migrate trusted legacy files that were written with `str(dict)`, parse them once with `ast.literal_eval()` and re-save with `json.dumps()`. Never use `eval()`, and never use `ast.literal_eval()` on untrusted input.

### 5. Trailing Commas, Comments, or Missing Values

`Expecting value` also fires mid-document whenever the decoder expects a value after a comma or colon and hits `]`, `}`, or a comment. Python 3.12 and earlier raise `Expecting value` on trailing array commas (`[1, 2, ]`), while Python 3.13+ reports `Illegal trailing comma before end of array`.

```python
import json

# Bad: trailing comma and empty value
# json.loads("[1, 2, 3, ]")
# json.loads('{"status": }')

# Fixed: remove trailing commas and supply explicit JSON values
good_array = json.loads("[1, 2, 3]")
good_object = json.loads('{"status": null}')
```

Convert commented config files with [JSONC to JSON](/jsonc-to-json), or paste broken snippets into [JSON Repair](/json-repair) to clean up syntax automatically.

### 6. Calling `requests.Response.json()` Without a Defensive Helper

In `requests` 2.27+, `response.json()` raises `requests.exceptions.JSONDecodeError` (a subclass of `json.JSONDecodeError`). Standardize on a single helper across your codebase:

```python
import json
from typing import Any
import requests


def fetch_json(url: str, *, timeout: float = 10.0) -> Any:
    response = requests.get(url, headers={"Accept": "application/json"}, timeout=timeout)
    response.raise_for_status()

    if response.status_code == 204 or not response.content.strip():
        return None

    ctype = response.headers.get("Content-Type", "").lower()
    if "application/json" not in ctype and "+json" not in ctype:
        raise ValueError(f"Expected JSON from {url}, got {ctype!r}: {response.text[:100]!r}")

    try:
        return json.loads(response.content.decode("utf-8-sig"))
    except json.JSONDecodeError as exc:
        raise ValueError(
            f"Invalid JSON from {url} (line {exc.lineno} col {exc.colno}): {exc.msg}"
        ) from exc
```

## Quick Diagnostic Checklist

1. **Print `repr(raw[:80])` and `len(raw)`** to spot empty bodies, whitespace, or BOM bytes.
2. **Inspect `response.status_code`, `response.url`, and `Content-Type`** to catch `204` responses and HTML login redirects.
3. **Verify file handles were not already read** before passing them to `json.load()`.
4. **Open Windows-generated files with `encoding="utf-8-sig"`**.
5. **Paste a redacted snippet into the [JSON Validator](/)**—or use [JSONL Validator](/jsonl-validator) if the file contains one JSON object per line.

## Frequently Asked Questions

### Does `except json.JSONDecodeError` catch `requests.exceptions.JSONDecodeError`?

Yes. In `requests` 2.27+, `requests.exceptions.JSONDecodeError` subclasses Python's standard `json.JSONDecodeError`, so one `except json.JSONDecodeError` handler catches both.

### Why shouldn't I return `{}` inside `except json.JSONDecodeError`?

Silently returning `{}` masks auth failures, upstream `502` pages, and truncated files. Raise a clear error with HTTP status and a short redacted preview instead.

### What if my file has multiple JSON objects, one per line?

Standard `json.load()` expects one JSON document per file. Iterate line-by-line with `json.loads(line)` or read our [JSON Lines (JSONL) Guide](/json-lines).

## Related Tools and Guides

- [JSON Validator](/) — Pinpoint exact line and column syntax errors
- [JSON Repair](/json-repair) — Auto-fix trailing commas, single quotes, and truncated JSON
- [JSON Error Analyzer](/json-error-analyzer) — Plain-English explanations for parser errors
- [Python JSON Guide: load, loads, dump & dumps](/python-json) — Complete guide to Python's `json` module
- [JSON Parse Error Guide](/json-parse-error) — Cross-language JSON troubleshooting
- [Unexpected End of JSON Input](/fix-unexpected-end-of-json-input) — Fix empty and truncated responses
