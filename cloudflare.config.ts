import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "mini-racer",
    compatibilityDate: "2026-12-30",
    domains: ["mini-racer.holden.dev"],
  },
});
