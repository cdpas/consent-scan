# consent-scan

[![npm](https://img.shields.io/npm/v/consent-scan)](https://www.npmjs.com/package/consent-scan) [![CI](https://github.com/cdpas/consent-scan/actions/workflows/ci.yml/badge.svg)](https://github.com/cdpas/consent-scan/actions/workflows/ci.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**A free, local alternative to iubenda and Cookiebot for static sites and SPAs.** [Website and docs](https://cdpas.github.io/consent-scan/) · [Live demo](https://cdpas.github.io/consent-scan/demo/) · [npm](https://www.npmjs.com/package/consent-scan)

Build-time consent scanner for frontend projects. It reads your **built site**, finds every
third-party script, iframe, pixel and font (also in stylesheets), and keeps three things in sync with it:

1. the **banner config** for [vanilla-cookieconsent](https://github.com/orestbida/cookieconsent) v3 (one switch per category, and under each one a table of its services, their purpose and their cookies with durations),
2. the **cookie table / privacy-policy section** (what each service is, who runs it and in which country, which cookies, how long),
3. a **build check** that fails when something is loaded without consent or is not classified yet.

In the browser, visitors are asked again when you add a service, and marketing stays off for browsers that send the
[Global Privacy Control](https://globalprivacycontrol.org/) signal ("do not sell or share my data").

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

**Made for** personal sites and small and medium businesses: a static site or a single-page app with the usual analytics, pixels, videos, maps and fonts.
**Not for** sites that sell personalised ads (they need a [certified tool](docs/ads.md)), or that need audited consent records, a legal team's sign-off or many languages out of the box.
A page that a server makes (WordPress, PHP) can use the banner, but the build check needs built files: use [`runtime --url`](docs/browser-check.md) there.

> Status: early version (0.x). The generated policy text is a template built from what
> was detected. It is not legal advice, review it before publishing.

## Quick start

**1. Install.**

```bash
npm i -D consent-scan vanilla-cookieconsent playwright-core
npx consent-scan init
```

`init` creates `consent.config.json` and adds the check to your build (`"postbuild": "consent-scan check"`). `playwright-core` is optional: with it
and Chrome, the check also [tests the banner in a browser](docs/browser-check.md). In `consent.config.json`, set at least:

```json
{
  "siteUrl": "https://www.your-site.com",
  "buildDir": "dist",
  "controller": { "name": "Your Company Ltd", "address": "1 Main St, Athens", "email": "privacy@your-site.com" }
}
```

`"policyUrl": "/privacy/"` adds a link to your policy page to the banner.

**2. Build, then create the banner and the policy.**

```bash
npm run build            # expected to fail the first time: the check lists what your site loads
npm run consent:build    # writes the consent/ folder: commit it
```

**3. Show the banner.** Astro: run `npx astro add consent-scan`. It adds the integration to your config, and that puts the banner on every page. With any other bundler, load this on every page:

```js
import "vanilla-cookieconsent/dist/cookieconsent.css";
import "../consent/theme.css";
import "../consent/init.js";
```

With Google tags, the content of `consent/head.html` must also come first in `<head>`. Every set-up, also plain HTML: [docs/frameworks.md](docs/frameworks.md).

Add a link so that visitors can change their choice later:

```html
<button type="button" data-cc="show-preferencesModal">Cookie settings</button>
```

**4. Make the trackers wait.** The check names each one. On an existing site, `npx consent-scan migrate --fix` changes most of them for you ([guide](docs/migration.md)).

```html
<!-- scripts: starts only after "analytics" is accepted -->
<script type="text/plain" data-category="analytics" async src="https://www.googletagmanager.com/gtag/js?id=G-XXXX"></script>

<!-- embeds: data-src instead of src, without the class of a lazy-loading library -->
<iframe data-src="https://www.youtube.com/embed/VIDEO_ID" title="Video"></iframe>
```

```js
// in your own code
window.consentScan.whenAllowed("analytics", () => startAnalytics());
```

The categories are `analytics`, `marketing`, `preferences` and `embedded-media`. `npx consent-scan scan` shows which one each service has.

**5. Put `consent/policy.en.html` on your cookie policy page** ([how](docs/policy.md)). You write the rest of that page.

**6. After the first deploy, look at the live site once:** `npx consent-scan runtime --url https://www.your-site.com --live --strict`. It also sees what
third-party scripts and Tag Manager load themselves. It opens your pages like a real visitor, so it counts as a few visits. A [weekly job](docs/scheduled-check.md) can repeat it for you.

## Every day

A developer adds a Meta Pixel, and `npm run build` fails: `Meta Pixel loads before consent (script in index.html). Block it until consent: ...`.
They block it, run `npm run build && npm run consent:build`, and commit the change with the `consent/` folder. The policy can never silently go stale.

In CI nothing else is needed when your pipeline runs `npm run build`. For pull requests there is also a
[GitHub Action](https://github.com/marketplace/actions/consent-scan-check) that writes the result to the job summary.
Yarn 2+ does not run `post...` scripts: use `"build": "<your build> && consent-scan check"`.

## What the check sees

It reads the tags, inline scripts and stylesheets of your pages and the addresses in your JavaScript files, and compares them with 93 known services.
Then, with a browser, it opens the pages: before a choice, after "accept all", after "reject all", after withdrawing, and with each category switched off.

An unknown host that is clearly loaded fails the build until you classify it. One that is only mentioned in your code can be a link or a tracker:
the check names it and you decide. What a tag manager or another third-party script loads by itself is only seen by `npx consent-scan runtime --live`.
A [scheduled job](docs/scheduled-check.md) can do that with your live site every week and open an issue when something new loads.
All [limits](docs/browser-check.md#limits).

## Documentation

| | |
|---|---|
| [Frameworks](docs/frameworks.md) | Astro, Nuxt, Vite, React, Vue, plain HTML, single-page apps |
| [The banner](docs/banner.md) | what it does, colours, embeds, consent signals for Google and Microsoft, new services, Global Privacy Control |
| [The policy page](docs/policy.md) | put the generated list of services on your page |
| [Configuration](docs/configuration.md) | unknown hosts, known services, cookie database, languages, texts |
| [The browser check](docs/browser-check.md) | what is tested, options, limits |
| [Weekly check of the live site](docs/scheduled-check.md) | an issue on GitHub when a tag appears that the banner does not list |
| [Consent log](docs/consent-log.md) | proof of each choice on your own PHP hosting or Cloudflare, with one setting; how many visitors accept |
| [Sites with ads](docs/ads.md) | AdSense and the certified consent tools that Google asks for |
| [Existing sites](docs/migration.md) | leave iubenda or Cookiebot, or keep them; speed compared |
| [Another language](docs/adding-a-language.md) · [Design](docs/design.md) | |

## Development

TypeScript (strict). `npm run build` compiles to `dist/`, `npm test` builds and runs the tests,
`npm run licenses` checks the licences of everything installed (consent-scan itself has no runtime dependencies).
CI runs all three on Node 20, 22 and 24. Changes are listed in [CHANGELOG.md](CHANGELOG.md).

Releasing: update `version` in package.json and the changelog, commit, then `git tag vX.Y.Z && git push --follow-tags`.
The Publish workflow tests and publishes to npm through trusted publishing (no npm token anywhere), with provenance.

MIT licence. Third-party data and tools are credited in [NOTICE](NOTICE).
