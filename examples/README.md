# Examples

- [`astro/`](astro): static site generation (SSG) with Astro. Policy page is an Astro page.
- [`nuxt/`](nuxt): Nuxt (SPA / static generate); `npm run generate` instead of build.
- [`vite-spa/`](vite-spa): single-page app with Vite (works the same for React, Vue, Svelte).

The examples use `"consent-scan": "file:../.."` so they run against this checkout. In your own project install the published package: `npm i -D consent-scan`.

```bash
cd examples/astro            # or examples/vite-spa
npm install
npx consent-scan init        # only if consent/ does not exist yet (creates starter files)
npm run build                # postbuild runs "consent-scan check"
npm run consent:build        # writes consent/ (banner config + policy); commit it
```
