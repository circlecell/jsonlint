---
title: 'Fix "[object Object]" Is Not Valid JSON Error'
description: 'Fix SyntaxError: "[object Object]" is not valid JSON in JavaScript, React, and Node.js. Learn why objects coerce to strings and how to parse safely.'
category: errors
priority: 25
updated: "2026-12-16"
---

`SyntaxError: "[object Object]" is not valid JSON` happens when you pass a JavaScript object—instead of a JSON-formatted string—to `JSON.parse()`, or when an object was stored or transmitted without `JSON.stringify()`. Because `JSON.parse()` converts non-string inputs with `.toString()`, a plain object silently coerces to the literal text `"[object Object]"`, which fails to parse.

> **Need to serialize or inspect JSON right now?** Convert objects into valid JSON text with [JSON Stringify](/json-stringify), inspect raw payloads safely in [JSON Parser](/json-parser), or verify syntax line by line in the [JSON Validator](/).

## Why JavaScript Turns Objects Into `"[object Object]"`

`JSON.parse()` only parses **JSON text**. Whenever you pass an already-parsed object, JavaScript calls `String(input)` first:

```javascript
const user = { id: 42, name: "Ada" };

String(user);      // "[object Object]"
JSON.parse(user);  // SyntaxError: "[object Object]" is not valid JSON
```

Older versions of Chrome and Node.js reported this exact bug as `SyntaxError: Unexpected token o in JSON at position 1`. Position `0` is `[`, which looks like the start of a JSON array, so the parser fails at position `1` on `o` in `object`.

Arrays and primitives trigger the same coercion trap: `JSON.parse([1, 2])` becomes `JSON.parse("1,2")` and throws, while `JSON.parse(undefined)` tries to parse `"undefined"`.

## Top 5 Real-World Causes (and Fixes)

### 1. Saving Objects to `localStorage` Without `JSON.stringify()`

`localStorage` and `sessionStorage` store strings only. Calling `localStorage.setItem("settings", obj)` does not throw—it silently writes the literal string `"[object Object]"`, and your app crashes later when reading it back:

```javascript
const settings = { theme: "dark", compact: true };

// Bad: stores "[object Object]" silently
localStorage.setItem("settings", settings);
const broken = JSON.parse(localStorage.getItem("settings")); // SyntaxError!

// Fixed: serialize on write, parse on read
localStorage.setItem("settings", JSON.stringify(settings));
const raw = localStorage.getItem("settings");
const saved = raw ? JSON.parse(raw) : null;
```

If this bug already reached production, returning visitors may still have `"[object Object]"` saved in `localStorage`. Clear corrupt entries inside a `try/catch` block so those sessions recover automatically.

### 2. Calling `JSON.parse()` on Axios `response.data` or Express `req.body`

Modern HTTP clients and Node.js frameworks automatically deserialize JSON responses and request bodies. Calling `JSON.parse()` a second time is the #1 cause of this error in full-stack JavaScript:

```javascript
// Bad (Axios): response.data is already parsed
const res = await axios.get("/api/users/42");
const broken = JSON.parse(res.data);

// Fixed (Axios): use response.data directly
const user = res.data;
```

The same rule applies in Express (`app.use(express.json())`), Fastify, and Next.js Route Handlers:

```javascript
app.use(express.json());

app.post("/api/events", (req, res) => {
  // Fixed: req.body is already an object—do not call JSON.parse(req.body)
  res.json({ received: req.body });
});
```

With browser `fetch()`, `await response.json()` also returns an object directly—never wrap it in `JSON.parse()`.

### 3. React State, Props, and DOM `data-*` Attributes

In React and Next.js components, values coming from server loaders, React Query, SWR, or parent props are already parsed objects. Calling `JSON.parse(props.user)` inside a component or `useEffect` fails immediately.

Passing an object into an HTML `data-*` attribute or `URLSearchParams` also coerces it to `"[object Object]"`:

```jsx
// Bad: DOM attribute becomes data-item="[object Object]"
<button data-item={product} onClick={handleClick}>Buy</button>

// Fixed: pass the object directly to the handler (or serialize explicitly)
<button onClick={() => handleClick(product)}>Buy</button>
```

### 4. Double Parsing Across Storage Wrappers or Queues

APIs such as `chrome.storage.local`, IndexedDB, Socket.IO, Redis JSON clients, and job queues (BullMQ, SQS wrappers) often deserialize JSON automatically before invoking your callback. Check `typeof payload` before assuming you received a raw string, and enforce one clear serialization boundary per service.

### 5. Unstringified `fetch()` Bodies or Template Literals

Passing an object directly to `fetch({ body })` or interpolating it into a template string sends literal `"[object Object]"` over HTTP, breaking the server's parser:

```javascript
const user = { id: 42, role: "editor" };

// Bad: sends "[object Object]" in the request body
await fetch("/api/users", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: user,
});

// Fixed: serialize with JSON.stringify()
await fetch("/api/users", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(user),
});
```

Never build JSON with template interpolation like `` `{"user": ${user}}` ``—construct a normal object and call `JSON.stringify()`.

## Defensive TypeScript & JavaScript Parse Helpers

At boundaries that may receive either a JSON string or an already-parsed object, check `typeof input` explicitly rather than calling `JSON.parse()` blindly:

```typescript
export type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export function parseJsonSafely<T = unknown>(input: unknown): ParseResult<T> {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return { ok: false, error: "Input string is empty" };
    try {
      return { ok: true, data: JSON.parse(trimmed) as T };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Invalid JSON" };
    }
  }

  if (input !== null && typeof input === "object") {
    return { ok: true, data: input as T };
  }

  return { ok: false, error: `Expected JSON string or object, got ${typeof input}` };
}
```

For `localStorage`, pair safe parsing with automatic cleanup of corrupted `"[object Object]"` entries:

```typescript
export function readLocalStorageJson<T>(key: string, fallback: T): T {
  const raw = window.localStorage.getItem(key);
  if (raw === null) return fallback;

  try {
    return JSON.parse(raw) as T;
  } catch {
    window.localStorage.removeItem(key);
    return fallback;
  }
}
```

## Quick Debugging Checklist

1. **Log `typeof value` right before `JSON.parse(value)`**—if it is `"object"`, remove the extra `JSON.parse()`.
2. **Inspect DevTools → Application → Local Storage** for literal `[object Object]` values.
3. **Check the Network tab Request Payload** to confirm `fetch()` sent serialized JSON.
4. **Verify auto-parsing** in Axios, `express.json()`, Fastify, or Next.js.
5. **Test suspicious raw strings in [JSON Parser](/json-parser) or [JSON Validator](/)**.

## Frequently Asked Questions

### Why did older browsers say `Unexpected token o in JSON at position 1`?

It is the same error. `JSON.parse("[object Object]")` treats `[` at index `0` as the start of an array and fails at index `1` on `o`. Modern engines display the literal string preview instead.

### Why doesn't `JSON.parse(null)` throw this error?

`String(null)` produces `"null"`, which is valid JSON text, so `JSON.parse(null)` returns `null`. Missing `localStorage` keys therefore return `null` without throwing until an unstringified object is written.

### How do I recover users whose `localStorage` already contains `"[object Object]"`?

Wrap `JSON.parse()` in `try/catch`, delete the bad key via `localStorage.removeItem(key)` on failure, return your default state, and ensure every `setItem()` call uses `JSON.stringify()`.

## Related Tools and Guides

- [JSON Stringify Tool](/json-stringify) — Convert objects and text into escaped JSON strings
- [JSON Parser Online](/json-parser) — Parse and inspect raw JSON interactively
- [JSON Validator](/) — Check JSON syntax with exact line and column numbers
- [Fix JSON Parse Errors](/json-parse-error) — Complete troubleshooting guide for malformed JSON
- [Fix "Unexpected Token in JSON" Errors](/unexpected-token-in-json) — Diagnose every unexpected-token error
- [JavaScript JSON.parse() & stringify() Guide](/mastering-json-in-javascript) — Full JS JSON reference
