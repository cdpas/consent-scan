# Consent log on Cloudflare as a separate Worker

**Is your site itself on Cloudflare?** Then you do not need this folder: set `"consentLog": { "cloudflare": true }` and follow
[the guide](../../../docs/consent-log.md#cloudflare). This folder is for a site on another host, or for one log for several sites.

```sh
npx wrangler login
npx wrangler d1 create consent-log           # copy the database_id into wrangler.toml
# edit ALLOWED_ORIGINS in wrangler.toml, then:
npx wrangler deploy                          # prints https://consent-log.<you>.workers.dev
```

Open `https://consent-log.<you>.workers.dev/log`: it says whether it can save. It makes its own tables. Then in your site's `consent.config.json`:

```json
{ "consentLog": { "endpoint": "https://consent-log.<you>.workers.dev/log", "keepMonths": 36 } }
```

Run `npm run consent:build` and deploy the site.

**Look up a visitor's records** (the cookie settings show the consent id): set a long random string with `npx wrangler secret put ADMIN_TOKEN`, then

```sh
curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://consent-log.<you>.workers.dev/log?id=<consent id>"
```

**Retention:** records older than 36 months are deleted. Change `KEEP_MONTHS` at the top of `worker.js`, and `keepMonths` in the config with it: the policy names it.
