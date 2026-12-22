# consent-scan

[![npm](https://img.shields.io/npm/v/consent-scan)](https://www.npmjs.com/package/consent-scan) [![CI](https://github.com/cdpas/consent-scan/actions/workflows/ci.yml/badge.svg)](https://github.com/cdpas/consent-scan/actions/workflows/ci.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**A free, local alternative to iubenda and Cookiebot for static sites and SPAs.** [Website and docs](https://cdpas.github.io/consent-scan/) · [Live demo](https://cdpas.github.io/consent-scan/demo/) · [npm](https://www.npmjs.com/package/consent-scan)

Build-time consent scanner for frontend projects. It reads your **built site**, finds every
third-party script, iframe, pixel and font (also in stylesheets), and keeps three things in sync with it:

1. the **banner config** for [vanilla-cookieconsent](https://github.com/orestbida/cookieconsent) v3 (one switch per category, and under each one a table of its services, their purpose and their cookies with durations),
2. the **cookie table / privacy-policy section** (what each service is, who runs it and in which country, which cookies, how long),
3. a **build check** that fails when something is loaded without consent or is not classified yet.

**What the check sees:** tags, inline scripts and stylesheets of your pages, and the addresses written in your JavaScript files. It reads files,
it does not run them: a tracker that a tag manager or another third-party script adds is only seen by [`consent-scan runtime`](#runtime-scan-does-the-banner-really-work-in-a-browser),
which opens the pages in a real browser. Use both before you go live.

In the browser, visitors are [asked again](#the-simple-way-consentinitjs-banner-consent-mode-delayed-tags-embeds) when you add a service, and marketing stays off for browsers that send the
[Global Privacy Control](https://globalprivacycontrol.org/) signal ("do not sell or share my data"). An optional [consent log](#consent-log-optional) keeps proof of each choice on your own
PHP hosting, with one setting and no outside service. `migrate` helps you move an existing site.

<p align="center">
  <img src="https://raw.githubusercontent.com/cdpas/consent-scan/main/.github/images/banner.png" alt="A demo site with the generated cookie banner and a YouTube embed waiting for consent" width="100%">
</p>
<p align="center">
  <img src="https://raw.githubusercontent.com/cdpas/consent-scan/main/.github/images/preferences.png" alt="Preferences window: one switch per category, with the services and cookies behind it" width="49%">
  <img src="https://raw.githubusercontent.com/cdpas/consent-scan/main/.github/images/policy.png" alt="Generated cookie policy table: services, providers, purposes and cookies" width="49%">
</p>
<p align="center">
  <img src="https://raw.githubusercontent.com/cdpas/consent-scan/main/.github/images/check.png" alt="The postbuild check fails the build when a tracker loads before consent" width="80%">
</p>

> Status: early version (0.x). The generated policy text is a template built from what
> was detected. It is not legal advice, review it before publishing.

## How the pieces fit

```
 your build ──► consent-scan check ──► fails if a new/unknown/unblocked service appears
                     │
     you fix it ──► consent-scan generate ──► consent/banner.config.js   (used by the banner)
                                              consent/policy.en.html|md  (pasted/imported in your policy page)
                                              consent/cookies.json       (what was found, used by check)
                     │
        commit consent/ ──► next build is green
```

The generated files are **committed to your repo**. That is deliberate: the site build can use them
(the banner and the policy page need them *before* the final build), and `check` fails when they
no longer match what the site loads, so the policy can never silently go stale.

## 1. Add it to your project (5 minutes)

```bash
npm i -D consent-scan vanilla-cookieconsent
npx consent-scan init
```

`init` creates `consent.config.json` and adds these scripts to your `package.json`:

```json
{
  "scripts": {
    "build": "<your existing build>",
    "postbuild": "consent-scan check",
    "consent:scan": "consent-scan scan",
    "consent:build": "consent-scan generate",
    "consent:update": "consent-scan update-db"
  }
}
```

`postbuild` runs automatically after `npm run build`, so the check is part of your normal build and
of any CI pipeline that runs `npm run build` (an existing `postbuild` is kept, the check is added after it).
Yarn 2+ does not run `post...` scripts: put the check in `build` itself, `"build": "<your build> && consent-scan check"`. Open `consent.config.json` and set at least:

```json
{
  "siteUrl": "https://www.your-site.com",
  "buildDir": "dist",
  "controller": { "name": "Your Company Ltd", "address": "1 Main St, Athens", "email": "privacy@your-site.com" }
}
```

`buildDir` is where your build writes the HTML (`dist`, `build`, `out`, `_site`, `public`). If you
leave it empty, those folders are tried in that order.

## 2. Connect it to the cookie banner

Run `npm run build`, then `npm run consent:build`. This writes the `consent/` folder. Load it on every page:

```js
// e.g. src/consent.js (loaded on every page)
import "vanilla-cookieconsent/dist/cookieconsent.css";
import "../consent/theme.css";
import "../consent/init.js";   // starts the banner, loads embeds and delayed tags after consent
```

With Google tags, `consent/head.html` must also be the first thing in `<head>`: see [the simple way](#the-simple-way-consentinitjs-banner-consent-mode-delayed-tags-embeds).
Using Astro? [One line in `astro.config.mjs`](#astro-one-line-in-astroconfigmjs) does all of this.

Add a link so visitors can change their choice later (put it in your footer or on the policy page):

```html
<button type="button" data-cc="show-preferencesModal">Cookie settings</button>
```

Prefer to start vanilla-cookieconsent yourself? `import config from "../consent/banner.config.js"` and `CookieConsent.run(config)`.
You then also handle embeds, delayed tags, Consent Mode and settings buttons that are added after the page has loaded.

The generated config contains only the categories your site really uses, the texts from the
language file, a table under each category listing its services, purposes and cookies (so visitors
see what they agree to without opening the policy), and an `autoClear` list so cookies of a category are removed when consent is withdrawn.

### Make the scripts wait for consent

vanilla-cookieconsent only starts a script when its category is accepted. For that, mark the script
in your HTML. `consent-scan check` tells you exactly which ones are missing:

```html
<!-- before: loads for everyone -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-XXXX"></script>

<!-- after: starts only after "analytics" is accepted -->
<script type="text/plain" data-category="analytics" async src="https://www.googletagmanager.com/gtag/js?id=G-XXXX"></script>
<script type="text/plain" data-category="analytics">
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments)}
  gtag('js', new Date()); gtag('config', 'G-XXXX');
</script>
```

Embeds (YouTube, Maps, ...) use `data-src` instead of `src`; `consent/init.js` sets `src` after consent. Do not give them
the class of a lazy-loading library (`lazyload`, `lozad`), which would load them without asking:

```html
<iframe data-src="https://www.youtube.com/embed/VIDEO_ID" title="Video"></iframe>
```

Category names to use in `data-category`: `analytics`, `marketing`, `preferences`, `embedded-media`.
The category of each detected service is shown by `npx consent-scan scan`.

### Existing site? Let `migrate` find (and fix) the places

On a site that already has trackers, `migrate` reads your **source files** (HTML, Astro, Vue, Svelte,
JSX, Markdown, templates, JS/TS) and lists every script, embed and tracker call that loads before consent,
with file, line and the change to make. `--fix` changes the simple ones: it marks scripts with
`type="text/plain" data-category="..."`, moves iframe `src` to `data-src`, corrects wrong categories, and
converts iubenda and Cookiebot tagging.

```bash
npx consent-scan migrate          # list the places
npx consent-scan migrate --fix    # change scripts and iframes, then review with git diff
```

What it cannot change by itself (packages like `react-ga4`, scripts added from JavaScript, `<noscript>`
pixels, Google Fonts) is listed with what to do. After that come the things to check for your privacy policy: form services
(Formspree, EmailJS, ...), Google Tag Manager containers, and code that saves data in the browser before consent. Step by step, including leaving iubenda or Cookiebot:
[docs/migration.md](docs/migration.md).

## 3. Put the findings into your cookie policy page

`generate` writes the policy section in two formats, per language:

| File | Use it when |
|---|---|
| `consent/policy.en.html` | your page is HTML/Astro/PHP/React: insert it as-is |
| `consent/policy.en.md`   | your page is Markdown/MDX |

It contains the intro, who the controller is (from `consent.config.json`), and a table with
category, service, provider, country, purpose, and cookie names with their durations, plus a link to each
provider's privacy policy. `consent/theme.css` styles the table and lets it scroll on phones; your own CSS wins. It is regenerated every time, so do not edit it by hand: change
`consent.config.json` instead (see "Adjust the results" below).

Include it in your policy page:

```astro
---
// Astro: src/pages/cookies.astro
import policy from "../../consent/policy.en.html?raw";
---
<h1>Cookie policy</h1>
<p>Your own text above the generated part ...</p>
<Fragment set:html={policy} />
```

```js
// Vite / any bundler
import policy from "../consent/policy.en.html?raw";
document.querySelector("#cookie-policy").innerHTML = policy;
```

```jsx
// React / Next (server component or build time)
import { readFileSync } from "node:fs";
const policy = readFileSync("consent/policy.en.html", "utf8");
export default () => <div dangerouslySetInnerHTML={{ __html: policy }} />;
```

```php
<?php readfile(__DIR__ . "/consent/policy.en.html"); ?>
```

Plain static HTML: paste the file's content into your policy page, or let a build step copy it in.
You write the rest of the policy page yourself (your own intro, retention, rights of the visitor).
The generated part is the list of services, which is the part that changes whenever a developer
adds a pixel.

## 4. The everyday workflow

A developer adds a Meta Pixel:

1. `npm run build` ends with an error from the `postbuild` check, for example
   `Meta Pixel loads before consent (script in index.html). Block it until consent: ...`
2. They mark the script with `type="text/plain" data-category="marketing"` (step 2 above).
3. `npm run build && npm run consent:build` regenerates `consent/` (banner config, cookie table, policy).
4. They commit the code change **and** the `consent/` folder. The next build and the CI are green.

If the build says `consent/ is missing or out of date`, step 3 is all you need. New pages alone never cause it, only
other services, cookies or languages. After a change of texts or colours, `check` prints a note to run step 3.

### In CI (GitHub Actions)

No extra step is needed when your pipeline runs `npm run build`, because `postbuild` runs the check.
To run it as its own step:

```yaml
- run: npm ci
- run: npm run build        # includes postbuild: consent-scan check
```

For pull requests, the [consent-scan check action](https://github.com/marketplace/actions/consent-scan-check)
builds the site, runs the static check **and** the browser check (nothing before consent, nothing after
"Reject all"), and writes the result to the job summary:

```yaml
name: Consent check
on: [pull_request]
jobs:
  consent:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: cdpas/consent-scan-action@v1   # options: build, working-directory, url, ...
```

## The simple way: `consent/init.js` (banner, Consent Mode, delayed tags, embeds)

`generate` also writes a ready-to-use set of files, so a site needs three small additions:

```astro
---
import consentHead from "../../consent/head.html?raw";   // 1. first thing in <head>
---
<head>
  <Fragment set:html={consentHead} />
  ...
  <script>                                                // 2. banner + logic (bundled)
    import "vanilla-cookieconsent/dist/cookieconsent.css";
    import "../../consent/theme.css";
    import "../../consent/init.js";
  </script>
</head>
```

**Plain HTML, without a bundler:** copy `cookieconsent.css` and `cookieconsent.esm.js` from `node_modules/vanilla-cookieconsent/dist/` to a
`vendor/` folder of your site, publish the `consent/` folder with it, and put this in `<head>` (after the content of `consent/head.html`):

```html
<link rel="stylesheet" href="/vendor/cookieconsent.css">
<link rel="stylesheet" href="/consent/theme.css">
<script type="importmap">{ "imports": { "vanilla-cookieconsent": "/vendor/cookieconsent.esm.js" } }</script>
<script type="module" src="/consent/init.js"></script>
```

| File | What it does |
|---|---|
| `consent/head.html` | tiny inline script that must run first: queue for tags that wait for consent, and **Google Consent Mode v2** defaults (everything denied) when Google tags are detected |
| `consent/init.js` | starts the banner, sends Consent Mode updates when the visitor chooses, runs tags that waited, loads embeds, adds a floating cookie button |
| `consent/theme.css` | your colours (from `theme` in `consent.config.json`) and the floating button style |

**Tags that your own code loads later** (for example "after the first scroll"): wrap them so they start only
after the category is accepted. Calls made before the banner code has loaded are queued.

```js
window.consentScan.whenAllowed("analytics", function () {
  var s = document.createElement("script");
  s.src = "https://www.googletagmanager.com/gtag/js?id=G-XXXX";
  document.head.appendChild(s);
});
```

`check` reads which part of a script is inside `consentScan.whenAllowed(...)`, with the functions used only there. The rest of the script counts as
running at once. It fails when the category differs from the service's category in the policy (for example a marketing tag released by analytics consent).

When a visitor withdraws a category, `init.js` reloads the page: scripts that already run cannot be stopped, the reload starts the page without them. Their cookies are cleared first, and so are entries in the browser's
storage (`localStorage`, `sessionStorage`) with the name of one of these cookies. Data under other names stays: add the name to `cookies` of a host under `hosts`, or clear it in your own code.

**A new service later:** the choice in the cookie `cc_cookie` remembers which services it was about. When you add a service, visitors
who allowed its category see the banner again with "New since your last choice: ...", and nothing that needs consent loads until they
choose. A new category asks everyone who allowed something. Visitors who rejected everything are not asked again, and removing a
service asks nobody. This works for choices made with 0.8.0 or later: when you upgrade from an older version, publish the upgrade
first and add new services after it.

**Global Privacy Control:** some browsers send a "do not sell or share my data" signal, which California and other US states make
binding. With it, marketing stays off even after "Accept all", and the banner says so; the visitor can still turn marketing on with
its own switch. If someone allowed marketing before turning the signal on, it is switched off without a new banner. The policy
explains this too. To ignore the signal: `"globalPrivacyControl": false`.

**Embeds** (YouTube, Maps, podcasts): use `data-src` instead of `src`. `init.js` shows a short notice with a settings
button and sets `src` once "embedded-media" is accepted (also for iframes added later by Vue/React):

```html
<iframe data-src="https://www.google.com/maps/embed?..." width="600" height="450"></iframe>
```

**Text:** the banner names the categories your site uses. Set `policyUrl` and it also links to your privacy or cookie page:

```json
{ "policyUrl": "/privacy/" }
```

With several languages: `"policyUrl": { "en": "/privacy/", "it": "/it/privacy/" }`. To change single texts, see [Languages](#languages).

**Colours:** put vanilla-cookieconsent CSS variables under `theme` in `consent.config.json`:

```json
{ "theme": { "--cc-bg": "#ffffff", "--cc-primary-color": "#252a34", "--cc-btn-primary-bg": "#252a34", "--cc-btn-primary-color": "#ffffff" } }
```

(all variables: https://cookieconsent.orestbida.com/advanced/ui-customization.html). Other options: `"floatingButton": false`,
`"googleConsentMode": false`, `"imageHosts": "fail"` (every unknown host needs a decision, also one that only serves pictures; by default those are a note, and only
invisible pictures and addresses like `/pixel` or `/collect` fail).

Things this does **not** do (iubenda does): automatic legal text for the whole privacy policy (only the cookie/service part is
generated), and TCF for ad networks (Google asks for a certified consent tool for AdSense ads in Europe; this is not one). Proof of consent is optional and goes to your own endpoint: see [Consent log](#consent-log-optional).

## Astro: one line in `astro.config.mjs`

```js
import { defineConfig } from "astro/config";
import consentScan from "consent-scan/astro";

export default defineConfig({
  integrations: [consentScan()],
});
```

`npm i -D consent-scan vanilla-cookieconsent`, then `npx consent-scan init` once. The integration:

- puts `consent/head.html` right after `<head>` on every page (Consent Mode defaults and the `consentScan` queue run before any other script), and loads the banner, its CSS, your theme and `consent/init.js`. Remove any manual set-up of those from your layout;
- runs `consent-scan check` after `astro build` and stops the build when a service loads without consent or `consent/` is out of date (then run `npm run consent:build` and commit `consent/`). No `postbuild` script is needed.

Options: `consentScan({ check: "warn" })` reports without stopping the build, `check: false` skips it;
`banner: false` if you wire the banner yourself. With `output: "server"` only prerendered pages are in the build:
check the deployed site too with `npx consent-scan runtime --url https://your-site/`.

## Examples: SSG (Astro) and SPA (Vite / React / Vue)

Two small, working projects are in [`examples/`](examples): [`astro/`](examples/astro) and [`vite-spa/`](examples/vite-spa).
Each has the `package.json` scripts, a layout or `index.html` with a blocked script, the banner
set-up, and a cookie-policy page that shows the generated table. Both were built and checked end to end.

**SSG (Astro, Eleventy, Hugo, Next static export):** the build writes one HTML file per page, so the
scanner sees everything you put in layouts and pages. Astro detail: use `is:inline` on third-party
`<script>` tags (otherwise Astro bundles them and ignores `type="text/plain"`).

**SPA (Vite + React/Vue/Svelte, CRA):** the build writes a single `index.html`. The scanner reads that
file, so declare third-party tags **in `index.html`** with `type="text/plain" data-category`, not in
JavaScript. Trackers that your own JS code loads at runtime (for example an `import` of an analytics
SDK, or `document.createElement("script")`) make the check fail when it finds their address: start those inside
`consentScan.whenAllowed("analytics", ...)` and list the service in `consent.config.json` with `"include": true`,
so the check knows that it waits and the policy lists it. The policy page in an SPA is just a route that renders
`consent/policy.en.html`.

First build in a fresh project: `npx consent-scan init` creates starter files in `consent/` so
the `import ... from "../consent/banner.config.js"` line resolves. After that, the first
`npm run build` tells you to run `npm run consent:build`, and from then on the loop in section 4 applies.

## Cookie names and durations: Open Cookie Database

The short built-in service list only knows a few cookies per service. For real cookie names, durations
and providers, consent-scan uses the public [Open Cookie Database](https://github.com/jkwakman/Open-Cookie-Database)
(Apache-2.0), and keeps a local copy in your project:

```bash
npm run consent:update     # = consent-scan update-db: downloads the CSV, keeps only the platforms
                           #   consent-scan knows (about 90 KB), writes consent/open-cookie-database.json
npm run consent:build      # regenerates the cookie table and policy with the new data
git add consent && git commit -m "Update cookie database"
```

- The database groups cookies by company. For Meta, LinkedIn, Google and others consent-scan takes only the cookies that the service sets on other sites, not the login cookies of facebook.com or linkedin.com.
- "None known" in the table means what it says: no cookie of that service is on record. `consent-scan runtime` shows what a browser really receives.
- The copy lives in `consent/` and is committed, so builds and CI never need the network and give the same result every time.
- `check` does not download anything. After an update it tells you `consent/ is out of date` until you run `consent:build`, so a refresh can never change your policy unnoticed.
- Offline or behind a proxy: download the CSV yourself and run `npx consent-scan update-db --file open-cookie-database.csv`.
- Another source: set `cookieDatabaseUrl` in `consent.config.json`. Long lists are cut after `maxCookiesPerService` (default 15) with "and N more".
- Run the update now and then (for example monthly, or in a scheduled CI job that opens a pull request).

## Sites that already use a consent manager (iubenda, Cookiebot, ...)

Some managers block scripts **in the browser** (iubenda "auto-blocking", Cookiebot automatic mode), so the
static HTML still shows the tags unblocked. consent-scan recognises these (iubenda, Cookiebot, OneTrust,
Usercentrics, CookieYes are in the service list as "necessary") and, when it sees iubenda auto-blocking or
Cookiebot automatic mode, it does not report "loads before consent" and prints a note instead. It still lists
every service, so you can use the generated cookie table for your policy. Set `"blocking": "manual"`
to always check the markup, or `"blocking": "external"` if some other tool does the blocking.
To switch from one of them to consent-scan, see [docs/migration.md](docs/migration.md): `npx consent-scan migrate --fix`
converts their script and iframe tagging.

### Speed: what changes when the banner is your own

Measured on one real Astro site that moved from iubenda to consent-scan (December 2026):

| Before any choice in the banner | iubenda | consent-scan |
|---|---|---|
| Requests to the consent service, per page | 5 to 8 | 0 |
| Data from the consent service, per page | 141 to 155 KB | 0 (banner code: about 18 KB from your own server) |
| Banner visible, slow phone | 3.7 to 5.0 s | 1.1 s |
| Banner visible, fast connection | 0.6 to 0.7 s | 0.4 s |
| First paint, slow phone | 0.82 to 0.84 s | 0.85 to 0.86 s |
| Server response (TTFB) | same | same |

So the page gets lighter and the banner shows sooner, but the first paint does not get faster and TTFB does not change:
no consent banner is involved in how fast your server answers. One site is not a benchmark, measure your own.

<sub>Lab test: both versions of the same two pages on the same machine, 15 loads each with an empty cache in headless Chrome 159, phone-size
screen, median values. Slow phone = 1.6 Mbps, 150 ms latency, 4x slower CPU. iubenda with auto-blocking, loaded from its real servers.</sub>

### Nuxt (SPA or static generate)

Working example: [`examples/nuxt`](examples/nuxt). Three pieces:

```ts
// nuxt.config.ts: the generated head snippet must be the first script in <head>
import { readFileSync, existsSync } from "node:fs";
const head = existsSync("consent/head.html") ? readFileSync("consent/head.html", "utf8") : "";
export default defineNuxtConfig({
  css: ["vanilla-cookieconsent/dist/cookieconsent.css", "~/consent/theme.css"],
  app: { head: { script: [{ innerHTML: head.replace(/^\s*<script>|<\/script>\s*$/g, ""), tagPriority: "critical" }] } }
});
```

```ts
// plugins/consent.client.ts: banner, Consent Mode, delayed tags, embeds
import "~/consent/init.js";
export default defineNuxtPlugin(() => {});
```

```vue
<!-- pages/cookies.vue: the generated policy section -->
<script setup lang="ts">import policy from "~/consent/policy.en.html?raw";</script>
<template><div v-html="policy" /></template>
```

Use `"buildDir": ".output/public"` and run the check after `nuxt generate` (`"postgenerate": "consent-scan check"`).

### Vite / React / Vue / Svelte (single-page app)

Working example: [`examples/vite-spa`](examples/vite-spa). Put `consent/head.html`'s script first in `index.html`,
`import "../consent/init.js"` (plus the two CSS files) in your entry file, and render `consent/policy.en.html` on your policy route.

### Single-page apps: services in your JavaScript

Components render embeds and tags with JavaScript. `check` finds the addresses in your built files, but often not whether that code waits for
consent. It then fails until you say so with `"include": true`. A `consentScan.whenAllowed(...)` around the address itself is recognised without it.
Then run `consent-scan runtime`: it opens the
app, reports every service found only at runtime, and fails when an embed or tag waits for a category the banner does not have
(nobody could ever allow it). List those services in `consent.config.json` so the banner and the policy include them:

```json
{
  "services": { "youtube": { "include": true } },
  "hosts": { "chat.acme.com": { "name": "Acme chat", "category": "preferences", "purpose": "shows the chat box", "include": true } }
}
```

`services` is for the services consent-scan knows, `hosts` for any other.

## Known services

`data/services.json` knows 83 services. Anything else shows up as an unknown host to classify in `consent.config.json`.

- **necessary**: BugSnag, Cloudflare Turnstile, Cookiebot (consent manager), CookieYes (consent manager), Fathom Analytics, Google reCAPTCHA, hCaptcha, iubenda (consent manager), LaunchDarkly, Lorem Picsum, OneTrust (consent manager), PayPal, Plausible Analytics, Sentry, Stripe, Umami, Usercentrics (consent manager)
- **preferences**: Crisp chat, Google Fonts, tawk.to chat, Tidio chat, UserWay, Zendesk chat
- **analytics**: Amplitude, Cloudflare Web Analytics, Crazy Egg, Datadog, FullStory, Google Analytics 4, Heap, Hotjar, LogRocket, Lucky Orange, Matomo, Microsoft Clarity, Mixpanel, Mouseflow, Optimizely, PostHog, RudderStack, Segment, Smartlook, VWO, Yandex Metrica
- **marketing**: Brevo (Sendinblue), Criteo, Drift, Google Ads conversion, Google AdSense, Google Tag Manager, HubSpot, Intercom, Klaviyo, LinkedIn Insight Tag, Mailchimp, Meta Pixel, Microsoft Advertising (UET), Outbrain, Pinterest Tag, Reddit Pixel, ShareThis, Snap Pixel, Taboola, TikTok Pixel, X (Twitter) pixel
- **embedded-media**: Calendly, Dailymotion video, Disqus comments, Facebook posts and plugins, Google Maps, Instagram embed, Jotform, OpenStreetMap, SoundCloud embed, Spotify embed, TikTok videos, Trustpilot widget, Twitch, Typeform, Vimeo video, Wistia video, X (Twitter) posts, YouTube video

Categories are defaults. Override any of them in `consent.config.json` (`services.<id>.category`). Corrections and new services are welcome as pull requests: add the entry, then `npm test` checks that no domain is claimed twice.

## Adjust the results (`consent.config.json`)

```json
{
  "ignore": ["cdn.my-own-cdn.com"],
  "hosts": {
    "cdn.some-widget.io": { "name": "Some Widget", "category": "preferences", "provider": "Widget Inc.", "country": "US", "purpose": "shows the chat box" }
  },
  "services": {
    "google-fonts": { "enabled": false },
    "stripe": { "purpose": "processes card payments at checkout" },
    "matomo": { "provider": "Your company (self-hosted)", "country": "GR" }
  }
}
```

- **Unknown host** (not in the built-in database): add it under `hosts` with a category, or under `ignore`.
- **Not that service**: `"enabled": false` when a match is wrong. It hides the service from the check, the banner and the policy, so never use it
  for something your site really loads. The check prints a warning when it does.
- **Needs your decision**: Google reCAPTCHA and Sentry are often called necessary, but not everybody agrees (in 2023 France's CNIL
  [fined Cityscoot](https://www.hunton.com/privacy-and-cybersecurity-law-blog/cnil-issues-e125000-fine-against-e-scooter-rental-company), among other things for reCAPTCHA without consent).
  `check` fails until you set their category yourself: `"recaptcha": { "category": "necessary" }`, or `"preferences"` and load it after consent.
- **Change category or wording**: `category` / `purpose` / `provider` under `services` (for example your own company for self-hosted Matomo).
- **Country**: where the provider and its parent company are based, as a two-letter code or a list (`["IE", "US"]`); the policy shows the name in its language. It is not a promise about where the data is stored: the provider's own policy says that.
- Your edits survive: the tool never rewrites `consent.config.json` after `init`.

## Consent log (optional)

A consent log is a record of each visitor's choice, so you can prove consent if a regulator asks. You only need it when
the site has non-necessary services (analytics, marketing, embeds). It is off unless you set an endpoint:

**Traditional hosting with PHP** (Plesk, cPanel): one setting, and nothing leaves your own hosting.

```json
{ "consentLog": { "php": true } }
```

Run `npm run consent:build`, commit and deploy as usual. The check after each build adds `consent-log.php` to the build folder, so your
pipeline uploads it with the site. Open `https://your-site/consent-log.php` once: it says whether it can save. The records go to a folder
that browsers cannot read, one for each site, without a database, and are deleted after 36 months (`"keepMonths": 24` changes that, `0` keeps everything).
It only takes records from your own site, in the exact form the banner sends, and limits how many one visitor and the whole site can save.
Behind Cloudflare or another CDN, add `"ipHeader": "CF-Connecting-IP"` (the header your CDN uses) so that this limit is per visitor.
Details: [`templates/consent-log/php`](templates/consent-log/php).

**Your own endpoint:** set its address.

```json
{ "consentLog": { "endpoint": "https://consent-log.example.workers.dev/log" } }
```

In both cases `init.js` sends one small record on the first choice, on every change and when a choice is renewed (`action`: `first`, `change`, `renewed` for a new service, `signal` for Global Privacy Control), never on ordinary page views:
the anonymous consent id that the banner already creates, accepted and rejected categories, timestamps, the
banner version (a hash of the texts the visitor saw), language and page. No name, no email, no IP address in the record.
The preferences window shows the visitor's consent id, so they can quote it; `consentScan.consentId()` returns it.

The cookie policy says that the choice is recorded, and for how long if `keepMonths` is set.

Without PHP, two more templates:

- [`templates/consent-log/cloudflare-worker`](templates/consent-log/cloudflare-worker): Cloudflare Worker + D1 database
  (free tier), with lookup by consent id. Setup is five commands.
- [`templates/consent-log/node`](templates/consent-log/node/server.mjs): a dependency-free Node server that appends
  JSON Lines, for a site that already has a server.

Any other backend works too: accept a `POST` with a JSON body (sent as `text/plain`) and store it.

## Runtime scan: does the banner really work in a browser?

The static `check` reads HTML. `consent-scan runtime` opens the built pages in a real browser (it serves the
build folder itself, no deployed site needed) and runs each page three times in a fresh browser profile:
**no choice yet**, **accept all**, **reject all**. It reports:

- third-party services or cookies that appear **before** the visitor chose anything (violation),
- anything still contacted or still set **after "reject all"** (violation),
- hosts and cookies seen after "accept all" that no known service explains (add them under `hosts` or fix the service list),
- services found at runtime that the static scan did not see.

```bash
npm i -D playwright-core          # once; uses your installed Chrome/Chromium (or set CHROME_PATH)
npx consent-scan runtime          # first 6 pages; --pages /,/contact/  --max 20
```

Exit code 1 on violations, so it works in CI after a build. Your own domain and its subdomains count as first party
(`siteUrl`). Unknown hosts before consent are warnings: classify them under `hosts` (necessary / analytics / ...).

By default third-party requests are **recorded and blocked**, so a test run never sends hits to your analytics. The
price: tags that a third-party script loads by itself are not seen. Use `--live` on a staging copy for a full picture.

The banner buttons are found with `runtime.acceptSelector` / `runtime.rejectSelector` in `consent.config.json`
(defaults match vanilla-cookieconsent v3). The browser is presented as a normal one, because the banner library hides
itself from automated browsers by default.

## Languages

English and Italian are included. Pick them in `consent.config.json`; the banner follows the visitor's browser language,
and you get one policy file per language (`policy.en.html`, `policy.it.html`):

```json
{ "languages": ["en", "it"] }
```

To change single texts, put a file with only those in your project, for example `consent-texts/en.json`, and set `"i18nDir": "consent-texts"`:

```json
{ "banner": { "description": "We measure visits and show videos, only if you agree: {categories}." } }
```

All other texts stay as they are. The keys are in [`i18n/en.json`](i18n/en.json); a banner text can hold links and `<strong>`.

Adding another language needs no code: [docs/adding-a-language.md](docs/adding-a-language.md).

## Limits

- `scan` and `check` read files. An address that code puts together from pieces, and what third-party scripts load themselves, are only seen by `consent-scan runtime` (third-party scripts with `--live`).
- An unknown host in your JavaScript fails the check when the code around it clearly loads it. Otherwise (`const API = "https://..."`, `fetch(API)`) it can be a link, your own server or a tracker:
  the check names it in a note, and you decide. `runtime` shows what the pages contact.
- A lazy loader of your own that copies `data-src` to `src` loads embeds without consent, and `check` cannot see that (`runtime` can, for embeds in view). Remove it for iframes: the browser has `loading="lazy"`.
- `runtime` tests the page before a choice, after accept and after reject. It does not test withdrawing.
- Which scripts belong to which service comes from `data/services.json` (83 services, maintained by hand; see [Known services](#known-services)).
  Cookie names and durations come from the Open Cookie Database after `update-db`; without it, only the short built-in lists are used.
  Review the generated policy before publishing.
- `"include": true` for a service in your JavaScript files is your word that it waits. `consent-scan runtime` confirms it.
- Code in event attributes (`onclick="..."`) is only checked for tags written in it.
- With a Content Security Policy, allow the inline script of `consent/head.html` by its hash or a nonce.
- After consent, `<script type="text/plain">` tags start on the page where they are. With page changes without a reload (Astro `<ClientRouter />`), tags that exist only on a later page start after the next full load.
- The banner output targets vanilla-cookieconsent v3 first.

## Development

TypeScript (strict). `npm run build` compiles to `dist/`, `npm test` builds and runs the tests,
`npm run licenses` checks the licences of everything installed (consent-scan itself has no runtime dependencies).
CI runs all three on Node 20, 22 and 24. Changes are listed in [CHANGELOG.md](CHANGELOG.md).

Releasing: update `version` in package.json and the changelog, commit, then `git tag vX.Y.Z && git push --follow-tags`.
The Publish workflow tests and publishes to npm through trusted publishing (no npm token anywhere), with provenance.

MIT licence. Third-party data and tools are credited in [NOTICE](NOTICE).
