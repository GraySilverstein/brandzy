import cacheWix from "@wix/astro-wix-hosting-adapter/cache";
import tailwindcss from "@tailwindcss/vite";
// @ts-check
import { defineConfig, envField } from "astro/config";
import wix from "@wix/astro";
import wixPages from "@wix/astro-pages";
import react from "@astrojs/react";
import wixHostingAdapter from "@wix/astro-wix-hosting-adapter";

// Brandzy — Option A: 100% Wix-managed Headless (Astro + React 19 UI)
export default defineConfig({
  cache: { provider: cacheWix() },
  routeRules: {},
  vite: { plugins: [tailwindcss()] },
  // Item pages (dynamic routes that export `wixMetadata` with an `appDefId`) render their own
  // <SEO.Tags>, so Wix does not inject the static-page SEO tags on them a second time.
  integrations: [
    wix({ htmlEmbeds: { skipStaticSeoTagsOnItemPages: true } }),
    wixPages(),
    react(),
  ],
  security: { checkOrigin: false },
  adapter: wixHostingAdapter(),
  image: {
    domains: ["static.wixstatic.com"],
  },
  env: {
    schema: {
      BRANDZY_JOBS_SECRET: envField.string({ context: "server", access: "secret", optional: true }),
      RAZORPAY_WEBHOOK_SECRET: envField.string({ context: "server", access: "secret", optional: true }),
      SHOPIFY_WEBHOOK_SECRET: envField.string({ context: "server", access: "secret", optional: true }),
      GEMINI_API_KEY: envField.string({ context: "server", access: "secret", optional: true }),
      BRANDZY_PUBLIC_SITE_URL: envField.string({ context: "client", access: "public", optional: true }),
    },
  },
  output: "server",
});