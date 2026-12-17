// Cloudflare Worker: sample-telemetry collector for jsonlint.com.
//
// Receives the document-free samples emitted by src/lib/shadow-telemetry.ts and
// writes them to a Cloudflare Analytics Engine dataset (free at this volume,
// no database, SQL-queryable). See wrangler.toml for the binding + route.
//
// Cost & abuse protection:
// - Strictly bounded request body (MAX_BODY_BYTES = 2048) checked via BOTH
//   Content-Length header and streaming byte count before JSON.parse, so
//   abusive or chunked callers cannot burn Worker CPU or memory.
// - Only accepts POST (plus OPTIONS for preflight); rejects all other methods.
//
// Privacy/robustness: only a fixed, whitelisted set of scalar fields is stored,
// and every field is clamped. The client never sends document content, and this
// worker would drop it anyway — unknown fields are ignored entirely.
//
// Column layout (keep in sync with QUERIES.md):
//   index1 = kind ("sample")
//   blob1 = firstCode   blob2 = mode   blob3 = coreOk ("1"/"0")   blob4 = codes
//   double1 = len       double2 = diagCount   double3 = coreMs

const MAX_BODY_BYTES = 2048;

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors() });
    }
    if (request.method !== 'POST') {
      return new Response(null, { status: 405, headers: cors() });
    }

    // Fast-path Content-Length guard before reading the body stream.
    const contentLengthHeader = request.headers.get('content-length');
    if (contentLengthHeader !== null) {
      const trimmed = contentLengthHeader.trim();
      if (!/^\d+$/.test(trimmed)) {
        return new Response(null, { status: 400, headers: cors() });
      }
      if (Number(trimmed) > MAX_BODY_BYTES) {
        return new Response(null, { status: 413, headers: cors() });
      }
    }

    // Streaming bounded read (protects against chunked / spoofed Content-Length).
    const rawBody = await readBoundedText(request, MAX_BODY_BYTES);
    if (rawBody === null) {
      return new Response(null, { status: 413, headers: cors() });
    }
    if (rawBody.length === 0) {
      return new Response(null, { status: 400, headers: cors() });
    }

    let b;
    try {
      b = JSON.parse(rawBody);
    } catch {
      return new Response(null, { status: 400, headers: cors() });
    }

    if (!b || typeof b !== 'object' || Array.isArray(b)) {
      return new Response(null, { status: 400, headers: cors() });
    }

    const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
    const num = (v, max) =>
      typeof v === 'number' && isFinite(v)
        ? Math.min(Math.max(v, -1), max)
        : -1;

    env.SHADOW.writeDataPoint({
      indexes: ['sample'], // sampling key; only one kind is emitted post-flip
      blobs: [
        str(b.firstCode, 8), // e.g. "W060"
        str(b.mode, 8), // "strict" | "jsonc"
        b.coreOk === true ? '1' : b.coreOk === false ? '0' : '', // valid?
        str(b.codes, 64), // distinct codes, e.g. "E009,W060"
      ],
      doubles: [
        num(b.len, 100_000_000), // document length (chars)
        num(b.diagCount, 1000), // number of diagnostics
        num(b.coreMs, 60_000), // engine runtime, ms
      ],
    });

    return new Response(null, { status: 204, headers: cors() });
  },
};

/**
 * Reads a request body as UTF-8 up to `maxBytes`. Returns `null` if the stream
 * exceeds `maxBytes` (cancelling the stream immediately to protect memory/CPU).
 */
async function readBoundedText(request, maxBytes) {
  if (!request.body) return '';

  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) return '';

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(combined);
}

function cors() {
  // Same-origin in production (jsonlint.com/api/shadow), so this is belt-and-
  // suspenders; keeps cross-origin preflights strict to the production apex.
  return {
    'access-control-allow-origin': 'https://jsonlint.com',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
  };
}
