---
title: "Fix JSON.parse: Unexpected Character at Line 1"
description: "Fix Firefox JSON.parse unexpected character at line 1 column 1 and Safari Unexpected token errors caused by HTML, BOMs, single quotes, and redirects."
category: errors
priority: 18
updated: "2026-12-17"
---

`SyntaxError: JSON.parse: unexpected character at line 1 column 1 of the JSON data` in Firefox—and its Safari sibling `SyntaxError: JSON Parse error: Unexpected token '<'`—both point to the same root failure: the parser inspected the very first character of the payload and found something that cannot legally begin a JSON value (`{`, `[`, `"`, a digit or `-`, `true`, `false`, or `null`).

Unlike errors buried deep inside a large document, a **line 1, column 1** failure almost never means a minor syntax typo in valid JSON. It usually means your code did not receive JSON at all—or received a hidden byte-order mark (BOM), single-quoted string, or double-serialized payload.

> **Pinpoint the bad byte immediately:** Paste your raw response into the [JSON Validator](/) to highlight exact line/column diagnostics, decode cryptic browser messages in [JSON Error Analyzer](/json-error-analyzer), or auto-fix malformed payloads with [JSON Repair](/json-repair).

## Same Bug, Three Different Browser Error Messages

Every JavaScript engine formats the exact same failure slightly differently, which makes cross-browser bug reports look unrelated until you line them up:

| Engine / Runtime | Error When Payload Starts With `<!DOCTYPE html>` | Error When Payload Starts With `'` |
|---|---|---|
| **Firefox (SpiderMonkey)** | `JSON.parse: unexpected character at line 1 column 1 of the JSON data` | `JSON.parse: expected property name or '}' at line 1 column 2` |
| **Safari / WebKit (JSC)** | `JSON Parse error: Unexpected token '<'` | `JSON Parse error: Unexpected identifier` or `Unexpected token "'"` |
| **Chrome / Node.js (V8)** | `Unexpected token '<', "<!DOCTYPE "... is not valid JSON` | `Unexpected token "'", "{'a': 1}" is not valid JSON` |

Because Firefox omits the offending character from the error string, your first debugging step is always to inspect the raw response text and first character code before calling `JSON.parse()`.

## Diagnose Line 1 Column 1 in 10 Seconds

Log the length, first 120 characters, and UTF-16 code unit of index `0`:

```javascript
console.log({
  type: typeof raw,
  length: raw?.length,
  firstCodePoint: raw ? `U+${raw.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}` : null,
  preview: JSON.stringify(String(raw).slice(0, 120)),
});
```

Match the output against the most common culprits:

| First Character / Code Point | Root Cause | Diagnostic & Fix |
|---|---|---|
| `<` (`U+003C`) | HTML `404`, `500`, `502`, SPA fallback `index.html`, or auth login page | Check `res.status`, `res.url`, and `Content-Type` |
| `U+FEFF` (`\ufeff`) | Invisible UTF-8 Byte-Order Mark (BOM) | Strip leading BOM ([Error E025](/errors/E025)) |
| `'` (`U+0027`) | Single-quoted string or Python `dict` output | Replace with double quotes ([Error E010](/errors/E010)) |
| `u` (`U+0075`) | Literal `"undefined"` string from `localStorage` or template | Guard before `JSON.parse()` ([Error E003](/errors/E003)) |
| `[` (`[object Object]`) | Plain JS object passed to `JSON.parse()` | Remove redundant parse ([Fix object Object](/object-object-not-valid-json)) |
| Empty string `""` | HTTP `204 No Content` or truncated response body | Handle empty body ([Unexpected End of JSON](/fix-unexpected-end-of-json-input)) |
| `\"` or `"{` | Double-stringified JSON payload | Unescape once ([JSON Unescape](/json-unescape)) |

## Top 6 Causes and Production Fixes

### 1. HTML Error Pages, SPA Fallbacks, and Silent Auth Redirects

The single most frequent cause of `unexpected character at line 1 column 1` and `Unexpected token '<'` is calling `response.json()` on an HTML page. Three backend behaviors trigger this even when your API client thinks the request succeeded:

- **HTTP `404`, `500`, `502`, or `504` responses:** `fetch()` does **not** reject on 4xx/5xx status codes. Your code proceeds directly into `await response.json()`, which tries to parse the proxy's HTML error page.
- **Single-Page App (SPA) catch-all rewrites:** A misspelled endpoint like `/api/v1/user` instead of `/api/v1/users` misses your API router and falls through to a wildcard rule serving `index.html` with status `200 OK`.
- **Silent `302` redirects to a login screen:** By default, `fetch()` uses `redirect: 'follow'`. When a session cookie expires, the server redirects to `/login`, which returns `200 OK` and `text/html`.

Verify the status code, final URL, and `Content-Type` header before parsing:

```javascript
async function safeFetchJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...options.headers,
    },
  });

  if (!response.ok) {
    const snippet = (await response.text()).slice(0, 200);
    throw new Error(`HTTP ${response.status} from ${response.url}: ${snippet}`);
  }

  if (response.status === 204) {
    return null;
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json') && !contentType.includes('+json')) {
    const snippet = (await response.text()).slice(0, 200);
    throw new Error(
      `Expected JSON from ${response.url} but received "${contentType || 'unknown'}": ${snippet}`
    );
  }

  const text = await response.text();
  if (!text.trim()) {
    return null;
  }

  return JSON.parse(text.replace(/^\uFEFF/, ''));
}
```

Checking for both `application/json` and `+json` cleanly accepts standard structured JSON media types such as `application/problem+json` and `application/ld+json` (see the [MIME Types JSON Dataset](/datasets/mime-types) and [HTTP Headers JSON Dataset](/datasets/http-headers)).

### 2. Invisible UTF-8 Byte-Order Mark (BOM) at Column 1

If your console prints `{"status":"ok"}` yet Firefox still throws `JSON.parse: unexpected character at line 1 column 1`, check `raw.charCodeAt(0)`. Files saved by Excel, PowerShell (`Out-File -Encoding utf8`), or legacy .NET serializers frequently prepend the 3-byte UTF-8 BOM (`0xEF 0xBB 0xBF`, decoded in JavaScript as `U+FEFF`).

Strict RFC 8259 JSON forbids any BOM before the opening `{` or `[` (flagged as [Error E025](/errors/E025)). In Node.js, strip the BOM explicitly after reading UTF-8 files:

```javascript
import fs from 'node:fs/promises';

export async function readJsonFile(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  const cleaned = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  return JSON.parse(cleaned);
}
```

If `charCodeAt(0)` is `0xFFFE` or you see null bytes (`\u0000`) between characters, the file was saved as UTF-16 instead of UTF-8 ([Error E026](/errors/E026))—re-encode it to UTF-8 without BOM at the source.

### 3. Single Quotes, Unquoted Keys, and JavaScript Literals

Standard JSON requires double quotes for every string and object key, lowercase `true`/`false`/`null`, and no trailing commas. Copying a JavaScript object literal (`{ id: 1, ok: true }`), a Python `dict` representation (`{'id': 1, 'ok': True}`), or a single-quoted string (`'hello'`) triggers [Error E001](/errors/E001), [Error E003](/errors/E003), or [Error E010](/errors/E010) immediately.

```javascript
// Bad: single-quoted payload fails at line 1 column 1
// JSON.parse("{'status': 'ok'}")

// Good: serialize structured data with JSON.stringify()
const serialized = JSON.stringify({ status: 'ok' });
const parsed = JSON.parse(serialized);
```

For quick cleanup of hand-edited snippets or LLM output containing single quotes and comments, run the payload through [JSON Repair](/json-repair) or read our guide on [Trailing Commas & Single Quotes in JSON](/trailing-commas-single-quotes-json).

### 4. Double-Stringified JSON and Escaped HTML Attributes

Sometimes an API serializes an object with `JSON.stringify()` and then a framework or wrapper serializes that string a second time:

```json
"{\"userId\":42,\"role\":\"admin\"}"
```

Passing that payload to `JSON.parse()` once succeeds—returning a **string** instead of an object—or fails at column 1 if quotes were stripped by an HTML template (`\"userId\":42...`). Detect accidental double-encoding by checking `typeof parsed`:

```javascript
let parsed = JSON.parse(raw);
if (typeof parsed === 'string') {
  // Warning: upstream double-encoded this JSON string
  parsed = JSON.parse(parsed);
}
```

Inspect escaped payloads visually with [JSON Unescape](/json-unescape) and fix the producer so it returns an object once instead of calling `JSON.stringify()` manually before `res.json()`.

### 5. Reading `localStorage`, Cookies, or Query Strings Safely

In frontend apps, `JSON.parse(localStorage.getItem('prefs'))` fails at line 1 column 1 whenever a bug stored the literal string `"undefined"`, an unquoted value like `dark`, or a corrupted partial write. If you are inspecting URL parameters instead of raw JSON, parse them with our [query string to JSON converter](/query-string-to-json). Wrap storage reads in a narrow helper:

```javascript
export function readStoredJson(key, fallback) {
  const raw = window.localStorage.getItem(key);
  if (!raw || raw === 'undefined') {
    return fallback;
  }
  try {
    return JSON.parse(raw);
  } catch {
    window.localStorage.removeItem(key);
    return fallback;
  }
}
```

### 6. Debugging API Payloads Directly With `curl`

Browser DevTools sometimes pretty-prints responses or hides redirect hops. Reproduce the exact wire bytes from your terminal with `curl -i` and pipe the first bytes into `xxd` or `od`:

```bash
# Inspect status line, redirects, Content-Type, and first 200 bytes
curl -i -sS -H "Accept: application/json" https://api.example.com/v1/orders | head -n 25

# Check for a hidden UTF-8 BOM (ef bb bf) at byte offset 0
curl -sS https://api.example.com/v1/orders | head -c 16 | od -An -tx1 -tc
```

If the hex dump starts with `ef bb bf`, a BOM is present. If it starts with `3c 21 44 4f 43` (`<!DOC`), the server returned HTML—check whether `-L` follows an auth redirect or if a CORS/gateway rule blocked your request.

## Quick Diagnostic Checklist

1. **Inspect `response.status`, `response.url`, and `Content-Type`** before calling `response.json()`.
2. **Log `raw.charCodeAt(0)` in hex** to catch invisible `U+FEFF` BOMs immediately.
3. **Check the Network tab's Raw Response view** (not Preview) to verify whether a `302` redirect or SPA rewrite returned `index.html`.
4. **Confirm `Accept: application/json` is sent** so web frameworks return JSON errors instead of HTML error pages.
5. **Paste a redacted snippet into the [JSON Validator](/)**, [JSON Formatter](/json-formatter), or [JSON Error Analyzer](/json-error-analyzer) to pinpoint syntax errors across every line in one pass.

## Frequently Asked Questions

### Why does Firefox say "unexpected character at line 1 column 1" while Safari says "Unexpected token '<'"?

Both browsers hit the exact same syntax error at index `0` of the string. Safari (JavaScriptCore) prints the offending character (`<`), whereas Firefox (SpiderMonkey) reports the 1-based line and column without echoing the character. In both cases, an HTML document was almost certainly passed to `JSON.parse()`.

### Does `response.json()` automatically strip a UTF-8 BOM?

According to the WHATWG Fetch Standard, `response.json()` decodes the body using UTF-8 decode, which strips a leading UTF-8 BOM (`0xEF 0xBB 0xBF`). However, manual `JSON.parse(text)` calls on strings read from `fs.readFile`, `FileReader`, or custom streams do **not** strip a BOM—so stripping `^\uFEFF` before `JSON.parse()` remains essential.

### How can I stop `fetch()` from silently following a redirect to an HTML login page?

Pass `redirect: 'manual'` or check `if (response.redirected)` before parsing. Even better, send `Accept: application/json` and configure your API middleware to return HTTP `401 Unauthorized` with `application/problem+json` instead of a `302` redirect for XHR and `fetch` clients.

## Related Tools and Guides

- [JSON Validator](/) — Highlight exact line, column, and diagnostic codes across invalid JSON
- [JSON Error Analyzer](/json-error-analyzer) — Translate cryptic browser and runtime parser messages into plain English
- [JSON Repair](/json-repair) — Automatically fix single quotes, trailing commas, and broken JSON
- [JSON Unescape](/json-unescape) — Unwrap double-stringified JSON strings cleanly
- [Fix "Unexpected Token in JSON" Errors](/unexpected-token-in-json) — Token-by-token troubleshooting across V8, Firefox, and Safari
- [Fix Python JSONDecodeError: Expecting Value](/python-jsondecodeerror-expecting-value) — Equivalent `line 1 column 1 (char 0)` fixes in Python
- [Unexpected End of JSON Input](/fix-unexpected-end-of-json-input) — Handle empty and truncated responses
