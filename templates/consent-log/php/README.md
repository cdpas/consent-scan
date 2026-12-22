# Consent log on PHP hosting

For traditional hosting (Plesk, cPanel and similar). One file, no database, no outside service: the records stay on your own hosting.
Needs PHP 7.3 or later.

1. In `consent.config.json`:

   ```json
   { "consentLog": { "php": true, "keepMonths": 36 } }
   ```

2. Run `npm run consent:build`, commit and deploy. `consent-scan check` (which runs after each build) adds `consent-log.php` to the build folder.

3. Open `https://your-site/consent-log.php`. It says "The consent log is ready." or what is wrong. If you see the code of the file, this host does not run PHP.

If your site is in a subfolder, add its address: `"endpoint": "/shop/consent-log.php"`. To change more than the retention, copy the file into your
own `public/` folder, edit the settings at its top, and set `"endpoint": "/consent-log.php"` instead of `"php": true`.

**Where the records are:** one file per month, such as `consent-2026-12.php`, with one JSON record per line. They are in a folder next to
the web root and named after it (`consent-log-httpdocs`), so two sites on one account keep their records apart, and where browsers cannot reach them. If the host does not let PHP write there, the folder is `consent-log`, next to
`consent-log.php`; opening the files in a browser then shows nothing. In that case, make sure that your deployment does not delete files it did not
upload, or set `LOG_DIR` to another folder.

**Look up a visitor's records:** they find their consent id in the cookie settings. Download the files by FTP and search for that id.

**Retention:** files older than 36 months are deleted when a new month starts. Change it with `keepMonths`; 0 keeps everything.

**Against abuse:**

- Other websites cannot send records: the browser says where a request comes from, and only your own site is accepted.
- A record must have exactly the form that the banner sends (id, dates, known actions, category names). Anything else is refused, and unknown fields are dropped.
- One address can save 30 records in 10 minutes, and the whole site 5 MB a day (over 10,000 records). The numbers are at the top of the file.
- Nothing can be read through the script. The files are outside the web root, or stop at their first line when opened.
- There is no secret token on purpose: everything in a website is public, so a program could read the token as easily as your visitors' browsers do.
  A program can still write a few made-up records within the limits. They cannot change or remove a real one.

**Behind a CDN** (Cloudflare and similar) add its header, or all visitors share one limit: `"ipHeader": "CF-Connecting-IP"`.

**Privacy:** the records have no IP address. For the limit, the script keeps a scrambled form of the address, with a key that changes every day; it goes away with
the first record after 10 minutes. Your web server's own access log usually does, as for any other request.
