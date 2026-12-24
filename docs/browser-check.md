# The browser check, and the limits

## Does the banner really work?

Reading files cannot answer that, so `consent-scan check` also opens your built pages in Chrome when it can. For that, install the driver once:

```bash
npm i -D playwright-core          # uses your installed Chrome, Chromium or Edge (or set CHROME_PATH)
```

It opens the build folder itself (no deployed site needed) under the address in `siteUrl`, because some code starts trackers only there (`if (location.hostname === "your-site.com")`). No page or file comes from your live site; `GET` requests of your code to your own subdomains (`api.your-site.com`) do go out. It opens up to 10 pages (`runtime.maxPages`; pages with other scripts or embeds come first), scrolls down on each, moves the mouse out of the window ("before you go" popups), and does that in fresh browser profiles:
**no choice yet** (on a desktop, and on a phone with the address of an ad: `?gclid=...`), **accept all**, **reject all**, **accept, then withdraw**, and **every category except one**. The build fails when

- a service, an unknown host or a cookie that needs consent appears before a choice, or after "reject all",
- something is still contacted, or a tracker's cookie or storage entry is still there, after the visitor withdraws,
- a service starts although the visitor did not allow its category, only others: Meta Pixel in code that waits for `analytics`,
- a service or host loads after "accept all" that the banner and the policy do not list,
- a tag, an embed or your code waits for a category that the banner does not have, so nobody could ever allow it,
- code that runs at once uses something that waits, so it stops with an error: `new google.maps.Map(...)` next to a blocked Google Maps,
- something waits on a page without the banner (without anything waiting, it is a warning).

It warns when a tag that waits does not start after "accept all", and when a script of the page stops with an error.

A small site takes 15 to 60 seconds, ten pages with many tags about 90. Usual cookies for sessions, form protection and language (`PHPSESSID`, `XSRF-TOKEN`, `lang`) are fine before a choice. Storage before a choice is a problem when it holds a number of its own for each visitor, and otherwise a warning. Storage with an unknown name that stays after withdrawing is a warning. Timers of up to a minute run after two seconds, so late trackers are seen too; `runtime.wait` (3000) is how long each page is watched.
A picture from an unknown host counts as a tracker when its address carries data of the visit; with `"imageHosts": "fail"` every unknown one does.

A service that your own JavaScript starts passes without `"include": true` when the browser opened **every** page, saw it load after "accept all" and never before.
In the built pages it also presses the buttons and sends the forms (nothing leaves your computer), and opens the pages that they lead to: an analytics or marketing service that starts then fails too. A video or a chat that the visitor asks for by a click does not: the check names it in a note.
A service or an unknown host that still no page loaded, for example an address that a library only names, becomes a note. When the pages did not run properly (a script is missing or stops with an error), it stays a failure.
A site that is built for a subfolder (`/repo/` on GitHub Pages) is opened in that folder. Hosts under `ignore` may load, so that a page that needs them works.
On a larger site, raise `runtime.maxPages` or use `"include": true`.

Without `playwright-core` or Chrome, `check` reads the files only and says so. `check --no-browser` or `"runtime": { "check": false }` skips the browser,
`check --browser` fails when there is none. With another consent manager (iubenda, Cookiebot, ...) it is skipped: use `runtime` below.

## `consent-scan runtime`: the same, with more detail

```bash
npx consent-scan runtime          # first 10 pages; --pages /,/contact/  --max 20
npx consent-scan runtime --url https://your-site.com/
```

It also lists the hosts and cookies seen after "accept all" that no known service explains, and services that the files did not show.
Your own domain and its subdomains count as first party (`siteUrl`). Cookies or storage of your own that the site cannot work without go under `runtime.necessaryStorage`.

Third-party requests are **recorded and blocked**, so a test never sends hits to your analytics. The price: what a third-party script loads by itself
is not seen. Use `--live` on a staging copy for a full picture, with `--strict` to fail for every service or host that the banner and the policy do not list.
To do that with your live site every week, see [Check the live site every week](scheduled-check.md).

The banner buttons are found with `runtime.acceptSelector` and `runtime.rejectSelector` in `consent.config.json` (the defaults match vanilla-cookieconsent v3).
Withdrawing and the single categories are tested with the consent-scan banner only.
When a deployed site does not open, `runtime --url` stops with code 2 instead of saying "ok". The browser is presented as a normal one, because the banner library hides itself from automated browsers.

## Limits

- An address that code puts together from pieces (`https://${host}/t.js`) is only seen in the browser, on the pages that were opened. What third-party scripts load themselves is only seen by `runtime --live`.
- A tracker on your own subdomain (`metrics.your-site.com`) counts as first party. If it is one, add that host under `hosts`.
- The phone screen is tested before a choice only. What loads only on phones after "accept all" is not compared with the banner.
- Code that starts only for some visitors (one language or country, every tenth visit) does not run in the test. In an inline script, analytics and marketing that nothing makes wait then fail the check. In a JavaScript file they are a warning: put such code inside `whenAllowed`.
- What a page keeps in IndexedDB is not seen. `.php` pages are not read: scan the deployed site with `runtime --url`.
- `404.html` is read, but not opened.
- What needs a login or several steps is not seen. On a deployed site (`runtime --url`) nothing is clicked, so a page that only a button opens needs `--pages`.
- An unknown host in your JavaScript fails the check when the code around it clearly loads it. Otherwise (`const API = "https://..."`, `fetch(API)`) it can be a link, your own server or a tracker:
  the check names it in a note, and you decide. `runtime` shows what the pages contact.
- A lazy loader of your own that copies `data-src` to `src` can load embeds without consent, and only the browser can show that. Remove it for iframes: the browser has `loading="lazy"`.
- Which scripts belong to which service comes from `data/services.json` (93 services, maintained by hand; see [Known services](configuration.md#known-services)).
  Cookie names and durations come from the Open Cookie Database after `update-db`; without it, only the short built-in lists are used.
  Review the generated policy before publishing.
- `"include": true` for a service in your JavaScript files is your word that it waits. The browser check confirms it when the service loads on one of the pages it opens.
- Code in event attributes (`onclick="..."`) is only checked for tags written in it.
- With a Content Security Policy, allow the inline script of `consent/head.html` by its hash or a nonce.
- With page changes without a reload (Astro `<ClientRouter />`), a tag of the layout runs once, like every other script there. To count later pages, send the page view on `astro:page-load`.
- The banner output targets vanilla-cookieconsent v3 first.
