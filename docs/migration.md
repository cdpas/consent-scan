# Moving an existing site to consent-scan

This guide is for a site that already has analytics, pixels or embeds, with no consent banner or with
iubenda, Cookiebot or a similar service. The work is mostly one change repeated: every third-party
script has to wait for consent, and every embed has to load only after consent.
`consent-scan migrate` finds those places in your source files and makes the simple changes for you.

## 1. Install

```bash
npm i -D consent-scan vanilla-cookieconsent
npx consent-scan init
```

Set `siteUrl`, `buildDir` and `controller` in `consent.config.json` (see the README, step 1).

## 2. Find what needs to change

```bash
npx consent-scan migrate
```

It reads your source files (HTML, Astro, Vue, Svelte, JSX/TSX, Markdown/MDX, Nunjucks, Liquid,
Handlebars, PHP, ERB, Twig, EJS, CSS/SCSS/Less, and JS/TS), not the build, and lists each place with its file, line and
what to do. It skips `node_modules`, the build folder, `consent/`, comments and code samples in Markdown.

```
src/layouts/Base.astro
  14:5  Google Analytics 4 script runs before consent. It should wait for "analytics".  [--fix]
      now:    <script async src="https://www.googletagmanager.com/gtag/js?id=G-XXXX">
      change: <script is:inline type="text/plain" data-category="analytics" async src="https://www.googletagmanager.com/gtag/js?id=G-XXXX">
src/content/blog/launch.md
  20:1  YouTube video embed loads before consent. Use data-src instead of src: it loads after "embedded-media" is accepted.  [--fix]
src/main.ts
  3:16  react-ga4 starts Google Analytics 4 from code, before consent. Start it inside consentScan.whenAllowed("analytics", () => { ... }) ...

Hosts consent-scan does not know (...):
  cdn.jsdelivr.net  2 place(s), e.g. src/layouts/Base.astro:20
```

After the places to change it lists what to **check**. Nothing here is wrong by itself, but your policy or your tag set-up depends on it:

- **Forms**: services that receive what visitors type (Formspree, EmailJS, Netlify Forms, ...). They set no cookies on your site, so the cookie table does not have them: name them in your privacy policy.
- **Google Tag Manager**: the tags inside a container are not in your code. Open the container, list each service under `services` with `"include": true`, and give `gtm` the category of its strictest tag (it is `marketing` unless you change it).
- **Browser storage**: code that saves data (`localStorage`, `sessionStorage`, cookies) without waiting. The law treats these like cookies. What the visitor asked for (cart, language, theme) is fine; for statistics or marketing, such as a stored campaign or referral code, use `consentScan.whenAllowed("analytics", () => { ... })`.

Options: `--src src,content` looks only in those folders, `--json` prints the list for other tools.

## 3. Let it change the simple ones

Commit or stash your work first, so you can review the change as a diff.

```bash
npx consent-scan migrate --fix
git diff
```

`--fix` changes only the opening tags it listed with `[--fix]`:

| Before | After |
|---|---|
| `<script async src="…gtag/js…">` | `<script type="text/plain" data-category="analytics" async src="…">` |
| `<script>…fbq('init', …)…</script>` | `<script type="text/plain" data-category="marketing">…</script>` |
| `<script type="module" src="…">` | `<script type="text/plain" data-category="…" data-type="module" src="…">` (the banner restores the type) |
| `<script src="…">` in an `.astro` file | adds `is:inline` too, so Astro does not bundle it |
| `<iframe src="https://www.youtube.com/embed/…">` | `<iframe data-src="https://www.youtube.com/embed/…">` |
| a script that waits for the wrong category | the `data-category` value is corrected |
| iubenda: `class="_iub_cs_activate"`, `suppressedsrc="…"` | `data-category` added, the URL moves to `data-src` (iubenda's placeholder `src` is removed) |
| Cookiebot: `data-cookieconsent="statistics"`, `data-cookieblock-src="…"` | `data-category` added, the URL moves to `data-src` |
| a script that only the old manager starts, such as `gtag('config', …)` or your own code | `data-category` from its service, or else from the old category (`statistics` becomes `analytics`; with several, the strictest one) |

`--fix` leaves a script alone, and says why, when changing it could break the page:

- your own code uses the library: `new google.maps.Map(...)`, `Calendly.initPopupWidget(...)`. That code has to wait too. Give its script the same `type="text/plain" data-category="..."`, after the tag of the library.
- it starts on an event of the old consent manager, such as `CookiebotOnAccept`. Take the tracker out of that listener.
- other code uses something the script creates (a shared helper, or `fbq(...)` in a button) without the same consent. Move the shared code into its own script that always runs, or check there that it exists: `if (window.fbq) fbq(...)`;
- it loads services of different categories: split it into one script per category;
- it also changes content, styles or storage: move the tracker into its own script;
- the tag is written inside a string of program code (a PHP `echo`, a JS string).

Then run `--fix` again. Files that are not UTF-8 are listed and not changed.

The category always comes from the service list (or your overrides under `services` in
`consent.config.json`), so it matches the banner and the policy. Running `--fix` again changes nothing.

## 4. Change the rest by hand

What is left after `--fix` needs a decision or code that depends on your site:

| The finder says | What to do |
|---|---|
| **… is loaded from JavaScript** | Wrap the code that adds the script in `consentScan.whenAllowed("analytics", () => { … })`. Calls made before the banner has loaded are queued. |
| **… starts … from code** (packages such as `react-ga4`, `vue-gtag`, `posthog-js`) | Start the package inside `whenAllowed` (most of them have an option to not start on load), and add `"services": {"ga4": {"include": true}}` to `consent.config.json`: the build check often cannot see bundled code. |
| **… is added through a head config** (Nuxt `app.head`, `useHead`) | Add `type: "text/plain", "data-category": "analytics"` to that script object. |
| **URL in code** (an embed URL kept in a variable) | Bind it to `data-src` instead of `src`: `:data-src="url"` in Vue, `data-src={url}` in JSX. |
| **… is loaded by the `<Script>` component** (Next.js) | Render it only after consent, or use a plain `<script type="text/plain" data-category="…">` in the document head. |
| **pixel image** (usually in `<noscript>`) | Remove it. It tracks visitors without JavaScript, so it can never wait for consent; the script version records the visit after consent. |
| **stylesheet/preconnect**, or **loaded by the stylesheet** (Google Fonts) | Self-host the fonts ([Fontsource](https://fontsource.org) or download them), or set Google Fonts to `necessary` under `services` if you accept that the visitor's IP address reaches Google. |
| **Hugo shortcode** (`{{< youtube … >}}`) | Override it with `layouts/shortcodes/youtube.html` that writes the iframe with `data-src`. |
| **Hosts consent-scan does not know** | CDNs and your own services: add the host to `ignore`. Anything that tracks or sets cookies: add it under `hosts` with a name and a category, then block it like the others. |
| **iframe inside `<noscript>`** (GTM) | Remove it, for the same reason as the pixel image. |
| **… (consent manager) loader, settings or policy link** | Remove it once the new banner works (step 6). A policy hosted by iubenda needs a replacement page first. |

## 5. Build, generate, check

```bash
npm run build              # the check runs after the build (postbuild, or the Astro integration)
npm run consent:build      # writes consent/: banner config, policy table, Consent Mode
npm run build              # now green
npx consent-scan runtime   # optional: opens the pages in a browser, nothing before consent, nothing after reject
```

Load the banner as in the README (step 3, or one line with the Astro integration), put the policy
table on your cookie page (step 5), set `policyUrl` so the banner links to that page, and commit your changes together with `consent/`.

## 6. Leaving iubenda or Cookiebot

Do the switch in one go, on a branch, and test it on a preview before it goes live: after `--fix`, tags
tagged for iubenda or Cookiebot use consent-scan's markup, so the old service no longer starts them.

1. Run `npx consent-scan migrate --fix`. Their tagging is converted (see the table in step 3).
2. Remove their loader script (`cs.iubenda.com`, `consent.cookiebot.com`, ...) and their inline config (`var _iub = ...`). The finder lists the loader as "consent manager loader".
3. Add the consent-scan banner (README step 3, or the Astro integration).
4. Replace their policy embed with your own cookie page, which shows `consent/policy.<lang>.html`.
5. Build, `npm run consent:build`, build again, and run `npx consent-scan runtime` on the preview.
6. Old consents do not carry over: every visitor sees the new banner once.

While iubenda auto-blocking or Cookiebot automatic mode is still on the site, `check` trusts it and does not
report "loads before consent". Set `"blocking": "manual"` in `consent.config.json` to make the check strict
before you remove them.

## What the finder cannot see

- URLs built at runtime (`src={url}`, `:src="url"`, string concatenation): it finds the URL where it is written, not where it is used.
- Scripts that a tag manager (GTM) loads: classify them inside GTM, or list them under `services` with `"include": true`.
- Third-party code inside `node_modules` that adds scripts by itself.

The build check and `consent-scan runtime` cover these after the build, so run both before going live.

## Sites that keep their consent manager

Some managers block scripts **in the browser** (iubenda "auto-blocking", Cookiebot automatic mode), so the
static HTML still shows the tags unblocked. consent-scan recognises these (iubenda, Cookiebot, OneTrust,
Usercentrics, CookieYes are in the service list as "necessary") and, when it sees iubenda auto-blocking or
Cookiebot automatic mode, it does not report "loads before consent" and prints a note instead. It still lists
every service, so you can use the generated cookie table for your policy. Set `"blocking": "manual"`
to always check the markup, or `"blocking": "external"` if some other tool does the blocking.
To switch from one of them to consent-scan, follow the steps above: `npx consent-scan migrate --fix`
converts their script and iframe tagging.

## Speed: what changes when the banner is your own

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
