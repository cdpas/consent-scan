window.consentScan.whenAllowed("analytics", () => {
  const s = document.createElement("script");
  s.src = "https://static.hotjar.com/c/hotjar-1.js";
  document.head.appendChild(s);
});
