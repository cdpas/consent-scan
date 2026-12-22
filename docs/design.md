# consent-scan: design

## Goal
A developer adds a pixel, analytics tag or embed to a site. The next build detects it, classifies it,
blocks it until consent, and updates the privacy policy text. No manual list of scripts to maintain.

## Why it does not exist yet
Open-source consent libraries (vanilla-cookieconsent, Klaro, tarteaucitron, open-consent) are banners.
The developer lists services and marks scripts by hand; a forgotten script silently loads without
consent. Paid tools (Cookiebot, CookieYes) crawl the live site and write the policy, but are closed
and subscription based. Nobody covers the build-time, in-repo version.

## Shape
npm dev dependency, TypeScript (strict), zero runtime dependencies, tests with node:test, MIT, Node >= 20. Works on the
build output folder, so it is framework independent (Astro, Nuxt, Vite, Next static export, plain HTML).

### Rules
- Unknown hosts are never guessed: they are listed as unclassified and fail `check` until the owner decides.
- The build is only read, except that `check` adds `consent-log.php` when the config asks for it. `check` verifies that blocking is real; `migrate --fix` changes source files, and only where the change is safe.
- `consent.config.json` belongs to the owner and is never overwritten. Everything in `consent/` is generated.
- Necessary services need no consent but still appear in the policy.
- Generated text is a template, not legal advice: the site owner is responsible.

### Code map
| Where | What |
|---|---|
| `src/cli.ts`, `src/commands/` | The commands: options and printed text only |
| `src/scan.ts`, `src/tags.ts`, `src/css.ts` | Reads the built HTML and CSS; reads and edits one opening tag |
| `src/js.ts` | Reads JavaScript: comments, strings, what waits for consent, addresses |
| `src/classify.ts` | Which service a tag or address belongs to, and whether it waits for consent |
| `src/generate.ts`, `src/banner.ts`, `src/policy.ts` | Writes `consent/`: banner files and cookie policy |
| `src/php-log.ts`, `templates/consent-log/` | Consent log: the PHP file added to the build; templates for other servers |
| `src/ocdb.ts` | Open Cookie Database (`update-db`) |
| `data/forms.json` | Form services that `migrate` names for the privacy policy |
| `src/migrate.ts`, `src/migrate/` | Finds and changes places in source files: markup, JavaScript, stylesheets, shared code, fixes, notes to check |
| `src/runtime.ts`, `src/runtime/` | Browser scan: page scenarios, their analysis, the local server |
| `src/astro.ts`, `src/astro-middleware.ts` | Astro integration |
| `data/services.json` | Services: domains, fingerprints, cookies, category, country. Most additions only need this file |
| `data/packages.json` | npm packages that start a service from code, by service id |
| `i18n/` | Texts, see [adding-a-language.md](adding-a-language.md) |

### Not planned
WordPress plugin, hosted dashboard, legal advice.
