import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyColorFilter, COLOR_FILTERS, DEFAULT_COLOR_FILTER, colorFilterLabel, isColorFilter, normalizeColorFilter, type ColorFilter } from "./color-filter.ts";
import retiredColorFilters from "../tests/fixtures/retired-color-filters.json" with { type: "json" };
import { LOCALES } from "./i18n.ts";
import { ASPECT_MODES, IMAGE_FILTERS, SWAP_STYLES } from "./layout.ts";
import { exportFileName } from "./modes.ts";
import { pickTraceAttributes } from "./sentry.ts";
import { videoEventParams } from "./analytics.ts";

it("only offers auto and original, independently of blur", () => {
  expect(COLOR_FILTERS).toEqual(["auto", "none"]);
  expect(DEFAULT_COLOR_FILTER).toBe("auto");
  for (const filter of COLOR_FILTERS) {
    expect(isColorFilter(filter)).toBe(true);
    expect(normalizeColorFilter(filter)).toBe(filter);
  }
  for (const filter of [...retiredColorFilters, "blur-weak", "blur-strong", "", "Dramatic", "constructor", "toString", undefined, null, 1, {}]) {
    expect(isColorFilter(filter)).toBe(false);
    expect(normalizeColorFilter(filter)).toBe("none");
  }
});

it("has short, distinct labels in every locale", () => {
  for (const locale of LOCALES) {
    const labels = COLOR_FILTERS.map((filter) => colorFilterLabel(filter, locale));
    expect(new Set(labels).size).toBe(COLOR_FILTERS.length);
    for (const label of labels) {
      expect(label.length).toBeGreaterThan(0);
      expect(label.length).toBeLessThanOrEqual(10);
      expect(label).not.toContain("makerFilter");
    }
  }
  expect(colorFilterLabel("auto", "ja")).toBe("自動");
  expect(colorFilterLabel("auto", "en")).toBe("Auto");
  expect(colorFilterLabel("none", "ja")).toBe("オフ");
  expect(colorFilterLabel("none", "en")).toBe("Off");
  expect(colorFilterLabel("none", "ko")).toBe("끄기");
  expect(colorFilterLabel("none", "zh")).toBe("关");
});

describe("photo-adaptive grade", () => {
  const pixel = (r: number, g = r, b = r, alpha = 255) => [r, g, b, alpha];
  const sample = (pixels: number[][]) => {
    const data = new Uint8ClampedArray(pixels.flat());
    applyColorFilter(data, "auto");
    return Array.from({ length: pixels.length }, (_, i) => Array.from(data.slice(i * 4, i * 4 + 4)));
  };

  it("preserves every input byte when off, and never changes alpha", () => {
    const data = Uint8ClampedArray.from({ length: 1024 }, (_, i) => i % 256);
    const before = data.slice();
    applyColorFilter(data, "none");
    expect(data).toEqual(before);
    applyColorFilter(data, "auto");
    for (let i = 3; i < data.length; i += 4) expect(data[i]).toBe(before[i]);
    const clear = pixel(255, 120, 0, 0);
    expect(sample([clear])).toEqual([clear]);
    const scene = [pixel(24), pixel(80), pixel(150, 130, 90)];
    expect(sample([...scene, ...Array(100).fill(clear)]).slice(0, 3)).toEqual(sample(scene));
  });

  it("exposes the same patch differently at night and in bright skies, without making them the same day", () => {
    const scene = (key: number) => sample([pixel(110), ...Array(64).fill(pixel(key))]);
    const night = scene(24);
    const snow = scene(232);
    expect(night[0]![0]! - snow[0]![0]!).toBeGreaterThan(20);
    expect(night[1]![0]!).toBeLessThan(44);
    expect(snow[1]![0]!).toBeGreaterThan(175);
    expect(snow[1]![0]!).toBeLessThan(231);
    expect(scene(24)).toEqual(night);
  });

  it("keeps a monotonic, neutral monochrome ramp with detail above black and below white", () => {
    const ramp = sample(Array.from({ length: 256 }, (_, i) => pixel(i)));
    for (const [i, [r, g, b]] of ramp.entries()) {
      expect(r).toBe(g);
      expect(g).toBe(b);
      if (i) expect(r!).toBeGreaterThanOrEqual(ramp[i - 1]![0]!);
    }
    expect(ramp[0]![0]!).toBeGreaterThan(0);
    expect(ramp[0]![0]!).toBeLessThan(ramp[8]![0]!);
    expect(ramp[248]![0]!).toBeLessThan(ramp[255]![0]!);
    expect(ramp[255]![0]!).toBeLessThan(250);
  });

  it("opens up midtones while protecting the black and white points", () => {
    const ramp = sample([0, 32, 64, 96, 128, 160, 192, 208, 255].map(y => pixel(y)));
    expect(ramp[0]![0]).toBeLessThan(6);
    expect(ramp[2]![0]).toBeGreaterThanOrEqual(50);
    expect(ramp[3]![0]).toBeGreaterThanOrEqual(87);
    expect(ramp[5]![0]).toBeGreaterThanOrEqual(149);
    expect(ramp[7]![0]).toBeLessThan(215);
    expect(ramp[8]![0]).toBeLessThan(245);
  });

  it("anchors midtones and limits blue sky dominance without flattening an accent", () => {
    const scene = sample([pixel(46), pixel(110), pixel(208), pixel(77, 139, 211), pixel(247, 153, 30)]);
    // Keep separation, but leave faces and scenery brighter than the old toe.
    expect(scene[0]![1]).toBeGreaterThanOrEqual(32);
    expect(scene[0]![1]).toBeLessThan(40);
    expect(scene[1]![1]).toBeGreaterThanOrEqual(98);
    expect(scene[1]![1]).toBeLessThan(110);
    expect(scene[2]![1]).toBeGreaterThan(182);
    expect(scene[3]![2]! - scene[3]![0]!).toBeLessThan(85);
    expect(scene[4]![0]! - scene[4]![2]!).toBeGreaterThan(110);
  });

  it("adds blue to neutral shadows and rose to highlights only in colour photos; reins in vivid input", () => {
    const [dark, bright, vivid] = sample([pixel(32), pixel(204), pixel(224, 40, 38)]);
    expect(dark![2]! - dark![0]!).toBeGreaterThan(4);
    expect(bright![0]! - bright![1]!).toBeGreaterThan(3);
    expect(bright![2]! - bright![1]!).toBeGreaterThan(3);
    expect(vivid![0]! - vivid![1]!).toBeLessThan(150);
    expect(vivid![0]! - vivid![1]!).toBeGreaterThan(85);
  });
});

it("names every aspect × effect × blur × color × container combination", () => {
  const seen = new Set<string>();
  for (const mode of ASPECT_MODES) for (const style of SWAP_STYLES) for (const blur of IMAGE_FILTERS) {
    for (const color of COLOR_FILTERS) for (const ext of ["mp4", "webm"]) {
      const name = exportFileName(mode, style, ext, blur, color);
      const tags = ["anone", style, mode === "landscape" ? "16x9" : "9x16"];
      if (blur !== "none") tags.push(blur);
      if (color !== "none") tags.push(color);
      expect(name).toBe(`${tags.join("-")}.${ext}`);
      seen.add(name);
    }
  }
  expect(seen.size).toBe(48);
});

it("keeps filter as blur and admits color_filter separately in Sentry and analytics", () => {
  for (const blur of IMAGE_FILTERS) for (const color of COLOR_FILTERS) {
    const attrs = { filter: blur, color_filter: color };
    expect(pickTraceAttributes(attrs)).toEqual(attrs);
    expect(videoEventParams("landscape", "zoom", blur, color)).toMatchObject(attrs);
  }
  expect(pickTraceAttributes({ filter: "auto", color_filter: "blur-weak" })).toEqual({ color_filter: "none" });
  const app = readFileSync(new URL("./app.ts", import.meta.url), "utf8");
  expect(app.match(/filter: imageFilter,\s+color_filter: colorFilter,/g)).toHaveLength(2);
});

it.each([...retiredColorFilters, "future-filter", "constructor", undefined, null, 42, {}])(
  "normalizes invalid color %j in telemetry and filenames without changing blur",
  (value) => {
    // Simulate stale/runtime values crossing the TypeScript boundary.
    const color = value as ColorFilter;
    for (const blur of IMAGE_FILTERS) {
      expect(pickTraceAttributes({ filter: blur, color_filter: value })).toEqual({ filter: blur, color_filter: "none" });
      expect(videoEventParams("landscape", "zoom", blur, color)).toMatchObject({ filter: blur, color_filter: "none" });
      for (const extension of ["mp4", "webm"]) {
        expect(exportFileName("landscape", "zoom", extension, blur, color))
          .toBe(exportFileName("landscape", "zoom", extension, blur, "none"));
      }
    }
  },
);

it("never sets Canvas2D filter for color processing", () => {
  const source = readFileSync(new URL("./color-filter.ts", import.meta.url), "utf8");
  expect(source).not.toMatch(/\.filter\s*=/);
});
