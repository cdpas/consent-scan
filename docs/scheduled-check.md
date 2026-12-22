# Check the live site every week

`consent-scan check` looks at your build. It cannot see what changes later without a build: a tag that somebody adds in Google Tag Manager,
or a widget that starts to load something new. A scheduled job can: it opens the live site and writes an issue when it finds something.

## Set it up on GitHub

You need the generated `consent/` folder and `consent.config.json` in the repository, and `playwright-core` as a dev dependency.

```bash
npm i -D playwright-core
mkdir -p .github/workflows
cp node_modules/consent-scan/templates/scheduled-check/consent-check.yml .github/workflows/
```

Set `SITE` in the copied file to the address of your site, commit it and push. Then start it once by hand: **Actions**, "Consent check of the live site", **Run workflow**.

Every Monday it opens up to 20 pages, without a choice, after "accept all", after "reject all" and after withdrawing. When it finds a problem it opens one issue.
While that is open, it adds a comment only when the problems change, and it closes the issue when they are gone. GitHub sends you its usual mail about issues and comments.
When the site does not open at all, the job itself fails and the issue stays as it is.

## What it reports

- what `check` also fails for: a service, host or cookie before the choice, after reject or after withdrawing,
- a service or host after "accept all" that the banner and the policy do not list.

The first run can list hosts that your tags use themselves. Describe each one once in `consent.config.json`, under `hosts` with `"include": true` (then run `consent:build`), or under `ignore` when it belongs to a service
that is listed already. After that, only new ones open an issue.

## Good to know

- Third-party tags really run in this check (`--live`), so each page counts as a few visits in your statistics.
- The visits come from GitHub's computers, mostly in the United States. A site or tag that behaves differently per country can show something else to visitors in Europe.
- GitHub stops scheduled jobs in a public repository after 60 days without activity. Turn it on again in **Actions**.
- Somewhere else than GitHub, run this command from any scheduler. It ends with code 1 when there is a problem, and with 2 when it could not test, for example because the site is down:

```bash
npx consent-scan runtime --url https://example.com/ --live --strict --max 20
```
