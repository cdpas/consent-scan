# The banner: `consent/init.js`

What the generated banner does, and how to change it. Set-up for your framework: [frameworks.md](frameworks.md).

## Set-up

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

| File | What it does |
|---|---|
| `consent/head.html` | tiny inline script that must run first: queue for tags that wait for consent, and **Google Consent Mode v2** defaults (everything denied) when Google tags are detected |
| `consent/init.js` | starts the banner, sends Consent Mode updates when the visitor chooses, runs tags that waited, loads embeds, adds a floating cookie button |
| `consent/theme.css` | your colours (from `theme` in `consent.config.json`) and the floating button style |

Prefer to start vanilla-cookieconsent yourself? `import config from "../consent/banner.config.js"` and `CookieConsent.run(config)`.
You then also handle embeds, delayed tags, Consent Mode and settings buttons that are added after the page has loaded.

## What it does

**Tags that your own code loads later** (for example "after the first scroll"): wrap them so they start only
after the category is accepted. Calls made before the banner code has loaded are queued.

```js
window.consentScan.whenAllowed("analytics", function () {
  var s = document.createElement("script");
  s.src = "https://www.googletagmanager.com/gtag/js?id=G-XXXX";
  document.head.appendChild(s);
});
```

Two more helpers: `consentScan.allowed("analytics")` says whether a category is allowed right now (use it in an `if`; it does not wait for a later choice), and
`consentScan.showPreferences()` opens the settings.

`check` reads which part of a script is inside `consentScan.whenAllowed(...)`, with the functions used only there. The rest of the script counts as
running at once. Pass a function, not a call: `whenAllowed("analytics", load())` runs `load` at once. It fails when the category differs from the service's category in the policy (for example a marketing tag released by analytics consent).

When a visitor withdraws a category, `init.js` reloads the page: scripts that already run cannot be stopped, the reload starts the page without them. Their cookies are cleared first, and so are entries in the browser's
storage (`localStorage`, `sessionStorage`) with the name of one of these cookies. Data under other names stays: add the name to `cookies` of a host under `hosts`, or clear it in your own code.

**A new service later:** the choice in the cookie `cc_cookie` remembers which services it was about. When you add a service, visitors
who allowed its category see the banner again with "New since your last choice: ...", and nothing that needs consent loads until they
choose. A new category asks everyone who allowed something. Visitors who rejected everything are not asked again, and removing a
service asks nobody. This works for choices made with 0.8.0 or later: when you upgrade from an older version, publish the upgrade
first and add new services after it.

**Google and Microsoft tags** also want to hear the choice in their own way, or they measure less. `init.js` tells Google (Consent Mode v2),
Microsoft Advertising (UET consent mode) and Microsoft Clarity (`consentv2`), when your site uses them. The tags still load only after consent.
If Tag Manager loads one of the Microsoft tags, list it with `"include": true` (`bing-uet`, `clarity`). Clarity sets cookies only when the visitor also allows marketing;
without it, it counts each page view by itself.

**The Amazon Ads tag** needs the visitor's country with the choice, and a static site does not know it. If your server or CDN can write the country into the page,
load Amazon's consent helper in front of the tag, and both only after consent:

```html
<script>
  window.consentScan.whenAllowed("marketing", function () {
    function add(src, then) { var s = document.createElement("script"); s.src = src; s.onload = then; document.head.appendChild(s); }
    add("https://c.amazon-adsystem.com/aat/amzn-consent.js", function () {
      window.amznConsent({ countryCode: "DE", enableAdStorage: true, enableUserData: true }); // the visitor's real country
      add("https://c.amazon-adsystem.com/aat/amzn.js");
    });
  });
</script>
```

Your usual `amzn("addTag", ...)` lines go before it, in the same `whenAllowed`.

**Global Privacy Control:** some browsers send a "do not sell or share my data" signal, which California and other US states make
binding. With it, marketing stays off even after "Accept all", and the banner says so; the visitor can still turn marketing on with
its own switch. If someone allowed marketing before turning the signal on, it is switched off without a new banner. The policy
explains this too. To ignore the signal: `"globalPrivacyControl": false`.

**Tags started after a click:** old snippets expect a page that is still loading. `init.js` helps them: their `load` and `DOMContentLoaded` listeners run
at once, and `document.write` adds to the page instead of replacing it. Code in `whenAllowed` starts after the tags of the page, so it can use what they create.

**Embeds** (YouTube, Maps, podcasts): use `data-src` instead of `src`. `init.js` shows a short notice that names the provider,
with a button that allows "embedded-media" and shows the content, and one for the settings. It works for iframes added later by Vue/React too:

```html
<iframe data-src="https://www.google.com/maps/embed?..." width="600" height="450"></iframe>
```

**Text:** the banner names the categories your site uses. Set `policyUrl` and it also links to your privacy or cookie page:

```json
{ "policyUrl": "/privacy/" }
```

With several languages: `"policyUrl": { "en": "/privacy/", "it": "/it/privacy/" }`. To change single texts, see [Languages](configuration.md#languages).

**Colours:** put vanilla-cookieconsent CSS variables under `theme` in `consent.config.json`:

```json
{ "theme": { "--cc-bg": "#ffffff", "--cc-primary-color": "#252a34", "--cc-btn-primary-bg": "#252a34", "--cc-btn-primary-color": "#ffffff" } }
```

(all variables: https://cookieconsent.orestbida.com/advanced/ui-customization.html). Other options: `"floatingButton": false`,
`"googleConsentMode": false`, `"imageHosts": "fail"` (every unknown host needs a decision, also one that only serves pictures; by default those are a note, and only
invisible pictures and addresses like `/pixel` or `/collect` fail).

## What it does not do

Things this does **not** do (iubenda does): automatic legal text for the whole privacy policy (only the cookie/service part is
generated), and TCF for ad networks (Google asks for a certified consent tool for personalised AdSense ads in Europe; this is not one, see [ads.md](ads.md)). Proof of consent is optional and goes to your own endpoint: see [Consent log](consent-log.md).
