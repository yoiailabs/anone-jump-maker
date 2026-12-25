import { describe, expect, it } from "vitest";
import {
  KEY_DESPILL_INNER,
  KEY_DESPILL_STRENGTH,
  KEY_GREEN_KILL,
  KEY_PARAMS,
  KEY_SAMPLE_COUNT,
  PAPER_LIGHT,
  colorDistance,
  despill,
  keyAlpha,
  keyImageData,
  keySamplePixels,
  keySampleUvBottomLeft,
  luma,
  sampleKeyColor,
} from "./keying.ts";

describe("keyAlpha", () => {
  it("keys a near-solid background", () => {
    const teal = [68, 155, 163] as const;
    expect(keyAlpha(...teal, ...teal)).toBe(0);
    expect(keyAlpha(70, 154, 160, ...teal)).toBeLessThan(0.15);
  });

  it("keeps line-art black opaque even on a close key", () => {
    expect(keyAlpha(8, 8, 8, 68, 155, 163)).toBe(1);
  });

  it("keeps white clothing on a gray plate", () => {
    expect(keyAlpha(244, 244, 244, 123, 123, 123)).toBeGreaterThan(0.9);
  });

  it("assists green chroma", () => {
    const lime = [184, 224, 108] as const;
    expect(keyAlpha(...lime, ...lime)).toBe(0);
    expect(keyAlpha(40, 220, 40, 10, 10, 10)).toBeLessThan(0.3);
    const plate = [20, 182, 54] as const;
    expect(keyAlpha(...plate, ...plate)).toBe(0);
    expect(keyAlpha(24, 176, 58, ...plate)).toBeLessThan(0.2);
    // landscape.mp4 の緑は vertical より明るい。同じ許容で抜ける。
    const landscape = [32, 208, 58] as const;
    expect(keyAlpha(...landscape, ...landscape)).toBe(0);
    expect(keyAlpha(36, 204, 62, ...landscape)).toBeLessThan(0.2);
    expect(keyAlpha(8, 8, 8, ...landscape)).toBe(1);
    expect(keyAlpha(244, 244, 244, ...landscape)).toBeGreaterThan(0.9);
  });

  it("neutralises green spill on dark ink far from the key colour, without greying yellow details", () => {
    const key = [33, 200, 53] as const;
    const [r, g, b] = despill(16, 55, 18, ...key);
    expect(g - Math.max(r, b)).toBeLessThan(3);
    expect(despill(224, 164, 42, ...key)).toEqual([224, 164, 42]);
    expect(despill(18, 56, 22, 200, 32, 50)).toEqual([18, 56, 22]);
    expect(keyAlpha(16, 55, 18, ...key)).toBe(1);
  });

  it("restores neutral ink density without crushing dark detail, tinting the paper or suppressing accents", () => {
    const width = 32, height = 18;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) data.set([33, 200, 53, 255], i);
    const start = (width * 9 + 8) * 4;
    data.set([30, 30, 30, 255, 42, 42, 42, 255, 64, 64, 64, 255, 182, 182, 182, 255, 221, 176, 38, 255], start);
    keyImageData({ data, width, height } as ImageData);
    const [dark, ink, line] = [0, 4, 8].map((i) => data[start + i]!);
    expect(dark!).toBeGreaterThan(0);
    expect(dark!).toBeLessThan(ink!);
    expect(ink!).toBeLessThan(18);
    expect(line!).toBeGreaterThan(ink! + 12);
    expect(data[start + 6]!).toBeGreaterThan(ink! + 4);
    expect([...data.slice(start + 12, start + 20)]).toEqual([182, 182, 182, 255, 221, 176, 38, 255]);
  });

  it("uses the shared thresholds", () => {
    expect(KEY_PARAMS.tolerance).toBeGreaterThan(20);
    expect(KEY_PARAMS.darkProtect).toBeLessThan(80);
    expect(KEY_GREEN_KILL).toBe(0.85);
    expect(KEY_DESPILL_INNER).toBe(0.4);
    expect(KEY_DESPILL_STRENGTH).toBe(0.7);
  });
});

describe("key sample points", () => {
  it("uses seven corner / top-edge pixels", () => {
    const points = keySamplePixels(1280, 720);
    expect(points).toHaveLength(KEY_SAMPLE_COUNT);
    expect(points[0]).toEqual([2, 2]);
    expect(points[1]).toEqual([1277, 2]);
    expect(points[2]).toEqual([640, 3]);
    expect(points[5]).toEqual([2, 717]);
    expect(points[6]).toEqual([1277, 717]);
  });

  it("maps those pixels to WebGL UVs with the band and Y flip", () => {
    const uv = keySampleUvBottomLeft(100, 50, [0.1, 0.2, 0.4, 0.3]);
    expect(uv).toHaveLength(KEY_SAMPLE_COUNT * 2);
    // pixel (2, 2) → GL (2.5/100, 1 - 2.5/50) then into the band
    expect(uv[0]).toBeCloseTo(0.1 + 0.025 * 0.4);
    expect(uv[1]).toBeCloseTo(0.2 + (1 - 0.05) * 0.3);
  });
});

describe("keyImageData", () => {
  it("keeps ink, lit paper and the small gold accent apart on the original plate", () => {
    const width = 64, height = 36;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) data.set([32, 208, 58, 255], i);
    // Typical source samples, below centre where the directional light falls off.
    const start = (width * 25 + 31) * 4;
    data.set([41, 42, 43, 255, 175, 179, 185, 255, 192, 167, 97, 255], start);
    keyImageData({ width, height, data } as ImageData, KEY_PARAMS, PAPER_LIGHT);
    const [ink, , , , r, g, b, , gold, amber, blue] = data.subarray(start);
    expect(ink).toBeGreaterThan(15);
    expect(ink).toBeLessThan(30);
    expect(g!).toBeGreaterThan(165);
    expect(r!).toBeGreaterThan(g! + 2);
    expect(b!).toBeGreaterThan(r!);
    expect(gold!).toBeGreaterThan(196);
    expect(amber!).toBeLessThan(g!);
    expect(blue!).toBeLessThan(85);
  });

  it("brightens the paper facing the light without turning its ink grey", () => {
    const width = 64, height = 36;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) data.set([30, 196, 45, 255], i);
    const left = (width * 18 + 16) * 4;
    const right = (width * 18 + 47) * 4;
    for (const pos of [left, right]) data.set([181, 181, 181, 255, 42, 42, 42, 255], pos);
    keyImageData({ width, height, data } as ImageData, KEY_PARAMS, { x: -1.6, y: 0 });
    expect(data[right + 1]).toBeGreaterThan(201);
    expect(data[left + 1]).toBeLessThan(177);
    expect(data[right + 5]).toBeLessThan(33);
  });

  it("shades the paper from the top left without changing keyed coverage", () => {
    const width = 64, height = 36;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) data.set([30, 196, 45, 255], i);
    const point = (x: number, y: number) => (y * width + x) * 4;
    const top = point(18, 6), lower = point(46, 29);
    for (const i of [top, lower]) data.set([190, 190, 190, 255], i);
    const plain = { width, height, data: data.slice() } as ImageData;
    keyImageData(plain);
    keyImageData({ width, height, data } as ImageData, KEY_PARAMS, PAPER_LIGHT);
    expect(data[top]).toBeGreaterThan(plain.data[top]!);
    expect(data[lower]).toBeLessThan(plain.data[lower]! - 20);
    expect(data[lower + 2]).toBeGreaterThan(data[lower + 1]!);
    expect(data.filter((_, i) => i % 4 === 3)).toEqual(plain.data.filter((_, i) => i % 4 === 3));
  });

  it("keys a solid plate and keeps a dark line opaque", () => {
    expect(colorDistance(0, 0, 0, 0, 0, 0)).toBe(0);
    expect(luma(255, 255, 255)).toBeCloseTo(255, 5);
    const despilled = despill(40, 200, 40, 20, 180, 50);
    expect(despilled[1]).toBeLessThan(200);

    const width = 8;
    const height = 8;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 20;
      data[i + 1] = 182;
      data[i + 2] = 54;
      data[i + 3] = 255;
    }
    const line = ((4 * width + 4) * 4);
    data[line] = 8;
    data[line + 1] = 8;
    data[line + 2] = 8;
    const image = { data, width, height } as ImageData;
    const key = sampleKeyColor(data, width, height);
    expect(key[1]).toBeGreaterThan(key[0]!);
    keyImageData(image);
    expect(data[3]).toBe(0);
    expect(data[line + 3]).toBe(255);
  });

  it("keys the brighter landscape green without punching a dark stroke", () => {
    const width = 32;
    const height = 18;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 32;
      data[i + 1] = 208;
      data[i + 2] = 58;
      data[i + 3] = 255;
    }
    for (let x = 8; x < 24; x += 1) {
      const i = (9 * width + x) * 4;
      data[i] = 12;
      data[i + 1] = 12;
      data[i + 2] = 12;
    }
    const image = { data, width, height } as ImageData;
    const key = keyImageData(image);
    expect(key[0]).toBeCloseTo(32, 0);
    expect(key[1]).toBeGreaterThan(200);
    expect(data[3]).toBe(0);
    const stroke = (9 * width + 12) * 4;
    expect(data[stroke + 3]).toBe(255);
    expect(data[stroke + 1]).toBeLessThan(40);
  });
});
