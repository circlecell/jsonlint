---
title: HTTP Headers JSON Dataset
description: Reference JSON dataset of 42 standard HTTP request, response, caching, CORS, and security headers with RFC citations and example values.
category: reference
tags:
  - http
  - headers
  - rest
  - security
  - cors
  - caching
  - api
records: 42
fields:
  - name: name
    type: string
    description: Canonical HTTP header field name
  - name: direction
    type: string
    description: Message direction (Request, Response, or Both)
  - name: category
    type: string
    description: Functional group (Authentication, Caching, Content, CORS, Security, etc.)
  - name: standard
    type: string
    description: Governing IETF RFC, W3C specification, or industry convention
  - name: example
    type: string
    description: Realistic production header value example
  - name: description
    type: string
    description: Concise explanation of how clients, servers, or proxies use the header
  - name: security_sensitive
    type: boolean
    description: True when the header carries credentials or enforces security policy
fileSize: 13.6 KB
lastUpdated: 2026-12-17
source: IETF RFC 9110, RFC 9111, W3C Fetch & CSP3
license: public-domain
---

# HTTP Headers JSON Dataset

A curated reference of **42 essential HTTP request and response headers** covering authentication, content negotiation, caching, conditional requests, CORS, security hardening, proxy forwarding, and rate limiting.

## Quick Stats

- **42 HTTP headers** across 11 functional categories
- **13.6 KB** formatted RFC 8259 JSON
- **Security flags included** to help redact sensitive headers like `Authorization`, `Cookie`, and `Set-Cookie` from structured logs

## Access & Tools

- [Download Raw JSON](/datasets/http-headers.json)
- [Explore in JSON Tree Viewer](/json-tree)
- [Query with JSONPath Evaluator](/json-path)
- [Filter with jq Playground](/jq-playground)
- [Generate TypeScript Types](/json-to-typescript)

## Header Categories Covered

- **Content & Negotiation** — `Accept`, `Accept-Encoding`, `Accept-Language`, `Content-Type`, `Content-Length`, `Content-Encoding`, `Content-Disposition`, `Transfer-Encoding`
- **Authentication** — `Authorization`, `WWW-Authenticate`, `Cookie`, `Set-Cookie`
- **Caching & Conditionals** — `Cache-Control`, `ETag`, `If-None-Match`, `If-Match`, `Last-Modified`, `If-Modified-Since`, `Vary`, `Age`
- **CORS** — `Origin`, `Access-Control-Allow-Origin`, `Access-Control-Allow-Methods`, `Access-Control-Allow-Headers`, `Access-Control-Allow-Credentials`
- **Security** — `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`
- **Routing, Rate Limiting & Observability** — `Host`, `Location`, `User-Agent`, `X-Forwarded-For`, `Forwarded`, `Retry-After`, `RateLimit-Remaining`, `Idempotency-Key`, `X-Request-Id`, `X-Robots-Tag`

## Sample Record

```json
{
  "headers": [
    {
      "name": "Cache-Control",
      "direction": "Both",
      "category": "Caching",
      "standard": "RFC 9111",
      "example": "public, max-age=3600, stale-while-revalidate=60",
      "description": "Controls browser and CDN caching lifetimes, revalidation rules, and privacy directives.",
      "security_sensitive": false
    }
  ]
}
```

## Example Usage

### Build a Log Redaction Set (JavaScript)

```javascript
const response = await fetch('https://jsonlint.com/datasets/http-headers.json');
const { headers } = await response.json();

const sensitiveHeaders = new Set(
  headers
    .filter((h) => h.security_sensitive && h.category === 'Authentication')
    .map((h) => h.name.toLowerCase())
);

function sanitizeHeaders(rawHeaders) {
  return Object.fromEntries(
    Object.entries(rawHeaders).map(([key, val]) => [
      key,
      sensitiveHeaders.has(key.toLowerCase()) ? '[REDACTED]' : val,
    ])
  );
}
```

### Useful JSONPath Expressions

- `$.headers[?(@.category=="Security")].name` — Extract all security hardening headers
- `$.headers[?(@.direction=="Response" && @.category=="Caching")]` — List response caching headers
- `$.headers[?(@.security_sensitive==true)].name` — Audit all security-sensitive headers

## Common Use Cases

- **API client autocomplete** — Power header name suggestions and sample values in REST testing tools
- **Structured log scrubbing** — Automatically mask authentication and cookie headers before writing JSON logs
- **Security audit checklists** — Verify that production responses include HSTS, CSP, and `X-Content-Type-Options`
- **Mock HTTP fixtures** — Seed realistic request and response metadata in unit and integration tests

## Related Datasets & Tools

- [HTTP Status Codes Dataset](/datasets/http-status-codes) — Pair headers with standard HTTP status codes
- [MIME Types Dataset](/datasets/mime-types) — Valid `Content-Type` and `Accept` media types
- [JWT Decoder](/jwt-decoder) — Inspect Bearer tokens carried inside `Authorization` headers
- [Fix JSON.parse Unexpected Character](/json-parse-unexpected-character) — Debug `Content-Type` mismatches returning HTML instead of JSON
