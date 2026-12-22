import "vanilla-cookieconsent/dist/cookieconsent.css";
import "../consent/theme.css";
import "./site.css";
import "../consent/init.js";
import * as CookieConsent from "vanilla-cookieconsent";
import policyEn from "../consent/policy.en.html?raw";
import policyIt from "../consent/policy.it.html?raw";
const policy = (navigator.language || "").startsWith("it") ? policyIt : policyEn;
const signal = navigator.globalPrivacyControl === true;

const nav = `<header class="nav"><div class="logo"><span class="dot"></span>Brightloom</div>
  <nav><a href="#/">Home</a><a href="#/cookies">Cookie policy</a><a href="../">consent-scan docs</a><a href="https://github.com/cdpas/consent-scan">GitHub</a></nav></header>`;
function render() {
  const app = document.querySelector("#app");
  if (location.hash === "#/cookies") {
    app.innerHTML = `${nav}<main class="doc"><p class="eyebrow">Legal</p><h1>Cookie policy</h1>${policy}</main>`;
  } else {
    app.innerHTML = `${nav}<main class="hero">
      <div class="copy"><p class="eyebrow">consent-scan demo · a made-up studio</p>
      <h1>We build calm, fast websites for independent brands.</h1>
      <p class="lead">Strategy, identity and code under one roof. Small team, short lines, no surprises.</p>
      <div class="cta"><a class="btn" href="#/">See our work</a><a class="btn ghost" href="#/">Book a call</a></div></div>
      <div class="media"><iframe width="560" height="315" data-src="https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ" data-category="embedded-media" title="Showreel"></iframe></div>
    </main>
    <section class="try"><h2>Try it</h2>
      <div><p><strong>A new service is added.</strong> Accept first, then pretend the site adds a service later: the banner comes back and names it.</p><button type="button" class="btn ghost" id="add-service">Add a service</button></div>
      <div><p><strong>Global Privacy Control.</strong> Pretend your browser asks sites not to sell or share data: marketing stays off, even after "Accept all".</p><a class="btn ghost" href="${signal ? location.pathname : "?gpc"}">${signal ? "Turn the signal off" : "Turn the signal on"}</a></div>
      <p id="try-note" role="status"></p>
    </section>`;
    document.querySelector("#add-service").addEventListener("click", addService);
  }
}

/** Demo only: makes the stored choice forget YouTube, as if the video was added to the site after it. */
function addService() {
  const choice = CookieConsent.getCookie();
  if (!choice.categories?.some((c) => c !== "necessary")) {
    document.querySelector("#try-note").textContent = "Accept something first: visitors who rejected everything are not asked again.";
    return;
  }
  const { "embedded-media": _, ...services } = choice.data.services;
  CookieConsent.setCookieData({ value: { services }, mode: "update" });
  location.reload();
}
addEventListener("hashchange", render);
render();
