import "vanilla-cookieconsent/dist/cookieconsent.css";
import "../consent/theme.css";
import "../consent/init.js"; // starts the banner; also connects settings buttons that the router adds later
import policy from "../consent/policy.en.html?raw";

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
