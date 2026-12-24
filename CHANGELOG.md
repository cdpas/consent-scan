# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the project uses [Semantic Versioning](https://semver.org/).

## [0.12.1] - 2026-12-24

### Fixed
- `npx astro add consent-scan` works. It wrote `import consentScan from 'consent-scan'` into the Astro config, which the package did not export, so the site stopped building. `consent-scan/astro` stays the same.
- `vanilla-cookieconsent` 3 is a peer dependency: `astro add` and npm install it with consent-scan. A site that still has version 2 gets an error at install instead of a banner that does not start; `npm i -D consent-scan vanilla-cookieconsent@3` updates it.
- On Windows the browser check finds the installed Chrome, or Edge. Until now it only checked the files there, unless `CHROME_PATH` was set.
- `consent-scan init --help` shows the help. It ran `init`.
- `init` no longer asks to add the Astro integration when the config has it.

## [0.12.0] - 2026-12-22

### Added
- **Weekly check of the live site**: a GitHub job to copy ([docs/scheduled-check.md](docs/scheduled-check.md)). It opens one issue when a service or host appears that the banner and the policy do not list, for example a tag added in Tag Manager, and closes it when it is gone.
- `runtime --strict`: with `--live` or `--url`, fails for every service and host after "accept all" that the banner and the policy do not list.
- **The visitor's choice for Microsoft**: `init.js` tells Microsoft Advertising (UET consent mode) and Clarity (`consentv2`), when the site uses them. Run `npm run consent:build` to get it.
- **Consent log on Cloudflare with one setting**: `"consentLog": { "cloudflare": true }` writes `functions/consent-log.js` for Cloudflare Pages, with the same checks and limits as the PHP version. The separate Worker uses the same code, and makes its own tables.
- `consent-scan stats`: how many visitors accept, reject or choose, from the files of the consent log.
- Amazon Ads tag, Firebase Analytics, ShinyStat, Histats, Cal.com, New Relic, StatCounter, Mapbox and Adobe Fonts: 93 known services.
- **One click on a blocked video**: the notice names the provider and has a button that allows "Embedded media" and shows it. New texts: `embedAllow`, and `{provider}` in `embedPlaceholder`.
- Consent withdrawn in one tab also stops the trackers in other open tabs, when the visitor comes back to them.
- `migrate --fix` also converts scripts that only Cookiebot or iubenda starts, such as `gtag("config", ...)` or your own code. Before, Google Analytics could stay silent after the move. `check` fails for a script that waits without a category.
- **The check looks if things really start after a yes**: a tag that waits but never starts is a warning, and code that uses a blocked library (`google is not defined`) fails.
- **Old snippets work after a click on "Accept all"**: `load` listeners run, and `document.write` no longer empties the page. Code in `whenAllowed` runs after the tags of the page. Run `npm run consent:build` to get it.
- `migrate` finds links and buttons that open the settings of Cookiebot, iubenda or OneTrust.
- `"bannerLanguage": "page"`: the banner follows `<html lang>` instead of the browser. The banner always has a `lang` attribute now.
- The browser check also looks at a phone screen, at pages behind `#/` links, and at what a page sends when the visitor leaves.

### Changed (a build that passed can fail now)
- **The browser opens your build under its real address** (`siteUrl`), so trackers that start only there are found: `if (location.hostname === "your-site.com")`. No page or file comes from your live site.
- hCaptcha needs your decision, like reCAPTCHA: `"hcaptcha": {"category": "necessary"}` or `"preferences"`.
- **Trackers for some visitors only**: the check also opens each page with the address of an ad (`?gclid=...`). Analytics or marketing in an inline script that nothing makes wait fails, also when the test did not start it.
- Code that uses `window.consentScan` before it exists fails. Before, it was a warning.
- Code that waits for an event of a consent manager that the site does not load, such as `CookiebotOnAccept`, fails.
- `migrate --fix` leaves a library alone when your own code uses it, for example Google Maps, and says which line has to wait too.
- **Plausible, Fathom and Umami need your decision**: `"plausible": {"category": "necessary"}`, or `"analytics"` and load it after consent. They were "necessary" without asking.
- **`ignore` no longer hides a known service** such as Google Analytics. Use its settings under `services`.
- A short random number in the browser's storage, also inside JSON, counts as a visitor number.
- A popup that loads when the mouse leaves the window counts as before consent.
- **A tracker that waits for the wrong category fails**, also when your own JavaScript starts it: the browser allows every category except one and looks what still loads. Meta Pixel after a yes to analytics only is a problem now.
- **Withdrawing is tested on every page** where something loads after consent, not only on the first. Storage with an unknown name that stays is a warning.
- **`runtime --url` for a site that does not open stops with code 2.** It said "ok" before. A page that does not open during the scan is a problem.
- `whenAllowed("analytics", (function () { ... })())` counts as not waiting: the function runs at once.
- **The browser clears a service only when the pages really ran.** Before, a tracker that did not load because a script was missing or stopped with an error became a note, and the check passed.
- The check presses buttons and sends forms in the built pages: an analytics or marketing service that starts then needs consent too.
- A number of its own for each visitor in the browser's storage, set before consent, is a problem like a cookie. Before, it was a warning.
- App pages that a button opens are checked too.
- The check opens up to 10 pages instead of 6, and those with other scripts or embeds first.
- The Node log template listens on `127.0.0.1` unless `HOST` is set, and accepts only what the banner sends, like the PHP and Cloudflare versions.

### Fixed
- **No failure for hosts that a library only names** (a video player, for example): with a browser, an unknown host in your JavaScript that no page loads becomes a note. Embeds inside `<template>` are decided by the browser too.
- An early connection (`preconnect`, `dns-prefetch`) to a known tracker: the check says to remove it, and does not ask for an entry under `hosts`. After consent it is fine (vue-gtag adds one).
- The consent log on PHP and Cloudflare also takes choices from old browsers that send neither `Origin` nor `Sec-Fetch-Site`, when the page address is of the same site.
- No failure for usual session, form protection and language cookies.
- `migrate` and `check` find code in `.js` files that asks Cookiebot or iubenda (`Cookiebot.consent...`), and Cal.com is no longer taken for Calendly.
- PostHog's entries in the session storage are removed when consent is withdrawn.
- The consent log on PHP works for a site in a folder: write the folder in `siteUrl`.
- Sites built for a subfolder (`/repo/` on GitHub Pages) are served in that folder, so their scripts run in the check. Hosts under `ignore` may load, for example jQuery from a CDN.
- **Tags start after a page change without a reload** (Astro `<ClientRouter />`), also when the visitor says yes on a later page, and only once. Tags no longer start twice when a visitor swaps one category for another. Run `npm run consent:build` to get it.
- **Embeds written in JavaScript text are found**: `innerHTML = "<iframe ...>"` and compiled Svelte templates.
- **An inline script that waits for a click passes**: the browser decides about inline scripts too, for example a "play" button that loads the video.
- `runtime --url` follows `.php` links and pages chosen by the address (`/?p=2`).
- `policyUrl` with the folder of the site in it no longer gives a warning.
- **Embeds follow a changed `data-src`** (galleries in Vue or React), and the notice goes when its embed goes. Run `npm run consent:build` to get it.
- `if (window.consentScan && consentScan.allowed("..."))` and `if (!consentScan.allowed("...")) return;` count as waiting. Markup in page data (`window.__DATA__ = {...}`) loads nothing.
- Found now: `<script type="module">` with only imports, and `wss://` addresses.
- False alarm for maps: the picture tiles of OpenStreetMap that your code loads after consent pass, in the browser or with `"include": true`.
- Found now: `https://{s}.tile.openstreetmap.org`, `` `https://${region}.example.com` ``, `@import url(https://...)` in styles written in code, `<frame>`, `<track>`, icons, `background="..."`, `image-set()`, `x-init`.
- The browser scan no longer writes its own choices to the consent log of a deployed site, and also holds back what a page sends while it closes.
- A warning when a script uses `consentScan` before it exists, so that it can never start.
- `runtime` no longer proposes settings that `consent.config.json` does not accept.
- A cookie without a `duration` in `consent.config.json` no longer stops the command.
- An iframe shown as text in a `<textarea>` does not fail, and `check` says when it skips `.php` pages.
- `migrate` finds `:src` in Vue templates, removes the class of a lazy-loading library from the iframes it changes, and leaves indented code samples in Markdown alone.

## [0.11.0] - 2026-12-22

### Changed (a build that passed can fail now)
- **`check` also opens the pages in a browser** when `playwright-core` and Chrome are there: before a choice, after accept, after reject and after withdrawing. `--no-browser` or `"runtime": { "check": false }` turns it off, `--browser` requires it.
- The browser scan scrolls down each page, so it sees lazy embeds, and tests **withdrawing consent**: nothing may be contacted and no tracker cookie or storage may stay. It is faster: the scenarios run side by side.
- It looks like a normal Chrome, runs late timers early and counts pictures that report the visit, so trackers that hide from tests are seen.
- `check` fails when trackers wait for consent and no page shows the banner, or a page where something waits has none.
- **What loads after "accept all" must be in the banner and the policy.** `check` and `runtime` fail for a service or host that they do not list.
- **Mistakes in `consent.config.json` stop the command**: a key that is not a setting, an unknown category, a service id that does not exist. Keys that start with `$` or `_` are yours.
- **`ignore` is a host (with its subdomains) or the start of an address.** It used to match any text in the address, also in the data after `?`.
- `consentScan.whenAllowed("analytics", load())` counts as not waiting: `load` runs at once. So does a category that the banner does not have, for example because of a typing mistake.
- The Cloudflare Worker log needs `ALLOWED_ORIGINS`.

### Added
- A service that your own JavaScript starts passes without `"include": true` when the browser opened every page and saw it wait.
- Sites with AdSense or Google Ad Manager get a note about the certified consent tool that Google asks for, and a guide: [docs/ads.md](docs/ads.md).
- Google Ad Manager: 84 known services.
- `check` names the hosts of pictures that only the browser sees, and warns when `policyUrl` leads nowhere.
- Code in an `if (consentScan.allowed("analytics"))` block counts as waiting. `consentScan.waitingFor()` lists the categories that code still waits for.
- `runtime.necessaryStorage` also covers cookies of your own.

### Fixed
- **Withdrawing on a subdomain** (`shop.example.com`) left Google Analytics cookies of the main domain. They are cleared now, also when a tracker writes them again while the page closes. Run `npm run consent:build` to get it.
- **False alarm for the usual Meta Pixel snippet** when only its loader is inside `whenAllowed` and the address is an argument of the function around it.
- No failure for a service whose address is only in unused code of a library (Firebase, `react-youtube`): when the browser opened every page and never saw it, it is a note.
- Found now: scripts in `onerror`, `<base href>` on another host, `<input type="image">`, pictures in an SVG, `.cjs` files, repeating timers, the Tag Manager snippet with an address on your own domain.
- A broken link no longer counts as a tested page, and a cookie set before the choice is reported once.
- An address split over two texts (Pardot's snippet) is found. An SVG namespace no longer counts as a host.
- A tracker on your own subdomain can be listed under `hosts`.
- The Node log template needs `ALLOWED_ORIGINS` and limits how much one address can send.
- No false alarm for tags shown as a code sample, or with a placeholder id (`G-XXXXXXX`).

### Docs
- A short README with a quick start. The details are in `docs/`.

## [0.10.0] - 2026-12-22

No false "ok": two independent reviews found sites that load something without consent and still passed.

### Changed (a build that passed can fail now)
- **Unknown hosts in inline scripts** need a decision, like those in `<script src>`: the usual vendor snippet (`createElement("script")`), `import()`, `sendBeacon`, `new Image().src`.
- **The site's own JavaScript files are read too.** A tracker in them fails unless the code around its address is inside `consentScan.whenAllowed(...)`, or you say that it waits with `"include": true`.
- **`runtime` fails for unknown hosts** contacted before consent or after reject. It used to warn and then say "nothing before consent".
- **`consentScan.whenAllowed(` covers only its own part of a script**, with the functions used only there. A comment or another call no longer lets the whole script pass.
- **Invisible pictures and addresses like `/pixel` or `/collect`** from unknown hosts need a decision.
- **Google reCAPTCHA and Sentry** need your decision: set their `category` once in the config.
- Scripts with `type="text/partytown"` count as running.
- **Hosts in JavaScript that the check cannot judge** are named in a note, and the last line no longer says "no third-party services found" when there are any. The same for a service that the site only configures: "not verified" instead of "waits for consent".
- Also found now: stylesheets added by code (Google Fonts), Google's tag on your own domain (`/metrics/js?id=G-...`), `onload="..."`, `data-lazy-src`, pictures in `style="..."`, import maps and Sentry's US address.
- PHP consent log: the folder has the name of the web root (`consent-log-httpdocs`), so two sites on one account keep their records apart. If you use 0.9.0, rename your folder.

### Added
- Withdrawing also clears the tracker's entries in `localStorage` and `sessionStorage` (Mixpanel, PostHog and others).
- BugSnag, Datadog, LaunchDarkly, LogRocket and RudderStack: 83 known services.
- README: set-up for plain HTML without a bundler. The banner is tested in a real browser with it on every push.

### Fixed
- The error for a tracker no longer suggests `"enabled": false`, which hides it. When a service that is turned off does load, `check` and `runtime` say so.
- Addresses in page data (`window.__NUXT__ = {...}`, Next.js) are not reported as loading.
- `check` warns while the policy still has the example company name or address.
- No false alarm for `window.location = "..."`, `window.open(...)`, embeds with `data-src` in React or Vue, and `const cs = consentScan; cs.whenAllowed(...)`.
- The hint for a tracking picture no longer suggests the category "necessary".
- `migrate` also lists unknown hosts in inline scripts.

### Upgrading
Run your build. For each new message, block the script, or classify the host or service in `consent.config.json`. Then run `npm run consent:build` and commit `consent/`.

## [0.9.0] - 2026-12-22

### Added
- **Consent log on your own PHP hosting**: `"consentLog": { "php": true }`. The check after each build adds `consent-log.php` to the build folder, so your pipeline uploads it with the site. No database, no outside service, with a rate limit per visitor and for the whole site. Records are deleted after `keepMonths` (36).
- With a consent log, the policy says that the choice is recorded, and for how long when `keepMonths` is set.

### Upgrading
A translation of your own needs the new keys `policy.consentLog` and `policy.consentLogKept`, if you use the consent log.

## [0.8.0] - 2026-12-22

### Added
- **Visitors are asked again when a service is added.** Until now, someone who had accepted "Marketing" for one pixel also got the next one without being asked. The choice now remembers its services; a new one in an allowed category, or a new category, brings the banner back with its name, and nothing that needs consent loads before the new choice. Visitors who rejected everything are not asked again.
- **Global Privacy Control**: when the browser sends "do not sell or share my data", marketing stays off even after "Accept all", unless the visitor turns on its switch. An earlier yes to marketing is withdrawn. The banner and the policy say so. `"globalPrivacyControl": false` turns this off.
- Consent log: `action` can also be `renewed` or `signal`.

### Upgrading
Run `npm run build`, `npm run consent:build` and commit `consent/`. Choices that visitors made before stay valid and count for the services on the site at that moment, so publish the upgrade first and add new services after it.
A translation of your own needs the new keys `banner.changed`, `banner.privacySignal` and `policy.privacySignal`.

## [0.7.0] - 2026-12-22

A better policy and banner, after moving a real site from iubenda.

### Fixed
- **Wrong cookies in the table**: the Open Cookie Database groups cookies by company, so the Meta Pixel was listed with the login cookies of facebook.com and Google Analytics 4 with those of the old Universal Analytics. Now only the cookies a service sets on other sites are listed (also for LinkedIn, Google Ads, Microsoft, Pinterest, Zendesk and others). Microsoft Clarity has its full list.
- "No cookies set by this service" is now "None known": consent-scan cannot promise that there are none.
- "Generated by consent-scan ... Review it before publishing" was visible to visitors. It is now a comment in the file.

### Added
- **The banner names the categories your site uses**, and links to your privacy page with the new `policyUrl`. A site without optional services gets its own text.
- **Change single texts**: a file in `i18nDir` can hold only the texts you want to change.
- **Country column** in the policy: where the provider and its parent company are based. `country` under `hosts` and `services` sets it for your own entries.
- The policy table has a default style in `consent/theme.css` and scrolls on phones by itself.
- **`migrate` lists what to check for your privacy policy**: form services (Formspree, EmailJS, ...), Google Tag Manager containers, and code that saves data in the browser without waiting for consent. In `--json`: `notes`.

### Upgrading
Run `npm run build`, `npm run consent:build` and commit `consent/`: `check` fails until then when a cookie list changed.
The table has a sixth column and sits in a `<div class="consent-policy-table">`: look at your cookie page if you style it by column.
If your `i18nDir` file is a copy of `en.json` or `it.json`, delete the texts you did not change, or they keep the old wording.
A translation of your own needs the new keys `banner.onlyNecessary`, `banner.policyLink`, `policy.country` and `policy.countryNote`.

## [0.6.0] - 2026-12-22

`check` sees more, so a build that was green can now report something that was already loading without consent.

### Fixed
- **Stylesheets**: `scan`, `check` and `migrate` find what CSS loads (`@import`, `@font-face`, in files and in `<style>`), most often Google Fonts.
- **Tags**: `<object data>`, `srcset`, `poster` and `<iframe srcdoc>` are read. A `data-src` that a lazy-loading library would load by itself (`lazyload`, `lozad`, any image) no longer counts as waiting for consent.
- **Right service, right category**: Google Ads tags (`gtag/js?id=AW-...`) are marketing, not Google Analytics; Facebook's SDK for posts and plugins is not the Meta Pixel; text such as `IMG-1234567` is not a Google Analytics id. The generated head snippet no longer keeps Google Analytics in the policy after you remove it.
- **Banner on sites that change pages without a reload** (Astro `<ClientRouter />`, Turbo): the banner and the cookie button stay, and settings buttons that are added later (SPA routes, embed notices) work.
- **Languages**: the cookie button, the embed notice and the consent id use the visitor's language, not always the first one.
- `check` fails when the build folder has no HTML pages (it used to say ok) or a policy language is missing, no longer fails only because a page was added, and notes when `consent/` was made with other settings.
- `init` adds the check after an existing `postbuild` (it was silently left out) and creates files that are missing.
- `runtime` blocks service workers and sees WebSockets, which hid requests from it, and does not visit `/page` and `/page/` twice.
- Your own domain counts as yours with and without `www.`.
- Astro: pages without `<head>` get the head snippet too.

### Added
- `"include": true` under `hosts`: lists a service that consent-scan does not know and that only JavaScript loads.
- `check` says how to fix each kind of tag (script, iframe, image, stylesheet).

### Upgrading
Run `npm run build`, `npm run consent:build` and commit `consent/`: the banner fixes are in the generated `consent/init.js`.

## [0.5.2] - 2026-12-22

### Fixed
- `runtime` follows `consent.config.json`: services you set to another category (for example Google Fonts as necessary), turned off or listed under `ignore` are no longer reported, and cookies you listed under `hosts` count as known.
- `runtime --dir` accepts an absolute path, and a broken link such as `/%E0%A4%A` on a page no longer stops the scan.
- `runtime` warns when the site's own scripts do not load (for example a site built for a subfolder); before, such a page passed as "no tracking seen".
- `scan` and `check` read tags like a browser: `>` inside a value and repeated attributes. Tags written by a script that waits for consent are no longer reported.
- `check` accepts generated files that were written on Windows or got Windows line endings from Git.
- `migrate`: a service address inside a query string is not that service, and Hugo shortcodes of services marked as necessary are not listed.
- A `consent.config.json` that is not valid JSON, or an option without its value, gives a clear message.

### Changed
- The code is split into small modules (`src/commands`, `src/migrate`, `src/runtime`), shared rules are in one place, and the package list of `migrate` is a data file (`data/packages.json`). `migrate` finds the same places and makes the same changes as 0.5.1 on 33 public projects.

## [0.5.1] - 2026-12-22

### Fixed
- `migrate --fix` no longer holds back a script that other code depends on: when another script, module or event handler uses one of its globals without that consent (for example a shared helper next to the analytics code), it is listed with the place that uses it.
- `migrate --fix` leaves scripts alone that load services of different categories (it used to pick one, and switch on the next run) or that also do other work on the page.
- JSON-LD, import maps and templates that mention a service are data: `migrate --fix` no longer changes them, and `scan` and `check` no longer report them.
- `check` and `migrate` see trackers in old scripts wrapped in `<!-- ... //-->`.
- `migrate` reads badly written tags: upper case, missing quotes, `>` or `src=` inside another value, repeated attributes, and PHP, ERB, EJS, Liquid or JSX code inside the tag. Tags inside strings of program code are listed, not changed.
- `migrate` skips files that are not UTF-8 instead of damaging them, does not follow links in circles or out of the project, and reports files it cannot write. `--src` with a missing folder is an error.

### Added
- `migrate` lists iubenda's settings script, links to policies hosted by iubenda, and iframes inside `<noscript>`.

## [0.5.0] - 2026-12-21

### Added
- `consent-scan migrate`: finds the places in your source files (HTML, Astro, Vue, Svelte, JSX/TSX, Markdown/MDX, templates, JS/TS) that load a service before consent, with file, line and the change to make. `--fix` changes scripts (`type="text/plain" data-category`, `is:inline` in Astro, `data-type` for modules) and iframes (`data-src`), corrects wrong categories and converts iubenda and Cookiebot tagging. Analytics packages (`react-ga4`, `vue-gtag`, `posthog-js`, ...), scripts added from JavaScript, head configs (Nuxt), Next.js `<Script>`, `<noscript>` pixels, Google Fonts, Hugo shortcodes and unknown hosts are listed with what to do. `--src` limits the folders, `--json` for tools.
- Migration guide: [docs/migration.md](docs/migration.md).

## [0.4.1] - 2026-12-17

### Changed
- npm keywords `analytics` and `tooling`, so the Astro integrations library lists it under Analytics and Utilities.

## [0.4.0] - 2026-12-17

### Added
- Astro integration: `import consentScan from "consent-scan/astro"` and `integrations: [consentScan()]`. It puts `consent/head.html` first in `<head>` on every page, loads the banner, and runs the check after `astro build` (stops the build on problems; `check: "warn"` to only report).
- `init` in an Astro project prints the integration snippet instead of adding a `postbuild` script.

### Fixed
- `--dir` with an absolute path.

### Changed
- `examples/astro` uses the integration.

## [0.3.3] - 2026-12-17

### Fixed
- `check` without `consent.config.json` says to run `npx consent-scan init` (it said "consent/ is missing or out of date").
- The "ok" line no longer says "all blocked until consent" when a necessary service loads: it counts services that wait for consent and necessary ones separately.
- Matomo's provider is "InnoCraft Ltd" (no English text in translated tables).

### Added
- `provider` under `services` in `consent.config.json`, for example your own company for self-hosted Matomo.

## [0.3.2] - 2026-12-17

### Fixed
- Cookie lists: each service's own cookies come first, then the Open Cookie Database entries (Meta Pixel starts with _fbp, not facebook.com login cookies). Names like "_pk_id.*" and "_pk_id" are no longer listed twice.
- Cloudflare Web Analytics and Google Tag Manager no longer borrow cookies from other Cloudflare and Google products.
- Durations from the database are cleaned up: "2 year", "90 Days", "Session", "10 years from set/ update" become "2 years", "90 days", "session", "10 years" (and are translated).
- Phones: the "Cookies (duration)" label wraps instead of being cut off.
- Themes where the category arrow had the same colour as its circle get a visible arrow.

### Added
- Lorem Picsum (picsum.photos) as a known service: no cookies, IP address sent.

### Changed
- "Google Fonts (remote)" is now "Google Fonts".
- Demo page works on phones.

## [0.3.1] - 2026-12-17

### Changed
- README, package description and screenshot mention the services and cookies table in the preferences window.

## [0.3.0] - 2026-12-17

### Added
- The preferences window lists, under each category, the services it covers, their purpose and their cookies with durations (the same data as the cookie policy).

## [0.2.0] - 2026-12-17

### Added
- Italian (`it`): banner, preferences and policy, including every service purpose and cookie durations.
- Language files can translate service purposes (`services`) and cookie durations (`units`).
- Optional consent log: `consentLog.endpoint` makes init.js send one record per choice (first and changes); the preferences window shows the consent id. Templates for a Cloudflare Worker + D1 and a plain Node server.
- README screenshots of the generated preferences window and cookie policy table.

## [0.1.2] - 2026-12-17

### Fixed
- README: outdated "not on npm yet" status line.

## [0.1.1] - 2026-12-17

### Fixed
- The floating cookie button hides while the banner or the preferences are open (it covered the banner's buttons on phones).
- The policy's controller line reads cleanly when no address is set.

### Changed
- Package metadata: homepage, issues link, README badges.

## [0.1.0] - 2026-12-17

First release.

### Added
- `consent-scan scan | generate | check`: static scan of the built site (scripts, iframes, pixels, inline loaders),
  classification against `data/services.json`, and a postbuild gate that fails when a tracker loads without consent
  or the generated files are stale.
- Generated files for [vanilla-cookieconsent](https://github.com/orestbida/cookieconsent) v3: banner config with
  auto-clear of withdrawn cookies, `head.html` with Google Consent Mode v2 defaults, `init.js` (delayed tags with
  `consentScan.whenAllowed`, Consent Mode updates, embed placeholders, floating settings button, reload on withdrawal),
  `theme.css`, and the cookie policy section in Markdown and HTML (the consent cookie `cc_cookie` included).
- `consent-scan update-db`: local copy of the Open Cookie Database (Apache-2.0) to complete cookie lists.
- `consent-scan runtime`: opens the built site (or a deployed one with `--url`) in a headless browser, checks that
  nothing third-party loads before consent or after "reject all", and reports cookies, localStorage and
  sessionStorage set by trackers. Fails when an embed waits for a category the banner does not have.
- Consent managers recognised (iubenda, Cookiebot, OneTrust, Usercentrics, CookieYes) with their own consent cookies.
- Service list: 77 services (analytics, ad pixels, session recording, chat, forms, video and social embeds, CAPTCHAs,
  payments, cookieless analytics). Services found only at runtime can be added with `"include": true`.
- Examples for Astro (static), Vite single-page app and Nuxt; guide for adding languages (English included).
- CI on Node 20, 22 and 24; licence check (`npm run licenses`): no runtime dependencies.
