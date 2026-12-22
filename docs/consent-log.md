# Consent log (optional)

A consent log is a record of each visitor's choice, so you can prove consent if a regulator asks. You only need it when
the site has non-necessary services (analytics, marketing, embeds). It is off unless you set an endpoint:

**Traditional hosting with PHP** (Plesk, cPanel): one setting, and nothing leaves your own hosting.

```json
{ "consentLog": { "php": true } }
```

Run `npm run consent:build`, commit and deploy as usual. The check after each build adds `consent-log.php` to the build folder, so your
pipeline uploads it with the site. Open `https://your-site/consent-log.php` once: it says whether it can save. The records go to a folder
that browsers cannot read, one for each site, without a database, and are deleted after 36 months (`"keepMonths": 24` changes that, `0` keeps everything).
It only takes records from your own site, in the exact form the banner sends, and limits how many one visitor and the whole site can save.
Behind Cloudflare or another CDN, add `"ipHeader": "CF-Connecting-IP"` (the header your CDN uses) so that this limit is per visitor.
Details: [`templates/consent-log/php`](../templates/consent-log/php).

**Your own endpoint:** set its address.

```json
{ "consentLog": { "endpoint": "https://consent-log.example.workers.dev/log" } }
```

In both cases `init.js` sends one small record on the first choice, on every change and when a choice is renewed (`action`: `first`, `change`, `renewed` for a new service, `signal` for Global Privacy Control), never on ordinary page views:
the anonymous consent id that the banner already creates, accepted and rejected categories, timestamps, the
banner version (a hash of the texts the visitor saw), language and page. No name, no email, no IP address in the record.
The preferences window shows the visitor's consent id, so they can quote it; `consentScan.consentId()` returns it.

The cookie policy says that the choice is recorded, and for how long if `keepMonths` is set.

## How many visitors accept?

Download the log files (by FTP: the `consent-log...` folder) and count them on your computer. Nothing is uploaded.

```bash
npx consent-scan stats consent-log/        # a folder, or single files; --json for other tools
```

```
412 visitor(s) chose something. First choice: accepted all 251 (61%), rejected all 124 (30%), chose some 37 (9%).
Changed it later: 9 (2%).
Allowed now: analytics 280 (68%), marketing 255 (62%).
```

Visitors who ignore the banner send no record, so they are not counted. A visitor who deletes cookies or uses a second device counts again.
For the Cloudflare Worker, export the table first: `npx wrangler d1 execute consent-log --remote --json --command "SELECT * FROM consent_log" > log.json`.

## Other places for the log

Without PHP, two more templates:

- [`templates/consent-log/cloudflare-worker`](../templates/consent-log/cloudflare-worker): Cloudflare Worker + D1 database
  (free tier), with lookup by consent id. Setup is five commands.
- [`templates/consent-log/node`](../templates/consent-log/node/server.mjs): a dependency-free Node server that appends
  JSON Lines, for a site that already has a server.

Any other backend works too: accept a `POST` with a JSON body (sent as `text/plain`) and store it.
