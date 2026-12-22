# Adding a language

consent-scan ships English (`en`) and Italian (`it`). Every visible text (banner, preferences window, policy section)
comes from one JSON file per language, so adding a language is a translation job, with no code.

## Steps

1. Copy `i18n/en.json` to a new file named with the language code, for example `el.json`
   (Greek) or `it.json` (Italian). Use the same two-letter code the banner library expects.
2. Translate the **values**. Do not change the keys. Keep placeholders such as `{name}`, `{address}`,
   `{email}` and `{categories}` exactly as they are.
3. Set `"language"` inside the file to the same code.
4. Tell consent-scan to use it in `consent.config.json`:

   ```json
   { "languages": ["en", "el"] }
   ```

   The first language is the default of the banner. The banner picks the visitor's browser language
   when it matches one of the configured languages.
5. Run `npx consent-scan generate`. You get `policy.el.md`, `policy.el.html` and the banner config
   with both languages.

## Optional: service purposes and cookie durations

Two optional sections make the policy table fully translated. Without them those cells stay in English.

```json
"units": { "session": "sessione", "month": ["mese", "mesi"], "year": ["anno", "anni"] },
"services": { "ga4": "misura come i visitatori usano il sito" }
```

`units` translates durations such as "2 years" (singular, plural); durations in another shape stay as they are.
`services` gives each service's purpose by its id in `data/services.json`. See `i18n/it.json` for a complete example.

## Keeping your translation inside your own project

If you do not want to change this package, put the file in your project and point to the folder:

```json
{ "languages": ["en", "el"], "i18nDir": "consent-i18n" }
```

The file can be complete or hold only the texts you want to change: every other text comes from the built-in file of
that language. A language that is not built in falls back to English, and `consent-scan generate` lists the texts that are missing.

`{categories}` in `banner.description` becomes the categories the site uses, by their translated names.
`banner.onlyNecessary` is shown instead when the site uses nothing that needs consent.

## Contributing a language

Open a pull request that adds `i18n/<code>.json`. Please have a native speaker read the
`policy` section: it is legal-adjacent text, so wording matters more than in the banner.
The tests check that every language file has exactly the same keys as `en.json`.

## What is not translated

Country names come from Node (`Intl`), so they need no translation.
Service names, provider names and cookie names stay as the providers write them. Cookie durations
taken from the Open Cookie Database are only translated when they have the simple shape "2 years".
