import { defineConfig } from "astro/config";
import consentScan from "consent-scan/astro";

// consentScan(): banner on every page + "consent-scan check" after each build
export default defineConfig({ site: "https://astro-example.test", integrations: [consentScan()] });
