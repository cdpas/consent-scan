# Configuration: `consent.config.json`

## Adjust the results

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

- **Unknown host** (not in the built-in database): add it under `hosts` with a category, or under `ignore`: a host (its subdomains count too) or the start of an address, like `cdn.example.com/fonts/`. A known service is not hidden by `ignore`: it has its own settings under `services`.
- **Not that service**: `"enabled": false` when a match is wrong. It hides the service from the check, the banner and the policy, so never use it
  for something your site really loads. The check prints a warning when it does.
- **Needs your decision**: Google reCAPTCHA, hCaptcha and Sentry are often called necessary, but not everybody agrees (in 2023 France's CNIL
  [fined Cityscoot](https://www.hunton.com/privacy-and-cybersecurity-law-blog/cnil-issues-e125000-fine-against-e-scooter-rental-company), among other things for reCAPTCHA without consent).
  Plausible, Fathom and Umami set no cookies, and many sites use them without consent, but the rules differ by country.
  `check` fails until you set their category yourself: `"recaptcha": { "category": "necessary" }`, or `"preferences"` and load it after consent.
- **Change category or wording**: `category` / `purpose` / `provider` under `services` (for example your own company for self-hosted Matomo).
- **Country**: where the provider and its parent company are based, as a two-letter code or a list (`["IE", "US"]`); the policy shows the name in its language. It is not a promise about where the data is stored: the provider's own policy says that.
- **Typing mistakes** stop the command: an unknown key, category or service id is named. Keys that start with `$` or `_` are yours, for notes.
- Your edits survive: the tool never rewrites `consent.config.json` after `init`.

## Known services

`data/services.json` knows 93 services. Anything else shows up as an unknown host to classify in `consent.config.json`.

- **necessary**: BugSnag, Cloudflare Turnstile, Cookiebot (consent manager), CookieYes (consent manager), Fathom Analytics, Google reCAPTCHA, hCaptcha, iubenda (consent manager), LaunchDarkly, Lorem Picsum, OneTrust (consent manager), PayPal, Plausible Analytics, Sentry, Stripe, Umami, Usercentrics (consent manager)
- **preferences**: Adobe Fonts, Crisp chat, Google Fonts, tawk.to chat, Tidio chat, UserWay, Zendesk chat
- **analytics**: Amplitude, Cloudflare Web Analytics, Crazy Egg, Datadog, Firebase Analytics, FullStory, Google Analytics 4, Heap, Histats, Hotjar, LogRocket, Lucky Orange, Matomo, Microsoft Clarity, Mixpanel, Mouseflow, New Relic, Optimizely, PostHog, RudderStack, Segment, ShinyStat, Smartlook, StatCounter, VWO, Yandex Metrica
- **marketing**: Amazon Ads tag, Brevo (Sendinblue), Criteo, Drift, Google Ad Manager, Google Ads conversion, Google AdSense, Google Tag Manager, HubSpot, Intercom, Klaviyo, LinkedIn Insight Tag, Mailchimp, Meta Pixel, Microsoft Advertising (UET), Outbrain, Pinterest Tag, Reddit Pixel, ShareThis, Snap Pixel, Taboola, TikTok Pixel, X (Twitter) pixel
- **embedded-media**: Cal.com, Calendly, Dailymotion video, Disqus comments, Facebook posts and plugins, Google Maps, Instagram embed, Jotform, Mapbox, OpenStreetMap, SoundCloud embed, Spotify embed, TikTok videos, Trustpilot widget, Twitch, Typeform, Vimeo video, Wistia video, X (Twitter) posts, YouTube video

Categories are defaults. Override any of them in `consent.config.json` (`services.<id>.category`). Corrections and new services are welcome as pull requests: add the entry, then `npm test` checks that no domain is claimed twice.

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

## Languages

English and Italian are included. Pick them in `consent.config.json`; the banner follows the visitor's browser language,
and you get one policy file per language (`policy.en.html`, `policy.it.html`):

```json
{ "languages": ["en", "it"] }
```

When your pages exist in several languages, `"bannerLanguage": "page"` makes the banner follow `<html lang>` instead of the browser.

To change single texts, put a file with only those in your project, for example `consent-texts/en.json`, and set `"i18nDir": "consent-texts"`:

```json
{ "banner": { "description": "We measure visits and show videos, only if you agree: {categories}." } }
```

All other texts stay as they are. The keys are in [`i18n/en.json`](../i18n/en.json); a banner text can hold links and `<strong>`.

Adding another language needs no code: [adding-a-language.md](adding-a-language.md).
