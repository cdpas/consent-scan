export default defineNuxtConfig({
  app: {
    head: {
      link: [{ rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Inter" }],
      script: [
        { src: "https://www.googletagmanager.com/gtag/js?id=G-ABC123DEF4", async: true, type: "text/plain", "data-category": "analytics" },
        { src: "https://static.hotjar.com/c/hotjar-1.js", async: true }
      ]
    }
  }
});
