import * as CookieConsent from "vanilla-cookieconsent";
import "vanilla-cookieconsent/dist/cookieconsent.css";
import config from "../consent/banner.config.js";
import policy from "../consent/policy.en.html?raw";

CookieConsent.run(config);

// Tiny "router": the cookie policy is a view of the SPA that shows the generated HTML.
function render() {
  const app = document.querySelector("#app");
  if (location.hash === "#/cookies") {
    app.innerHTML = `<h1>Cookie policy</h1><p>Your own text here.</p>${policy}<p><a href="#/">Back</a></p>`;
  } else {
    app.innerHTML = `<h1>My SPA</h1><a href="#/cookies">Cookie policy</a> · <button type="button" data-cc="show-preferencesModal">Cookie settings</button>`;
  }
}
addEventListener("hashchange", render);
render();
