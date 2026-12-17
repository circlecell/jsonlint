---
title: MIME Types JSON Dataset
description: Reference JSON dataset of 45 IANA MIME media types with file extensions, compression hints, UTF-8 charset flags, and developer descriptions.
category: reference
tags:
  - mime-types
  - content-type
  - iana
  - http
  - files
  - web
records: 45
fields:
  - name: mime_type
    type: string
    description: Official IANA media type identifier (type/subtype)
  - name: category
    type: string
    description: Top-level MIME group (application, text, image, audio, video, font, multipart)
  - name: extensions
    type: array
    description: Common file extensions mapped to this media type
  - name: compressible
    type: boolean
    description: Whether gzip or Brotli HTTP compression reduces transfer size effectively
  - name: charset_utf8
    type: boolean
    description: Whether text payloads use UTF-8 character encoding
  - name: description
    type: string
    description: Technical summary of the format and typical usage
fileSize: 11.7 KB
lastUpdated: 2026-12-17
source: IANA Media Types Registry & RFC 9110
license: public-domain
---

# MIME Types JSON Dataset

A developer-focused lookup table of **45 IANA MIME media types** covering modern JSON variants (`application/json`, `application/problem+json`, `application/ld+json`, `application/x-ndjson`, `application/schema+json`), web assets, streaming formats (`text/event-stream`), documents, fonts, and media containers.

## Quick Stats

- **45 IANA media types** across all 7 major MIME categories
- **11.7 KB** RFC 8259 JSON payload
- **Compression & encoding metadata** — includes `compressible` and `charset_utf8` flags for configuring reverse proxies, CDNs, and static file servers

## Access & Tools

- [Download Raw JSON](/datasets/mime-types.json)
- [Explore in JSON Tree Viewer](/json-tree)
- [Query with JSONPath Evaluator](/json-path)
- [Filter with jq Playground](/jq-playground)
- [Convert JSON to CSV](/json-to-csv)

## Sample Record

```json
{
  "mime_types": [
    {
      "mime_type": "application/problem+json",
      "category": "application",
      "extensions": [".json"],
      "compressible": true,
      "charset_utf8": true,
      "description": "Structured HTTP API error payloads defined by RFC 9457 Problem Details."
    }
  ]
}
```

## Example Usage

### Configure Dynamic HTTP Compression (Node.js)

```javascript
const response = await fetch('https://jsonlint.com/datasets/mime-types.json');
const { mime_types } = await response.json();

const compressibleTypes = new Set(
  mime_types.filter((m) => m.compressible).map((m) => m.mime_type)
);

export function shouldCompress(contentTypeHeader = '') {
  const mediaType = contentTypeHeader.split(';')[0].trim().toLowerCase();
  return compressibleTypes.has(mediaType);
}
```

### Useful JSONPath Expressions

- `$.mime_types[?(@.compressible==true)].mime_type` — Media types worth compressing with Brotli or gzip
- `$.mime_types[?(@.category=="image")]` — All raster and vector web image formats
- `$.mime_types[?(@.charset_utf8==true)].mime_type` — Text-based media types that support UTF-8

## Common Use Cases

- **Static asset servers & CDNs** — Map file extensions to accurate `Content-Type` headers and decide when to enable Brotli compression
- **Upload allowlists** — Restrict user file uploads to safe image, document, or data MIME types
- **API response validation** — Check `+json` structured syntax suffixes (`application/problem+json`, `application/json-patch+json`, `application/graphql-response+json`) before calling `JSON.parse()`
- **Schema generation** — Generate strict TypeScript union types via [JSON to TypeScript](/json-to-typescript)

## Related Datasets & Guides

- [File Extensions Dataset](/datasets/file-extensions) — Extension-first lookup table
- [HTTP Headers Dataset](/datasets/http-headers) — `Content-Type`, `Accept`, and `X-Content-Type-Options` headers
- [HTTP Status Codes Dataset](/datasets/http-status-codes) — Including `415 Unsupported Media Type` and `406 Not Acceptable`
- [JSON Lines (JSONL) & NDJSON Guide](/json-lines) — Working with `application/x-ndjson` streams
