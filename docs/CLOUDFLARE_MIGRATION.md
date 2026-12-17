# Cloudflare Workers Static Assets Migration & Cost Guide

This guide documents how `jsonlint.com` is architected on **Astro (static output) + Cloudflare Workers Static Assets** so the main site runs at **$0/month compute and bandwidth** even at 10M–100M+ monthly requests, how the optional `/api/shadow` telemetry Worker is bounded, and how to cut over DNS from `ready.dev`.

---

## 1. Why the Main Site Is Guaranteed $0 at Any Traffic Scale

Every request to `jsonlint.com` (HTML pages, `/_astro/*` bundles, `/datasets/*.json`, `/images/*`, redirects, headers, and `404` responses) is served directly by Cloudflare's **Workers Static Assets** edge layer — **never** by a JavaScript Worker:

| Guardrail | Configuration | Billing Effect |
| --- | --- | --- |
| **No Worker entrypoint** | `wrangler.jsonc` has **no `"main"`** property | **0 Worker invocations** on every request (unlimited free static requests & egress bandwidth) |
| **Pure static Astro build** | `astro.config.mjs`: `output: 'static'`, no SSR adapter | Zero runtime compute; all validation/formatting/conversion runs 100% client-side in the browser |
| **Edge `_redirects` & `_headers`** | `public/_redirects` & `public/_headers` | Evaluated at the static-assets layer with **0 Worker invocations** |
| **Static `404.html` handling** | `assets.not_found_handling: "404-page"` | Scanner/bot traffic (`/wp-login.php`, `/.env`, etc.) returns static `404.html` with **0 Worker invocations** |
| **Canonical clean URLs** | `assets.html_handling: "drop-trailing-slash"` + `trailingSlash: 'never'` | Automatic 308 normalization at the static-asset layer with **0 Worker invocations** |
| **Off-domain URLs disabled** | `workers_dev: false`, `preview_urls: false` | Prevents duplicate indexing or unmonitored `*.workers.dev` traffic |
| **Zero paid bindings** | No KV, D1, Durable Objects, R2, Queues, AI, Vectorize, Hyperdrive, or Image Transforms | Zero storage, operations, or media-transform charges |
| **Zero-JS content pages** | Static articles, `/about`, `/tools`, `/pro`, `/errors/*`, `/404` ship **0 `<astro-island>`** tags | Minimal payload and instant edge TTFB |
| **Automated build gate** | `npm run build` runs `astro build && npm run verify:dist` (`scripts/verify-dist.mjs`) | Build fails CI/deploy if `"main"`, paid bindings, missing redirects/assets, `ready.dev` links, or CF asset limits (>20,000 files or >25 MiB/file) regress |

---

## 2. Exact Cost Breakdown

### Main Site (`wrangler.jsonc` — `jsonlint`)

- **Requests:** Unlimited, **$0.00/mo** (Cloudflare Workers Static Assets requests and bandwidth are free and unmetered, even on the Workers Free plan).
- **Asset limits:** Free plan allows up to **20,000 files** and **25 MiB per file** (enforced automatically by `scripts/verify-dist.mjs`). Workers Paid ($5/mo) raises the file limit to 100,000 if ever needed while static asset traffic remains $0.

### Optional Telemetry Worker (`workers/shadow/` — `jsonlint-shadow`)

The validator optionally emits a document-free beacon (`src/lib/shadow-telemetry.ts`) to `POST /api/shadow` on **10% of production validations** (`SAMPLE_RATE = 0.1`), strictly guarded to `https://jsonlint.com` and `https://www.jsonlint.com` (never fires on `localhost`, dev, or preview).

The collector (`workers/shadow/shadow-worker.js`) is hardened with:
- Route strictly pinned to `jsonlint.com/api/shadow` (**never** `jsonlint.com/*`), plus `workers_dev = false` and `preview_urls = false`.
- Hard **2,048-byte** body cap checked via both `Content-Length` and bounded streaming read before `JSON.parse` (returns `413` immediately on oversized/chunked abuse).
- **1% observability sampling** (`head_sampling_rate = 0.01` on both `[observability]` and `[observability.traces]`) so high validation volume never triggers Workers Logs/Traces billing spikes.

#### Cost Math at 10% Validation Sampling (`SAMPLE_RATE = 0.1`)

Reference Cloudflare pricing:
- **Workers Free:** 100,000 Worker requests/day (~3M/mo) + 100,000 Analytics Engine writes/day (~3M/mo) → **$0/mo**.
- **Workers Paid ($5/mo base):** Includes **10M Worker requests/mo**, **30M CPU-ms/mo** (`shadow-worker.js` uses <0.5 ms CPU/req), **10M Analytics Engine writes/mo**, and **20M Observability events/mo**. Overages: **$0.30 / 1M requests**, **$0.25 / 1M Analytics Engine writes**, **$0.60 / 1M Observability events**.

| Monthly Validations | `/api/shadow` Calls (10%) | Main Site Static Cost | Observability Events (1% logs + 1% traces) | `jsonlint-shadow` Monthly Cost | Total Monthly Cost |
| ---: | ---: | ---: | ---: | --- | ---: |
| **1,000,000** | 100,000 (~3.3k/day) | **$0.00** | ~2,000 | **$0.00** (Free tier) | **$0.00** |
| **10,000,000** | 1,000,000 (~33k/day) | **$0.00** | ~20,000 | **$0.00** (Free tier) or **$5.00** (Paid base, $0 overage) | **$0.00–$5.00** |
| **50,000,000** | 5,000,000 (~167k/day) | **$0.00** | ~100,000 | **$5.00** (Workers Paid base; 5M ≤ 10M included) | **$5.00** |
| **100,000,000** | 10,000,000 (~333k/day) | **$0.00** | ~200,000 | **$5.00** (Workers Paid base; 10M = 10M included) | **$5.00** |
| **200,000,000** | 20,000,000 (~667k/day) | **$0.00** | ~400,000 | **$10.50** ($5 base + $3.00 req + $2.50 AE overage) | **$10.50** |

#### How to Lower Sampling or Disable `/api/shadow`

- **Stay $0 at 50M–100M+ validations (lower sample rate):** Edit `SAMPLE_RATE` in `src/lib/shadow-telemetry.ts` from `0.1` to `0.01` (1%):
  - At 100M validations/month, 1% sampling = 1M requests/month (~33k/day), which stays well inside Cloudflare's Free tier (**$0/mo**).
- **Disable telemetry completely:**
  1. Set `SAMPLE_RATE = 0` in `src/lib/shadow-telemetry.ts` and redeploy the main site (`npm run deploy`) so browsers stop sending beacons.
  2. Optionally remove the telemetry Worker and route:
     ```bash
     cd workers/shadow
     npx wrangler delete
     ```
     (Or remove the `jsonlint.com/api/shadow` route under **Cloudflare Dashboard → jsonlint.com → Workers Routes**.)

---

## 3. Step-by-Step Deploy & DNS Cutover (from `ready.dev` to Cloudflare)

### Step 1: Build & Verify Locally

```bash
npm run typecheck
npm run build
```

`npm run build` runs `astro build` followed by `node scripts/verify-dist.mjs`, verifying every sitemap URL, canonical tag, `<h1>`, JSON-LD block, `/_astro/*` asset, redirect target, zero-island static page, and Cloudflare billing/limit guardrail.

Test locally with Cloudflare's static-asset runtime:

```bash
npm run cf:dev
```

Smoke-test in another terminal:

```bash
curl -I http://localhost:8787/
curl -I http://localhost:8787/ads.txt
curl -I http://localhost:8787/json-syntax-error
curl -I http://localhost:8787/icons/icon-hires.png
curl -I http://localhost:8787/datasets/countries.json
curl -I http://localhost:8787/does-not-exist-check
```

Confirm:
- `/ads.txt` → `301` to `https://cdn4.buysellads.net/pub/jsonlint.ads.txt`
- `/json-syntax-error` → `301` to `/json-parse-error`
- `/icons/icon-hires.png` → `301` to `/images/android-chrome-512x512.png`
- `/datasets/countries.json` → `200` with `Access-Control-Allow-Origin: *` and `Cache-Control`
- `/does-not-exist-check` → `404` serving `404.html`

### Step 2: Authenticate Wrangler & Deploy Main Site

```bash
npx wrangler login
npm run deploy
```

`npm run deploy` runs `npm run build && wrangler deploy`, uploading `./dist` to the `jsonlint` Workers Static Assets service with `workers_dev: false`.

### Step 3: Cut Over Apex Domain (`jsonlint.com`) from `ready.dev`

1. Open **Cloudflare Dashboard → DNS → Records** for the `jsonlint.com` zone and note the existing `ready.dev` `A`/`AAAA`/`CNAME` records (keep a quick backup for rollback).
2. Remove the old `ready.dev` apex `@` record for `jsonlint.com`.
3. Open **Workers & Pages → `jsonlint` → Settings → Domains & Routes → Add → Custom Domain**.
4. Enter `jsonlint.com` and click **Add domain**. Cloudflare automatically creates the managed Workers DNS record and provisions the edge TLS certificate.
5. Verify **SSL/TLS → Overview** is set to **Full (strict)** and **Always Use HTTPS** is enabled.

### Step 4: Configure `www.jsonlint.com` → `https://jsonlint.com` Redirect Rule (0 Worker Invocations)

1. In **DNS → Records**, replace any legacy `www` record pointing to `ready.dev` with a proxied placeholder record so Cloudflare's edge handles `www`:
   - Type: `AAAA`
   - Name: `www`
   - IPv6 address: `100::`
   - Proxy status: **Proxied (orange cloud)**
2. Go to **Rules → Redirect Rules → Create rule**:
   - **Rule name:** `Redirect www to apex`
   - **When incoming requests match:** Custom filter expression → `Hostname` `equals` `www.jsonlint.com`
   - **Then:** URL redirect → Type: **Dynamic**
   - **Expression:** `concat("https://jsonlint.com", http.request.uri.path)`
   - **Status code:** `301`
   - **Preserve query string:** Checked
3. Deploy the rule. Cloudflare Redirect Rules are included free and execute with **0 Worker invocations**.

### Step 5: (Optional) Deploy Hardened Telemetry Worker

If you want 10%-sampled error-code and latency metrics in Analytics Engine:

```bash
cd workers/shadow
npx wrangler deploy
```

Verify in **Workers Routes** that ONLY `jsonlint.com/api/shadow` is mapped to `jsonlint-shadow` (never `jsonlint.com/*`).

### Step 6: Post-Cutover Verification

Run live edge checks against production:

```bash
# Apex serves 200 with security headers
curl -sSI https://jsonlint.com/ | grep -iE '^(http/|x-content-type-options|x-frame-options|referrer-policy|permissions-policy)'

# www redirects 301 to apex preserving path & query
curl -sSI "https://www.jsonlint.com/json-formatter?sample=1" | grep -iE '^(http/|location:)'

# Static _redirects work at the edge
curl -sSI https://jsonlint.com/ads.txt | grep -iE '^(http/|location:)'
curl -sSI https://jsonlint.com/json-syntax-error | grep -iE '^(http/|location:)'
curl -sSI https://jsonlint.com/benefits-of-using-a-json-beautifier | grep -iE '^(http/|location:)'
curl -sSI https://jsonlint.com/icons/icon-hires.png | grep -iE '^(http/|location:)'

# Immutable /_astro/* caching & dataset CORS
curl -sSI https://jsonlint.com/datasets/countries.json | grep -iE '^(http/|cache-control|access-control-allow-origin)'
curl -sSI https://jsonlint.com/llms.txt | grep -iE '^(http/|content-type|cache-control)'

# 404 returns 404 status with custom static 404.html
curl -sSI https://jsonlint.com/this-page-does-not-exist | head -n 5
```

Finally, check **Workers & Pages → `jsonlint` → Metrics**: confirm **Worker Invocations = 0** while static asset requests serve normally. Once confirmed for 24–48 hours, decommission the old `ready.dev` project.
