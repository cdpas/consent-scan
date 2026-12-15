# consent-scan

> Status: design stage. Nothing works yet. See [docs/design.md](docs/design.md).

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
