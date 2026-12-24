import { describe, expect, it } from "vitest";
import { OUTPUTS, outputSize } from "./layout.ts";
import {
  ensureCanvasSize,
  PORTRAIT_PREVIEW_RESOLUTION_SCALE,
  PREVIEW_RESOLUTION_SCALE,
  previewResolutionScale,
  scaleCanvasSize,
} from "./canvas-size.ts";

describe("ensureCanvasSize", () => {
  it("does not rewrite the bitmap when the size is already correct", () => {
    const writes: Array<[number, number]> = [];
    const canvas = {
      _w: 608,
      _h: 1080,
      get width() {
        return this._w;
      },
      set width(value: number) {
        writes.push([value, this._h]);
        this._w = value;
      },
      get height() {
        return this._h;
      },
      set height(value: number) {
        writes.push([this._w, value]);
        this._h = value;
      },
    };
    expect(ensureCanvasSize(canvas, 608, 1080)).toBe(false);
    expect(writes).toEqual([]);
  });

  it("resizes when the aspect changes", () => {
    const canvas = { width: 608, height: 1080 };
    expect(ensureCanvasSize(canvas, 1920, 1080)).toBe(true);
    expect(canvas).toEqual({ width: 1920, height: 1080 });
  });
});

describe("PREVIEW_RESOLUTION_SCALE", () => {
  it("previews both aspects at one third of the export frame", () => {
    expect(PREVIEW_RESOLUTION_SCALE).toBeCloseTo(1 / 3, 12);
    expect(PORTRAIT_PREVIEW_RESOLUTION_SCALE).toBe(PREVIEW_RESOLUTION_SCALE);
    expect(previewResolutionScale("landscape")).toBe(PREVIEW_RESOLUTION_SCALE);
    expect(previewResolutionScale("portrait")).toBe(PORTRAIT_PREVIEW_RESOLUTION_SCALE);
  });

  it("uses the displayed width and pixel density, in stable 16:9 steps capped at the export resolution", () => {
    expect(previewResolutionScale("portrait", 300, 2)).toBe(2 / 3);
    expect(previewResolutionScale("landscape", 460, 2)).toBe(1 / 2);
    expect(previewResolutionScale("portrait", 520, 2)).toBe(1);
    expect(previewResolutionScale("landscape", 1100, 2)).toBe(1);
    expect(previewResolutionScale("portrait", 0, 3)).toBe(1 / 3);
    expect(previewResolutionScale("portrait", NaN, 2)).toBe(1 / 3);
    for (const mode of ["portrait", "landscape"] as const) {
      for (const width of [120, 248, 346, 391, 550, 708, 839, 1366]) {
        const scale = previewResolutionScale(mode, width, 2);
        expect(OUTPUTS[mode].width * scale).toBeGreaterThanOrEqual(Math.min(width * 2, OUTPUTS[mode].width));
        expect(OUTPUTS[mode].width * scale % 2).toBe(0);
        expect(OUTPUTS[mode].height * scale % 2).toBe(0);
      }
    }
  });

  it("matches preview pixels and leaves export at full size", () => {
    expect(outputSize("portrait")).toEqual({ width: 1080, height: 1920 });
    expect(outputSize("landscape")).toEqual({ width: 1920, height: 1080 });
    const portrait = scaleCanvasSize(
      OUTPUTS.portrait.width,
      OUTPUTS.portrait.height,
      previewResolutionScale("portrait"),
    );
    const landscape = scaleCanvasSize(
      OUTPUTS.landscape.width,
      OUTPUTS.landscape.height,
      previewResolutionScale("landscape"),
    );
    expect(portrait).toEqual({ width: 360, height: 640 });
    expect(landscape).toEqual({ width: 640, height: 360 });
    expect(portrait.width * portrait.height).toBe(landscape.width * landscape.height);
    expect(scaleCanvasSize(1920, 1080, 1)).toEqual({ width: 1920, height: 1080 });
    expect(scaleCanvasSize(1080, 1920, 1)).toEqual({ width: 1080, height: 1920 });
  });

  it("rejects a non-positive scale so a caller cannot shrink export to zero", () => {
    expect(scaleCanvasSize(1920, 1080, 0)).toEqual({ width: 1920, height: 1080 });
    expect(scaleCanvasSize(1920, 1080, Number.NaN)).toEqual({ width: 1920, height: 1080 });
  });
});
