# consent-scan: design (v0)

## Goal
A developer adds a pixel, analytics tag or embed to a site. The next build detects it, classifies it,
blocks it until consent, and updates the privacy policy text. No manual list of scripts to maintain.

## Why it does not exist yet
Open-source consent libraries (vanilla-cookieconsent, Klaro, tarteaucitron, open-consent) are banners.
The developer lists services and marks scripts by hand; a forgotten script silently loads without
consent. Paid tools (Cookiebot, CookieYes) crawl the live site and write the policy, but are closed
and subscription based. Nobody covers the build-time, in-repo version.

## Shape
npm dev dependency, TypeScript (strict), zero runtime dependencies, tests with node:test, MIT, Node >= 20. Works on the build output folder, so it is
framework independent (Astro, Vite, Next static export, plain HTML, PHP templates later).

### Commands
- `init`: writes `consent.config.json`, adds scripts to `package.json`.
- `scan`: walks the build folder, parses HTML (and inline scripts / linked JS for known loaders),
  prints every third-party resource found and its classification.
- `generate`: writes the banner config, a cookie table and a privacy-policy section (English only in v1; see docs/adding-a-language.md).
- `check`: for `postbuild` and CI. Exit code 1 if any third-party resource is unclassified or if a
  blocked script is still loaded without the consent attribute.

### Detection (v1, static)
- `<script src>`, inline `<script>` snippets (fingerprints: gtag, fbq, hj, _paq ...),
  `<iframe src>`, `<img>` / `<noscript>` tracking pixels, `<link rel=preconnect|stylesheet>` to
  third parties (fonts count: IP address leaves the site).
- Match by domain and snippet fingerprint against the tracker database.
- Optional later pass (`scan --browser`): headless browser loads the pages and records network
  requests and cookies set, to catch scripts injected at runtime.

### Tracker database (implemented: Open Cookie Database via `update-db`)
Bundled JSON, built from open data: Open Cookie Database (cookie names, purpose, duration),
Disconnect tracker list, service lists from tarteaucitron. Each entry: id, name, provider,
domains, fingerprints, default category, cookies, purpose text, retention, privacy-policy URL.
Licences of every source are checked before bundling. Unknown resources are never guessed:
they are listed as `unclassified` and fail `check`.

### Categories
necessary, preferences, analytics, marketing, embedded-media. Per service on/off, so granular
permissions work. Necessary resources need no consent but still appear in the policy.

### Config file `consent.config.json` (committed, never overwritten)
Site URL, languages, controller details (name, address, contact, DPO optional), per-service
overrides (category, enabled, custom purpose text), ignore list. New findings are appended as
`unclassified` until a human decides.

### Output
- `consent/banner.config.js` for vanilla-cookieconsent (first adapter; Klaro maybe later).
- `consent/cookies.json` (machine readable) and `consent/policy.<lang>.html|md` (policy section,
  cookie table).
- Script blocking: scan rewrites nothing in the build. It prints or applies the `type="text/plain"`
  `data-category` markup via an optional `transform` step so blocking is real, and `check` verifies it.
- Google Consent Mode v2 defaults emitted when Google tags are detected.

### Not in v1
Runtime crawling, WordPress plugin, hosted dashboard, cookie lifetime measurement, legal advice.
README states clearly: generated text is a template, the site owner is responsible.

## Milestones
1. (done) Fixture sites + HTML scanner + tracker DB with ~30 common services (GA4, GTM, Meta Pixel,
   YouTube, Vimeo, Hotjar, Clarity, Google Fonts, Maps, Stripe, Mailchimp, ...).
2. `check` with exit codes and readable report; GitHub Action example.
3. Banner config + script blocking for vanilla-cookieconsent.
4. Policy generator, English only in v1, with a guide for adding languages (docs/adding-a-language.md).
5. (done) `consent-scan runtime`: headless browser pass, before consent / accept / reject.
6. Publish to npm after review by the owner.

## Open questions
- Name: `consent-scan` is free on npm (checked 2026-12-15).
- Does the policy generator emit Markdown, HTML or both? Proposed: both.
- Which tracker data sources are licence-compatible with MIT bundling.
