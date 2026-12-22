# The cookie policy page

`generate` writes the policy section in two formats, per language:

| File | Use it when |
|---|---|
| `consent/policy.en.html` | your page is HTML/Astro/PHP/React: insert it as-is |
| `consent/policy.en.md`   | your page is Markdown/MDX |

It contains the intro, who the controller is (from `consent.config.json`), and a table with
category, service, provider, country, purpose, and cookie names with their durations, plus a link to each
provider's privacy policy. `consent/theme.css` styles the table and lets it scroll on phones; your own CSS wins. It is regenerated every time, so do not edit it by hand: change
`consent.config.json` instead (see [configuration.md](configuration.md#adjust-the-results)).

Include it in your policy page:

```astro
---
// Astro: src/pages/cookies.astro
import policy from "../../consent/policy.en.html?raw";
---
<h1>Cookie policy</h1>
<p>Your own text above the generated part ...</p>
<Fragment set:html={policy} />
```

```js
// Vite / any bundler
import policy from "../consent/policy.en.html?raw";
document.querySelector("#cookie-policy").innerHTML = policy;
```

```jsx
// React / Next (server component or build time)
import { readFileSync } from "node:fs";
const policy = readFileSync("consent/policy.en.html", "utf8");
export default () => <div dangerouslySetInnerHTML={{ __html: policy }} />;
```

```php
<?php readfile(__DIR__ . "/consent/policy.en.html"); ?>
```

Plain static HTML: paste the file's content into your policy page, or let a build step copy it in.
You write the rest of the policy page yourself (your own intro, retention, rights of the visitor).
The generated part is the list of services, which is the part that changes whenever a developer
adds a pixel.
