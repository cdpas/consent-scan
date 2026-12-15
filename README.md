# consent-scan

> Status: early prototype (milestone 1). Scan, check and generate work on built HTML. Design: [docs/design.md](docs/design.md).

A build-time consent scanner for frontend projects. It reads the built site, finds every
third-party script, iframe and pixel, matches them against a tracker database, and generates:

- the cookie-consent banner config (granular categories, scripts blocked until consent),
- the cookie table and privacy-policy section (purpose, provider, cookie names, duration),
- a CI check that fails the build when a new, unclassified third-party resource shows up.

Meant to be added as a dev dependency, with a few scripts in `package.json`:

```json
{
  "scripts": {
    "postbuild": "consent-scan check",
    "consent:scan": "consent-scan scan",
    "consent:build": "consent-scan generate"
  }
}
```

Not legal advice: the generated text is a template built from what the scan detected.

## Try it

```
npm i -D consent-scan        # not published yet; use a local checkout for now
npx consent-scan init        # writes consent.config.json, adds scripts to package.json
npm run build && npx consent-scan scan
npx consent-scan generate    # writes ./consent/ (banner config, cookie table, policy.en.md/html)
```

`check` runs as `postbuild` and fails the build when it finds a third-party host it does not know
or a non-necessary service that is not blocked until consent.

## Languages

English only. Adding another language needs no code, see [docs/adding-a-language.md](docs/adding-a-language.md).

## Limits

- Static scan of built HTML only (runtime-injected scripts are not seen yet).
- The service database (`data/services.json`, 30 entries) was written from public provider
  documentation and must be verified before relying on it. Cookie names and durations change.
- Output targets vanilla-cookieconsent v3 first.

## Development

TypeScript (strict). `npm run build` compiles to `dist/`, `npm test` builds and runs the tests.
