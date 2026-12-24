# Set-up per framework

## Astro

```bash
npx astro add consent-scan   # installs it with vanilla-cookieconsent and adds it to astro.config.mjs
npx consent-scan init
```

Or by hand: `npm i -D consent-scan vanilla-cookieconsent`, `npx consent-scan init`, and in `astro.config.mjs`:

```js
import { defineConfig } from "astro/config";
import consentScan from "consent-scan/astro";

export default defineConfig({
  integrations: [consentScan()],
});
```

`consent-scan` and `consent-scan/astro` are the same integration. It:

- puts `consent/head.html` right after `<head>` on every page (Consent Mode defaults and the `consentScan` queue run before any other script), and loads the banner, its CSS, your theme and `consent/init.js`. Remove any manual set-up of those from your layout;
- runs `consent-scan check` after `astro build` and stops the build when a service loads without consent or `consent/` is out of date (then run `npm run consent:build` and commit `consent/`). No `postbuild` script is needed.

Options: `consentScan({ check: "warn" })` reports without stopping the build, `check: false` skips it;
`banner: false` if you wire the banner yourself. With `output: "server"` only prerendered pages are in the build:
check the deployed site too with `npx consent-scan runtime --url https://your-site/`.

## Nuxt (SPA or static generate)

Working example: [`examples/nuxt`](https://github.com/cdpas/consent-scan/tree/main/examples/nuxt). Three pieces:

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

## Vite, React, Vue, Svelte

Working example: [`examples/vite-spa`](https://github.com/cdpas/consent-scan/tree/main/examples/vite-spa). Put `consent/head.html`'s script first in `index.html`,
`import "../consent/init.js"` (plus the two CSS files) in your entry file, and render `consent/policy.en.html` on your policy route.

## Services in the JavaScript of an app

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

## Plain HTML, without a bundler

Without a build step, set `"buildDir": "."` in `consent.config.json` (or the folder with your pages) and run `npx consent-scan check` yourself, also in CI.

Copy `cookieconsent.css` and `cookieconsent.esm.js` from `node_modules/vanilla-cookieconsent/dist/` to a
`vendor/` folder of your site, publish the `consent/` folder with it, and put this in `<head>` (after the content of `consent/head.html`):

```html
<link rel="stylesheet" href="/vendor/cookieconsent.css">
<link rel="stylesheet" href="/consent/theme.css">
<script type="importmap">{ "imports": { "vanilla-cookieconsent": "/vendor/cookieconsent.esm.js" } }</script>
<script type="module" src="/consent/init.js"></script>
```

## Examples

Two small, working projects are in [`examples/`](https://github.com/cdpas/consent-scan/tree/main/examples): [`astro/`](https://github.com/cdpas/consent-scan/tree/main/examples/astro) and [`vite-spa/`](https://github.com/cdpas/consent-scan/tree/main/examples/vite-spa).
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
`npm run build` tells you to run `npm run consent:build`, and from then on [the everyday workflow](../README.md#every-day) applies.
