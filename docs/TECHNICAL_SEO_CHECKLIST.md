# JSONLint Technical SEO & Internal Linking Checklist

A practical, "good old-fashioned" technical SEO, internal linking, and launch verification checklist tailored specifically to **jsonlint.com** running on **Astro 7 (static output) + Cloudflare Workers Static Assets** (`0` Worker invocations).

> **Status legend:**
> - `[x]` Implemented & enforced automatically in the codebase / build pipeline
> - `[ ]` Post-DNS-cutover verification in Cloudflare & Google Search Console

---

## Quick Verification Commands

Run the full automated build + Cloudflare + SEO gate before every deploy:

```bash
# 1. Typecheck + build static site + verify Cloudflare limits + strict Technical SEO & Link-Graph audit
npm run typecheck && npm run build   # runs: astro build && npm run verify:dist && npm run seo:audit

# 2. Run the Technical SEO & Internal Link-Graph audit standalone (human-readable report)
node scripts/seo-audit.mjs

# 3. CI / pre-deploy strict gate (exits non-zero on ANY SEO error)
npm run seo:audit                    # runs: node scripts/seo-audit.mjs --strict

# 4. Regenerate all 104 tailored 1200x630 PNG OpenGraph cards
npm run generate:og                  # runs: node scripts/generate-og.mjs

# 5. Machine-readable JSON output for diffing link-graph metrics across releases
node scripts/seo-audit.mjs --json
```

| Script | File | What It Enforces |
| --- | --- | --- |
| `npm run verify:dist` | `scripts/verify-dist.mjs` | Root files (`404.html`, `robots.txt`, `sitemap.xml`, `llms.txt`, `_redirects`, `_headers`), sitemap-to-HTML parity, canonical tags, single `<h1>`, valid JSON-LD, `/_astro/*` asset integrity, `og:image` file existence, zero `ready.dev` links, zero `<astro-island>` on static content pages, `X-Robots-Tag: noindex`, and Cloudflare Static Assets cost/size limits. |
| `npm run seo:audit` | `scripts/seo-audit.mjs` | Internal link integrity (404s, `_redirects` chain hits, trailing slashes, `.html` links), `?url=`/`?json=` `rel="nofollow"` crawl-budget hygiene, BFS link-graph click depth & orphan detection, duplicate titles/descriptions/H1s, length budgets, backticks/double-escaped entities, `<main>` heading hierarchy, anchor text quality, thin-content floor, JSON-LD `@type` coverage, and custom OG card coverage. |

---

## 1. Internal Linking & Hub-and-Spoke Architecture

Strong internal linking concentrates PageRank on high-intent tool pages, keeps crawl depth flat, and turns editorial Learn traffic into tool usage.

- [x] **Centralized 72-tool topical graph (`src/lib/tool-graph.ts`)** — Single source of truth covering the root `/` JSON Validator plus all 71 dedicated tool routes across 5 topical silos:
  - `validators` (`/tools#validators`, 19 tools)
  - `view-query` (`/tools#view-query`, 10 tools — includes `/json-to-chart`)
  - `converters` (`/tools#converters`, 21 tools)
  - `code-generators` (`/tools#code-generators`, 14 tools)
  - `workflows` (`/tools#workflows`, 8 tools)
- [x] **16 symmetric bidirectional reverse-tool pairs (`inverseHref`)** — Every paired converter/utility links reciprocally to its inverse (`json-to-csv` ↔ `csv-to-json`, `json-to-excel` ↔ `excel-to-json`, `json-to-yaml` ↔ `yaml-to-json`, `json-to-toml` ↔ `toml-to-json`, `json-to-xml` ↔ `xml-to-json`, `json-to-sql` ↔ `sql-to-json`, `json-to-toon` ↔ `toon-to-json`, `yaml-to-xml` ↔ `xml-to-yaml`, `json-escape` ↔ `json-unescape`, `json-minify` ↔ `json-formatter`, `yaml-validator` ↔ `yaml-formatter`, `xml-validator` ↔ `xml-formatter`, `json-schema` ↔ `json-schema-generator`, `json-to-zod` ↔ `json-schema-to-typescript`, `json-diff` ↔ `json-merge`, `json-stringify` ↔ `json-parser`).
- [x] **Guaranteed peer link floor (`>= 4` contextual inbound links per tool)** — Every tool in `src/lib/tool-graph.ts` exposes 6 non-self, non-duplicate topical-silo neighbor links (`relatedHrefs`) plus 2–3 relevant Learn guide / `/errors` links (`relatedGuides`), guaranteeing every single tool receives at least 4–13 contextual peer links (zero isolated or under-linked tools).
- [x] **Zero-JS Tool Cross-Link Component (`src/components/RelatedTools.astro`)** — Renders the Reverse/Paired Tool highlight banner, 6-card Related Developer Tools grid, category hub link (`/tools#<category>`), and Related Guides & References strip with zero client-side JavaScript.
- [x] **Zero-JS Editorial-to-Tool Conversion Box (`src/components/ArticleToolsBox.astro`)** — Maps every Learn guide slug (25 guides + category fallbacks) via `getToolsForArticle()` to 3–4 contextually matched client-side tools so high-volume informational guides pass internal authority directly into money tool pages.
- [x] **Visible breadcrumbs matching `BreadcrumbList` schema (`getToolBreadcrumbs` + `src/components/Breadcrumbs.astro`)** — Standardizes the 3-level hierarchy `Home → Tools → Category → Tool` across both visible HTML and JSON-LD.
- [x] **Click depth `<= 3` and zero orphan pages** — Verified automatically by BFS from `/` in `scripts/seo-audit.mjs` (flags unreachable indexable pages as `ERROR`, depth `> 3` as `WARN`, and `< 3` unique referring pages as `WARN`).
- [x] **Descriptive, keyword-rich anchor text** — Enforced by `scripts/seo-audit.mjs` (flags empty anchors missing `aria-label`/`title` and weak generic phrases like `"click here"`, `"read more"`, `"learn more"`, `"here"`).
- [x] **Layout & hub wiring complete** — `<RelatedTools canonicalPath={canonicalPath} />` and `<Breadcrumbs items={getToolBreadcrumbs(canonicalPath, heading)} />` wired into `src/layouts/ToolLayout.astro`; section `id` anchors (`validators`, `view-query`, `converters`, `code-generators`, `workflows`) driven directly from `src/lib/tool-graph.ts` in `src/pages/tools.astro`; `<ArticleToolsBox slug={data.slug} category={data.category} />` rendered on every Learn guide and rotated ring-linked Related Datasets rendered on every dataset page in `src/pages/[...slug].astro`. Verified **max click depth = 2**, **0 orphans**, **0 pages < 5 inbound refs** across all 190 canonical pages.

---

## 2. Crawlability, Indexation & Crawl Budget

Keep Googlebot spending 100% of its crawl budget on canonical, indexable HTML pages rather than query parameters, raw JSON assets, or redirect chains.

- [x] **`robots.txt` (`public/robots.txt`)** — Cleanly allows crawling of all site routes and declares `Sitemap: https://jsonlint.com/sitemap.xml`.
- [x] **Prerendered XML Sitemap with 100% real `<lastmod>` (`src/pages/sitemap.xml.ts`)** — Emits canonical, trailing-slash-free `https://jsonlint.com/...` URLs with real `YYYY-MM-DD` `<lastmod>` dates on **100% (`190/190`)** of URLs: all 78 static tool/hub pages and 35 `/errors*` pages resolve real commit dates via a single fast batched `git log` lookup (with `fs.statSync` mtime fallback), while all 25 Learn guides (excluding `/privacy`) and 52 datasets use frontmatter `updated`/`lastUpdated` first (with git date fallback). Verified for 1:1 parity against `dist/` in both `scripts/verify-dist.mjs` and `scripts/seo-audit.mjs`.
- [x] **Clean canonical URLs without trailing slashes** — `astro.config.mjs` sets `trailingSlash: 'never'` and `build.format: 'file'`; `wrangler.jsonc` sets `assets.html_handling: "drop-trailing-slash"`; `src/lib/seo.ts` (`buildCanonicalUrl`) enforces self-referencing canonical URLs without trailing slashes (except root `/`).
- [x] **`X-Robots-Tag: noindex` for non-HTML assets (`public/_headers`)** — Blocks raw assets from cluttering the Google index while keeping them fetchable/crawlable:
  - `/_astro/*` → `Cache-Control: public, max-age=31536000, immutable` + `X-Robots-Tag: noindex`
  - `/datasets/*.json` → `Access-Control-Allow-Origin: *` + `X-Robots-Tag: noindex`
  - `/images/*` → `X-Robots-Tag: noindex`
- [x] **Parameterized validator link hygiene (`?url=` / `?json=`)** — `scripts/seo-audit.mjs` audits every internal `<a href>` containing `?url=` or `?json=` and errors if `rel="nofollow"` is missing so Googlebot never wastes crawl budget crawling parameterized duplicates of `/`.
- [x] **Zero internal redirect chains & `.html` links** — `scripts/seo-audit.mjs` checks every internal `<a href>` against `public/_redirects`, trailing slashes, `.html` suffixes, and `http://` links.
- [x] **Proper 404 & off-domain lockouts** — `src/pages/404.astro` renders `noindex, follow` with helpful recovery links; `wrangler.jsonc` enforces `not_found_handling: "404-page"`, `workers_dev: false`, and `preview_urls: false` (verified by `scripts/verify-dist.mjs`).
- [x] **Crawl-budget cleanup verified (`0` issues)** — All internal `/?url=` and `/?json=` links across `src/components/SeoContent.astro`, `src/pages/[...slug].astro`, and rendered Markdown (`src/lib/markdown.ts`) carry `rel="nofollow"`; broken `/json5-to-json` link in `src/pages/json-repair.astro` fixed to `/jsonc-to-json`. Verified `0` broken links, `0` redirect-chain hits, and `0` un-nofollowed parameterized links across `28,413` internal links.
- [x] **Cloudflare Edge Redirects & Protocols** — Configured at the Cloudflare zone edge: **HTTP/3 (QUIC)**, **Early Hints (103)**, **Minimum TLS 1.2**, **Always Use HTTPS**, single-hop `www` → apex `301` redirect, and a **301 trailing-slash Redirect Rule** (`https://jsonlint.com/*/` → `301` `https://jsonlint.com/$1`) replacing Workers Static Assets' default `308` for cleanest canonical equity transfer.

---

## 3. On-Page & SERP CTR Mechanics

Every indexable page should target one clear search intent with clean metadata, zero cannibalization, valid heading outlines, and high-CTR social previews.

- [x] **Title & Meta Description budgets** — `src/lib/seo.ts` appends ` | JSONLint` consistently via `formatPageTitle()`. `scripts/seo-audit.mjs` checks:
  - `0` duplicate `<title>`, `0` duplicate `<meta name="description">`, `0` duplicate `<h1>` across all indexable pages
  - Title length target: **25–65 chars** (strictly `<= 54` chars before ` | JSONLint`)
  - Meta description length target: **90–162 chars** (sweet spot: 125–158 chars)
- [x] **Zero literal backticks & double-escaped entities** — Both `scripts/verify-dist.mjs` and `scripts/seo-audit.mjs` reject backticks (`` ` ``, `&#96;`, `&#x60;`) in `<title>`/`<meta>`/`<h1>` and reject double-escaped HTML entities (`&amp;amp;`, `&amp;#x26;`, `&#x26;` in metadata/headings).
- [x] **Strict heading hierarchy (`h1` → `h2` → `h3`)** — Exactly one `<h1>` per page (`ERROR` if `!= 1`) and zero skipped heading levels inside `<main>` (e.g. `h1 → h3` flagged as `WARN` by `scripts/seo-audit.mjs`).
- [x] **Zero keyword cannibalization across closely related tools** — Differentiated intents and H1s across paired pages (e.g., `/` JSON Validator vs `/json-formatter` JSON Formatter vs `/json-pretty-print` Pretty Print; `/yaml-validator` vs `/yaml-formatter`; `/xml-validator` vs `/xml-formatter`; `/json-diff` vs `/json-schema-diff` vs `/json-i18n-diff`).
- [x] **100% `FAQPage` coverage with 1:1 visible HTML parity across all dedicated tool pages** — Every dedicated tool page (`70` `ToolLayout.astro` pages + `/json-formatter` = 71/71 dedicated tools) emits `FAQPage` JSON-LD matching the exact visible `<h2>Frequently Asked Questions</h2>` + `<h3>` Q&A pairs rendered in `<div class="prose-custom">`.
- [x] **100% tailored `1200×630` OpenGraph PNG cards (`scripts/generate-og.mjs` + `src/lib/og-images.ts`)** — **104** high-contrast branded PNG cards in `public/images/og/*.png` covering every hub, all 72 tools, all 25 Learn guides, `/about`, `/json-formatter/chrome-extension`, plus `/errors/*` (`errors.png`) and `/datasets/*` (`datasets.png`), with `og:image:width`/`og:image:height`/`og:image:alt` and automatic route resolution (**100% custom OG coverage across all 190 canonical pages**).
- [x] **Thin-content floor (`>= 200` words on indexable pages)** — Every tool page includes 500–850 words of developer documentation, examples, and FAQs; every dataset page includes auto-rendered schema tables and fetch/Python/cURL usage snippets; `scripts/seo-audit.mjs` flags any indexable page below 200 words.
- [x] **On-page hygiene verified (`0` errors, `0` warnings)** — Resolved all 6 tool widget `h1 → h3` heading skips, deduplicated `E025`/`W001` `<h1>` tags (`{code}: {title}`), fixed weak `"Learn More"` anchor in `python-json.md`, trimmed all title/meta descriptions to target length budgets, and achieved **100% tailored `/images/og/*.png` coverage** across all 190 canonical pages.

---

## 4. Structured Data & Entity Graph

Structured data is emitted at build time as validated JSON-LD via `src/components/JsonLd.astro` + `serializeJsonLd()` (`src/lib/seo.ts`, escaping `<` as `\u003c`).

- [x] **Homepage Entity Graph (`src/pages/index.astro`)** — Connected `@graph` linking `WebSite` (`#website`), `Organization` (`#organization`, with `sameAs` to `@jsonlint/core` on GitHub), and `WebApplication` (`#webapp`) via stable `@id` URIs.
- [x] **Tool Pages (`src/layouts/ToolLayout.astro` & `src/pages/json-formatter.astro`)** — Emits `WebApplication` (`isAccessibleForFree: true`, `$0` `Offer`, `DeveloperApplication`), `BreadcrumbList`, and 1:1 `FAQPage` (**100% coverage across all 71 dedicated tool pages**) in a unified `@graph`.
- [x] **Learn Guides (`src/pages/[...slug].astro`)** — Emits Google Rich Results–compliant `Article` (`author: Todd Garland`, `publisher` linked via `@id: https://jsonlint.com/#organization` with raster `512×512` PNG `android-chrome-512x512.png` logo, `image: [...]` resolved via `resolveOgImageForPath()`, `mainEntityOfPage`, `dateModified`) + `BreadcrumbList`.
- [x] **Error Reference Pages (`src/pages/errors/[code].astro`)** — Emits Google Rich Results–compliant `TechArticle` (`about`, `keywords`, `image: [...]` via `resolveOgImageForPath()`, `author` & `publisher` linked via `@id: https://jsonlint.com/#organization` with raster `512×512` PNG logo) + `BreadcrumbList`.
- [x] **Dataset Pages (`src/pages/[...slug].astro`)** — Emits `Dataset` (`isAccessibleForFree: true`, `license`, `keywords`, `dateModified`, `creator` linked via `@id: https://jsonlint.com/#organization`, `DataDownload` distribution pointing to raw `.json`) + `BreadcrumbList`.
- [x] **Directory / Hub Pages (`tools.astro`, `learn.astro`, `datasets.astro`, `errors.astro`)** — Emit `CollectionPage` wrapping a positioned `ItemList` + `BreadcrumbList`.
- [x] **Product & Brand Pages (`pro.astro`, `about.astro`)** — Emit `SoftwareApplication` (macOS pricing & App Store offer) and `AboutPage` (`Person` entity) + `BreadcrumbList`.
- [x] **Automated JSON-LD validation** — `scripts/verify-dist.mjs` validates JSON parsing and enforces `>= 1` JSON-LD block on every canonical page (except `404` and `privacy`); `scripts/seo-audit.mjs` tracks full `@type` coverage across the site.
- [x] **`@id` unification, raster PNG publisher logos & breadcrumb parity complete** — Unified `https://jsonlint.com/#organization` across `index.astro`, `ToolLayout.astro`, `Article`, `TechArticle`, and `Dataset` (`creator`), replaced all SVG publisher logos with `512×512` raster PNG (`android-chrome-512x512.png`) and added `image` arrays on `Article`/`TechArticle`; `ToolLayout.astro` and `errors/[code].astro` render matching visible breadcrumbs and `BreadcrumbList` JSON-LD.

---

## 5. Core Web Vitals & Technical Speed

Fast, low-JS static delivery directly boosts CWV signals (LCP, INP, CLS) while keeping infrastructure cost at **$0/month**.

- [x] **Zero-JS Static Content Pages** — Learn guides, `/tools`, `/about`, `/pro`, `/errors`, `/errors/*`, `/json-formatter/chrome-extension`, and `/404` ship **0 `<astro-island>` tags** (enforced automatically by `scripts/verify-dist.mjs`).
- [x] **INP Optimization across all 72 Interactive Tools (`LazyJsonEditor`)** — All 72 tools (including all 36 legacy tool components migrated off eager `JsonEditor`) use `src/components/react/LazyJsonEditor.tsx`, rendering an immediate zero-INP native `<textarea>` on mobile `< 768px` (with opt-in "Code Editor" toggle) and deferring Monaco Editor hydration until idle/interaction on desktop `>= 768px`, eliminating main-thread blocking on first paint site-wide.
- [x] **CLS Prevention** — Fixed dimensions and `contain: layout style` reserved for all BuySellAds zones (`#bsa-zone_1570746984891-3_123456`, `#bsa-zone_1605730077127-6_123456`, `.native-ad-container`) in `src/styles/globals.css`, plus pre-paint inline theme & width initialization in `src/layouts/BaseLayout.astro` (zero FOUC / layout shift).
- [x] **Build-Time Syntax Highlighting (Shiki)** — Markdown code blocks in `src/lib/markdown.ts` are highlighted at build time with dual light/dark themes (`jsonlint-light.json` / `jsonlint-dark.json`) — zero client-side highlighter bundle on article pages.
- [x] **Self-Hosted Fonts & Deferred Third-Party Scripts** — Inter and JetBrains Mono are bundled locally via `@fontsource/*` (no render-blocking Google Fonts round-trips). Fullres shadow analytics uses `<script defer>` and BSA Optimize/Monetization load after `window.load` / `requestIdleCallback`.
- [x] **Cloudflare Workers Static Assets & Edge Speed (`wrangler.jsonc`)** — No `"main"` Worker entrypoint (`0` Worker invocations, unmetered edge caching, immutable `/_astro/*` headers, `< 20,000` files & `< 25 MiB`/file enforced by `scripts/verify-dist.mjs`), paired with Cloudflare **HTTP/3 (QUIC)**, **Early Hints (103)**, and **Minimum TLS 1.2**.
- [x] **Hover Link Prefetching (`astro.config.mjs`)** — `prefetchAll: true` with `defaultStrategy: 'hover'` makes navigating across tools feel instant without wasting bandwidth on mobile.

---

## 6. Backlink Equity & Redirect Recovery

Preserve 15+ years of accumulated domain authority and high-DR historical links without losing equity to 404s or redirect chains.

- [x] **DR 100 `/jison/*` Backlink Recovery (`public/_redirects`)** — Captures both exact `/jison` and wildcard `/jison/*` legacy paths with edge `301` redirects to `/` (`0` Worker invocations).
- [x] **Legacy Content & URL 301 Map (`public/_redirects`)** — Preserves historical links with direct single-hop `301`s:
  - `/benefits-of-using-a-json-beautifier` → `/json-formatter`
  - `/common-mistakes-in-json-and-how-to-avoid-them` → `/json-parse-error`
  - `/json-syntax-error` → `/json-parse-error`
  - `/privacy-policy.html` → `/privacy`
  - `/documentation` → `/learn`
  - `/how-it-works` → `/about`
  - `/compare` → `/json-diff`
  - `/home`, `/JSONLint`, `/json` → `/`
  - `/icons/icon-hires.png` → `/images/android-chrome-512x512.png`
  - `/ads.txt` → `https://cdn4.buysellads.net/pub/jsonlint.ads.txt`
- [x] **Automated Redirect Target Verification** — `scripts/verify-dist.mjs` confirms every internal target in `public/_redirects` exists in `dist/`; `scripts/seo-audit.mjs` confirms zero internal `<a>` links wastefully point at redirect sources.
- [x] **AI Search & LLM Discovery (`public/llms.txt`)** — Clean Markdown index of all JSONLint tools, converters, guides, datasets, and error references served with `Content-Type: text/plain; charset=utf-8` (`public/_headers`).
- [x] **100% `llms.txt` & `sitemap.xml.ts` sync complete** — All **72 tools**, **25 Learn guides**, `/json-formatter/chrome-extension`, `/pro`, `/about`, `/tools`, `/learn`, `/datasets` (52 datasets), and `/errors` (34 error codes) are synced in `public/llms.txt` (`0` missing canonical routes outside dataset/error detail hubs) with `<link rel="alternate" type="text/plain" href="/llms.txt">` in `src/layouts/BaseLayout.astro`, and `src/pages/sitemap.xml.ts` emits real `YYYY-MM-DD` `<lastmod>` on **100% (`190/190`)** of canonical sitemap URLs.

---

## 7. Post-Cutover Cloudflare + GSC Launch Verification Checklist

Run through every item immediately after deploying to Cloudflare Workers Static Assets and switching apex DNS from `ready.dev`.

### A. Cloudflare Edge, TLS & HTTP Checks
- [x] Zone edge protocols & canonical rules enabled in Cloudflare: **SSL/TLS = Full (strict)**, **Minimum TLS 1.2**, **Always Use HTTPS = On**, **HTTP/3 (QUIC) = On**, **Early Hints (103) = On**, single-hop `www` → apex `301` Redirect Rule, and **301 trailing-slash Redirect Rule** (`/*/` → `301` `/*`).
- [ ] Verify live `curl -I` edge responses after final deploy:
  - `https://jsonlint.com/` → `200`, `text/html`, HTTP/3 `alt-svc`, security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options: SAMEORIGIN`)
  - `http://www.jsonlint.com/` & `https://www.jsonlint.com/` → single-hop `301` to `https://jsonlint.com/`
  - `https://jsonlint.com/tools/` → `301` to `/tools` (trailing-slash Redirect Rule)
  - `https://jsonlint.com/jison/docs/` → `301` to `/`
  - `https://jsonlint.com/json-syntax-error` → `301` to `/json-parse-error`
  - `https://jsonlint.com/ads.txt` → `301` to BuySellAds `jsonlint.ads.txt`
  - `https://jsonlint.com/datasets/http-status-codes.json` → `200`, `Access-Control-Allow-Origin: *`, `X-Robots-Tag: noindex`
  - `https://jsonlint.com/_astro/<bundle>.js` → `200`, `Cache-Control: public, max-age=31536000, immutable`, `X-Robots-Tag: noindex`
  - `https://jsonlint.com/nonexistent-check-404` → `404` serving branded `404.html` with `noindex, follow`
- [ ] Confirm in **Cloudflare Dashboard → Workers & Pages → `jsonlint` → Metrics** that **Worker Invocations = 0** (all traffic served via Static Assets).

### B. Google Search Console (GSC) & Indexing
- [ ] Submit `https://jsonlint.com/sitemap.xml` in GSC → **Sitemaps** and confirm status **Success** with all discovered URLs matching `dist/sitemap.xml` count.
- [ ] Inspect 5 key templates via GSC **URL Inspection → Test Live URL**:
  - Homepage (`/`)
  - Flagship Wave 3 tool (`/json-to-toon`, `/jq-playground`, `/sql-formatter`)
  - New Learn guide (`/json-vs-toon-llm-token-benchmarks`)
  - New Dataset page (`/datasets/llm-models`)
  - Error code page (`/errors/E008`)
- [ ] Verify **GSC → Settings → Crawl Stats** shows stable or faster average response time (edge TTFB < 100 ms) and declining 404/3xx share after cutover.
- [ ] Monitor **GSC → Indexing → Pages** weekly for 30 days: verify zero spikes in *"Alternate page with proper canonical tag"*, *"Crawled – currently not indexed"*, or *"Not found (404)"* (especially `?url=` / `?json=` parameterized URLs).

### C. Rich Results, Social Cards & Core Web Vitals
- [ ] Validate structured data in [Google Rich Results Test](https://search.google.com/test/rich-results) for a tool page (`WebApplication` + `BreadcrumbList` + `FAQPage`), Learn guide (`Article` + `BreadcrumbList`), Dataset (`Dataset` + `BreadcrumbList`), and Error code (`TechArticle` + `BreadcrumbList`).
- [ ] Test OpenGraph `1200×630` card rendering in Twitter/X Card Validator, LinkedIn Post Inspector, and OpenGraph.xyz for `/`, `/json-to-toon`, `/jq-playground`, and `/tools`.
- [ ] Run [PageSpeed Insights](https://pagespeed.web.dev/) (Mobile + Desktop) on `/`, `/json-formatter`, `/python-json`, and `/tools` and confirm:
  - **LCP** `< 2.5s` (target `< 1.5s`)
  - **INP** `< 200ms` (target `< 100ms`)
  - **CLS** `< 0.1` (target `< 0.02`)
- [ ] Run a post-cutover crawl in Ahrefs Site Audit or Screaming Frog to confirm 0 broken internal links, 0 redirect chains, max click depth `<= 3`, and 100% canonical alignment.
