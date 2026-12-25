import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import config from "../cloudflare.config.ts";

const production = "anone.yoiailabs.com";
const preview = "anone-preview.yoiailabs.com";

it("uses only the dedicated preview host in both deployment configurations", () => {
  const wrangler = unstable_readConfig({ config: "wrangler.toml" });
  expect(wrangler.preview_urls).toBe(false);
  expect(wrangler.routes).toEqual([
    { pattern: production, custom_domain: true },
    { pattern: preview, custom_domain: true, enabled: false, previews_enabled: true },
  ]);
  expect(config.worker.previewUrls).toBe(false);
  expect(config.worker.domains).toEqual([
    production,
    { hostname: preview, production: false, previews: true },
  ]);
});

it("keeps preview deployments out of search results", () => {
  const headers = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
  expect(headers).toContain(`https://:preview.${preview}/*\n  X-Robots-Tag: noindex`);
});
