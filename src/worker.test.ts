import { describe, expect, it } from "vitest";
import worker from "../worker/index.ts";

const JA_HTML = `<html lang="ja"><head><title>あのねジャンプメーカー</title><meta property="og:title" content="あのねジャンプメーカー" /><meta property="og:locale" content="ja_JP" /></head><body>maker</body></html>`;

function assetsEnv(body = JA_HTML) {
  return {
    ASSETS: {
      async fetch() {
        return new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
      },
    },
  };
}

describe("template video byte ranges", () => {
  const url = "https://anone.yoiailabs.com/official-assets/template/landscape.mp4";
  const bytes = new Uint8Array([0, 1, 128, 3, 4, 5, 255, 7]);
  const headers = { "content-type": "video/mp4", "cache-control": "public, max-age=86400", etag: '"v1"' };
  // The asset binding can return the entire file even for a Range request.
  const env = {
    ASSETS: {
      async fetch() {
        return new Response(bytes, { headers: { ...headers, "content-length": String(bytes.length) } });
      },
    },
  };

  it.each([
    ["bytes=0-", 0, 7], // Chromium starts with an open-ended request.
    ["bytes=0-1", 0, 1],
    ["bytes=2-5", 2, 5],
    ["bytes=6-99", 6, 7],
    ["bytes=-3", 5, 7],
  ] as const)("serves the exact bytes for %s", async (range, first, last) => {
    const res = await worker.fetch(new Request(url, { headers: { range } }), env);
    expect(res.status).toBe(206);
    expect(res.headers.get("content-type")).toBe("video/mp4");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("content-range")).toBe(`bytes ${first}-${last}/${bytes.length}`);
    expect(res.headers.get("content-length")).toBe(String(last - first + 1));
    expect(res.headers.get("cache-control")).toBe(headers["cache-control"]);
    expect(res.headers.get("etag")).toBe(headers.etag);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes.slice(first, last + 1));
  });

  it("does not combine cached bytes with a different revision", async () => {
    for (const tag of ['"v0"', 'W/"v1"']) {
      const res = await worker.fetch(new Request(url, { headers: { range: "bytes=2-", "if-range": tag } }), env);
      expect(res.status).toBe(200);
      expect(res.headers.has("content-range")).toBe(false);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    }
    const current = await worker.fetch(new Request(url, { headers: { range: "bytes=2-", "if-range": headers.etag } }), env);
    expect(current.status).toBe(206);
    expect(new Uint8Array(await current.arrayBuffer())).toEqual(bytes.slice(2));
  });

  it("can slice without a length header and leaves native partial responses alone", async () => {
    const req = new Request(url, { headers: { range: "bytes=6-" } });
    const part = await worker.fetch(req, { ASSETS: { fetch: async () => new Response(bytes, { headers }) } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 6-7/8");
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.slice(6));
    const native = new Response(bytes.slice(6), { status: 206, headers: { ...headers, "content-range": "bytes 6-7/8" } });
    expect(await worker.fetch(req, { ASSETS: { fetch: async () => native } })).toBe(native);
  });

  it("rejects unsatisfiable ranges without returning video bytes", async () => {
    for (const range of ["bytes=8-", "bytes=-0", "bytes=9-10"]) {
      const res = await worker.fetch(new Request(url, { headers: { range } }), env);
      expect(res.status).toBe(416);
      expect(res.headers.get("content-range")).toBe("bytes */8");
      expect(res.body).toBeNull();
    }
  });

  it("preserves whole downloads and ignores malformed or multipart ranges", async () => {
    for (const range of ["", "bytes=-", "bytes=0-1,4-5", "items=0-1"]) {
      const req = new Request(url, range ? { headers: { range } } : {});
      const res = await worker.fetch(req, env);
      expect(res.status).toBe(200);
      expect(res.headers.get("accept-ranges")).toBe("bytes");
      expect(res.headers.has("content-range")).toBe(false);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    }
  });

  it("never slices a HEAD, compressed response or SPA fallback", async () => {
    const req = new Request(url, { headers: { range: "bytes=1-" } });
    const head = await worker.fetch(new Request(req, { method: "HEAD" }), {
      ASSETS: { fetch: async () => new Response(null, { headers }) },
    });
    expect(head.status).toBe(200);
    expect(head.headers.get("accept-ranges")).toBe("bytes");
    expect(head.body).toBeNull();
    const missing = await worker.fetch(req, assetsEnv());
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    const encoded = new Response(bytes, { headers: { ...headers, "content-encoding": "gzip" } });
    expect(await worker.fetch(req, { ASSETS: { fetch: async () => encoded } })).toBe(encoded);
  });
});

describe("worker fetch", () => {
  it("returns 404 for non-page paths so Workers assets can serve them", async () => {
    const response = await worker.fetch(new Request("https://anone.yoiailabs.com/og.png"));
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("Not found");
  });

  it("does not serve SPA HTML as an immutable hashed script", async () => {
    const env = {
      ASSETS: {
        async fetch() {
          return new Response("<!DOCTYPE html><html><body>fallback</body></html>", {
            status: 200,
            headers: {
              "content-type": "text/html; charset=utf-8",
              "cache-control": "public, max-age=31536000, immutable",
            },
          });
        },
      },
    };
    const response = await worker.fetch(
      new Request("https://anone.yoiailabs.com/_astro/MakerApp.missing.js"),
      env,
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type") ?? "").not.toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("Not found");
  });

  it("passes a real hashed script through with its cache header", async () => {
    const env = {
      ASSETS: {
        async fetch() {
          return new Response("export {}", {
            status: 200,
            headers: {
              "content-type": "text/javascript",
              "cache-control": "public, max-age=31536000, immutable",
            },
          });
        },
      },
    };
    const response = await worker.fetch(new Request("https://anone.yoiailabs.com/_astro/app.js"), env);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("javascript");
    expect(response.headers.get("cache-control")).toContain("immutable");
    expect(await response.text()).toBe("export {}");
  });

  it("lets prefixed locales fall through to static HTML", async () => {
    const response = await worker.fetch(new Request("https://anone.yoiailabs.com/en"));
    expect(response.status).toBe(404);
    const privacy = await worker.fetch(new Request("https://anone.yoiailabs.com/en/privacy"));
    expect(privacy.status).toBe(302);
    expect(privacy.headers.get("location")).toBe("/privacy");
    const terms = await worker.fetch(new Request("https://anone.yoiailabs.com/ko/terms?from=x"));
    expect(terms.status).toBe(302);
    expect(terms.headers.get("location")).toBe("/terms?from=x");
  });

  it("serves Japanese HTML when the browser prefers Japanese", async () => {
    const response = await worker.fetch(
      new Request("https://anone.yoiailabs.com/", { headers: { "accept-language": "ja-JP,ja;q=0.9" } }),
      assetsEnv(),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("あのねジャンプメーカー");
    expect(response.headers.get("vary")).toBe("Cookie");
  });

  it("asks ASSETS for the original URL so auto-trailing-slash cannot loop", async () => {
    let fetched = "";
    const env = {
      ASSETS: {
        async fetch(input: Request | URL) {
          const href = input instanceof Request ? input.url : String(input);
          fetched = new URL(href, "https://anone.yoiailabs.com").pathname;
          return new Response("<html lang=\"ja\">maker</html>", {
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        },
      },
    };
    const response = await worker.fetch(
      new Request("https://anone.yoiailabs.com/", { headers: { "accept-language": "ja" } }),
      env,
    );
    expect(response.status).toBe(200);
    expect(fetched).toBe("/");
  });

  it("keeps Japanese HTML on / even when Accept-Language prefers English", async () => {
    const response = await worker.fetch(
      new Request("https://anone.yoiailabs.com/", {
        headers: {
          "accept-language": "en-US,en;q=0.9",
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
        },
      }),
      assetsEnv(),
    );
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('lang="ja"');
    expect(html).toContain('property="og:title" content="あのねジャンプメーカー"');
    expect(html).toContain('property="og:locale" content="ja_JP"');
    expect(response.headers.get("vary")).toBe("Cookie");
  });

  it("redirects retired community URLs to the locale top page", async () => {
    const cases = [
      ["/community", "/"],
      ["/community/", "/"],
      ["/community?from=x", "/?from=x"],
      ["/ja/community", "/"],
      ["/ja/community/?q=1", "/?q=1"],
      ["/en/community", "/en"],
      ["/en/community/", "/en"],
      ["/ko/community", "/ko"],
      ["/zh/community/", "/zh"],
    ] as const;
    for (const [from, to] of cases) {
      const response = await worker.fetch(
        new Request(`https://anone.yoiailabs.com${from}`, {
          headers: { "accept-language": "ko", cookie: "anone-locale=en" },
        }),
        assetsEnv(),
      );
      expect(response.status, from).toBe(301);
      expect(response.headers.get("location"), from).toBe(to);
    }
    const unknown = await worker.fetch(new Request("https://anone.yoiailabs.com/fr/community"));
    expect(unknown.status).toBe(404);
  });

  it("redirects /make when a language cookie is set", async () => {
    const response = await worker.fetch(
      new Request("https://anone.yoiailabs.com/make", {
        headers: { cookie: "anone-locale=en" },
      }),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/en/make/");
  });

  it("redirects / when a language cookie is set", async () => {
    const response = await worker.fetch(
      new Request("https://anone.yoiailabs.com/", {
        headers: { "accept-language": "ja", cookie: "anone-locale=zh" },
      }),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/zh");
  });

  it("canonicalizes /ja onto /", async () => {
    const response = await worker.fetch(new Request("https://anone.yoiailabs.com/ja"));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/");
  });

  it("serves /privacy and redirects it with the locale cookie", async () => {
    const response = await worker.fetch(
      new Request("https://anone.yoiailabs.com/privacy", {
        headers: { "accept-language": "en" },
      }),
      assetsEnv("<html lang=\"ja\"><title>プライバシーポリシー</title></html>"),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("プライバシーポリシー");

    const stayed = await worker.fetch(
      new Request("https://anone.yoiailabs.com/privacy", {
        headers: { cookie: "anone-locale=en" },
      }),
      assetsEnv("<html lang=\"ja\"><title>プライバシーポリシー</title></html>"),
    );
    expect(stayed.status).toBe(200);
    expect(await stayed.text()).toContain("プライバシーポリシー");

    const canonical = await worker.fetch(new Request("https://anone.yoiailabs.com/ja/privacy"));
    expect(canonical.status).toBe(302);
    expect(canonical.headers.get("location")).toBe("/privacy");
  });

  it("serves /terms and redirects it with the locale cookie", async () => {
    const response = await worker.fetch(
      new Request("https://anone.yoiailabs.com/terms", {
        headers: { "accept-language": "en" },
      }),
      assetsEnv("<html lang=\"ja\"><title>利用規約</title></html>"),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("利用規約");

    const stayed = await worker.fetch(
      new Request("https://anone.yoiailabs.com/terms", {
        headers: { cookie: "anone-locale=en" },
      }),
      assetsEnv("<html lang=\"ja\"><title>利用規約</title></html>"),
    );
    expect(stayed.status).toBe(200);
    expect(await stayed.text()).toContain("利用規約");

    const canonical = await worker.fetch(new Request("https://anone.yoiailabs.com/ja/terms"));
    expect(canonical.status).toBe(302);
    expect(canonical.headers.get("location")).toBe("/terms");
  });

  it("serves Japanese / to Googlebot even when Accept-Language is English", async () => {
    const response = await worker.fetch(
      new Request("https://anone.yoiailabs.com/", {
        headers: {
          "accept-language": "en-US,en;q=0.9",
          "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
        },
      }),
      assetsEnv(),
    );
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("あのねジャンプメーカー");
    expect(html).toContain("ja_JP");
  });

  it("does not language-redirect Twitterbot, Facebook, or LINE on /", async () => {
    for (const userAgent of [
      "Twitterbot/1.0",
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
      "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari Line/13.6.0",
    ]) {
      const response = await worker.fetch(
        new Request("https://anone.yoiailabs.com/", {
          headers: { "accept-language": "en", "user-agent": userAgent },
        }),
        assetsEnv(),
      );
      expect(response.status, userAgent).toBe(200);
      expect(await response.text()).toContain('og:title" content="あのねジャンプメーカー"');
    }
  });
});
