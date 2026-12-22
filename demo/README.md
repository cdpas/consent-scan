# consent-scan demo

The site behind https://cdpas.github.io/consent-scan/. Two pages: `index.html` is the project page (what it is, how it works, quick start, FAQ; no cookies, no third-party scripts), and `demo/index.html` is the sample site "Brightloom" (made up) with the banner, used for the live demo at `/consent-scan/demo/` and the README screenshots. The demo page is `noindex`, so search engines index the project page.
No real analytics or ad tags are loaded: Google Analytics and the Meta Pixel are listed in `consent.config.json`
with `"include": true` so the banner and the policy show them. The YouTube video loads only after consent.
The "Try it" buttons play a site that adds a service later, and a browser that sends Global Privacy Control (`?gpc`).

```sh
cd demo && npm install && npm run build && npx vite preview --base=/consent-scan/   # then open /consent-scan/ and /consent-scan/demo/
```
