import { defineConfig } from "vite";
import { resolve } from "node:path";

// Two pages: the docs (index.html) and the sample site with the banner (demo/index.html).
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        docs: resolve(import.meta.dirname, "index.html"),
        demo: resolve(import.meta.dirname, "demo/index.html"),
      },
    },
  },
});
