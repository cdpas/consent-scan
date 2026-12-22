# The browser check, and the limits

## Does the banner really work?

Reading files cannot answer that, so `consent-scan check` also opens your built pages in Chrome when it can. For that, install the driver once:

```bash
npm i -D playwright-core          # uses your installed Chrome or Chromium (or set CHROME_PATH)
```

It serves the build folder itself (no deployed site needed), opens up to 6 pages (`runtime.maxPages`), scrolls down on each, and does that in fresh browser profiles:
**no choice yet**, **accept all**, **reject all**, and **accept, then withdraw**. The build fails when

- a service, an unknown host or a cookie that needs consent appears before a choice, or after "reject all",
- something is still contacted, or a tracker's cookie or storage entry is still there, after the visitor withdraws,
- a service or host loads after "accept all" that the banner and the policy do not list,
- a tag, an embed or your code waits for a category that the banner does not have, so nobody could ever allow it,
- something waits on a page without the banner (without anything waiting, it is a warning).

It takes 10 to 40 seconds. Timers of up to a minute run after two seconds, so late trackers are seen too; `runtime.wait` (3000) is how long each page is watched.
A picture from an unknown host counts as a tracker when its address carries data of the visit; with `"imageHosts": "fail"` every unknown one does.

A service that your own JavaScript starts passes without `"include": true` when the browser opened **every** page, saw it load after "accept all" and never before.
A service that no page loaded, for example unused code of a library, becomes a note. What starts only by a click is not seen: put it inside `whenAllowed`.
On a larger site, raise `runtime.maxPages` or use `"include": true`.

Without `playwright-core` or Chrome, `check` reads the files only and says so. `check --no-browser` or `"runtime": { "check": false }` skips the browser,
`check --browser` fails when there is none. With another consent manager (iubenda, Cookiebot, ...) it is skipped: use `runtime` below.

## `consent-scan runtime`: the same, with more detail

```bash
npx consent-scan runtime          # first 6 pages; --pages /,/contact/  --max 20
npx consent-scan runtime --url https://your-site.com/
```

It also lists the hosts and cookies seen after "accept all" that no known service explains, and services that the files did not show.
Your own domain and its subdomains count as first party (`siteUrl`). Cookies or storage of your own that the site cannot work without go under `runtime.necessaryStorage`.

Third-party requests are **recorded and blocked**, so a test never sends hits to your analytics. The price: what a third-party script loads by itself
is not seen. Use `--live` on a staging copy for a full picture, with `--strict` to fail for every service or host that the banner and the policy do not list.
To do that with your live site every week, see [Check the live site every week](scheduled-check.md).

The banner buttons are found with `runtime.acceptSelector` and `runtime.rejectSelector` in `consent.config.json` (the defaults match vanilla-cookieconsent v3).
Withdrawing is tested with the consent-scan banner only. The browser is presented as a normal one, because the banner library hides itself from automated browsers.

## Limits

- An address that code puts together from pieces is only seen in the browser, on the pages that were opened. What third-party scripts load themselves is only seen by `runtime --live`.
- A tracker on your own subdomain (`metrics.your-site.com`) counts as first party. If it is one, add that host under `hosts`.
- What needs a click or a login is not seen: the browser scrolls, but it does not use your menus and forms.
- An unknown host in your JavaScript fails the check when the code around it clearly loads it. Otherwise (`const API = "https://..."`, `fetch(API)`) it can be a link, your own server or a tracker:
  the check names it in a note, and you decide. `runtime` shows what the pages contact.
- A lazy loader of your own that copies `data-src` to `src` can load embeds without consent, and only the browser can show that. Remove it for iframes: the browser has `loading="lazy"`.
- Which scripts belong to which service comes from `data/services.json` (85 services, maintained by hand; see [Known services](configuration.md#known-services)).
  Cookie names and durations come from the Open Cookie Database after `update-db`; without it, only the short built-in lists are used.
  Review the generated policy before publishing.
- `"include": true` for a service in your JavaScript files is your word that it waits. The browser check confirms it when the service loads on one of the pages it opens.
- Code in event attributes (`onclick="..."`) is only checked for tags written in it.
- With a Content Security Policy, allow the inline script of `consent/head.html` by its hash or a nonce.
- After consent, `<script type="text/plain">` tags start on the page where they are. With page changes without a reload (Astro `<ClientRouter />`), tags that exist only on a later page start after the next full load.
- The banner output targets vanilla-cookieconsent v3 first.
