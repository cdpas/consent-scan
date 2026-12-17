# Consent log on Cloudflare (Worker + D1)

Stores one row per visitor choice. Free tier is enough for small and medium sites.

```sh
cd templates/consent-log/cloudflare-worker   # or copy this folder into your project
npx wrangler login
npx wrangler d1 create consent-log           # copy the database_id into wrangler.toml
npx wrangler d1 execute consent-log --remote --file=schema.sql
# edit ALLOWED_ORIGINS in wrangler.toml, then:
npx wrangler secret put ADMIN_TOKEN          # a long random string, for looking records up
npx wrangler deploy                          # prints https://consent-log.<you>.workers.dev
```

Then in your site's `consent.config.json`:

```json
{ "consentLog": { "endpoint": "https://consent-log.<you>.workers.dev/log" } }
```

Run `npx consent-scan generate` and deploy the site.

**Look up a visitor's records** (they find their consent id in the cookie settings, or you read it from `cc_cookie`):

```sh
curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://consent-log.<you>.workers.dev/log?id=<consentId>"
```

**Retention:** delete old rows from time to time, for example everything older than the consent's lifetime plus the time
you may need to prove it:

```sh
npx wrangler d1 execute consent-log --remote --command "DELETE FROM consent_log WHERE received_at < date('now', '-3 years')"
```
