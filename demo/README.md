# consent-scan demo

The site behind https://cdpas.github.io/consent-scan/ and the README screenshots. "Brightloom" is made up.
No real analytics or ad tags are loaded: Google Analytics and the Meta Pixel are listed in `consent.config.json`
with `"include": true` so the banner and the policy show them. The YouTube video loads only after consent.

```sh
cd demo && npm install && npm run build && npx vite preview --base=/consent-scan/
```
