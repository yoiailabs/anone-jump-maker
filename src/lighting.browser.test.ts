import { expect, it } from "vitest";
import { createCompositor } from "./compositor.ts";
import type { LoadedPhoto } from "./photos.ts";

it("wraps highlights onto the keyed edge without washing out ink, and can remove light without moving the photo", async () => {
  const source = document.createElement("canvas");
  source.width = 640;
  source.height = 360;
  const ctx = source.getContext("2d")!;
  ctx.fillStyle = "#fff1db";
  ctx.fillRect(0, 0, 320, 360);
  ctx.fillStyle = "#100d18";
  ctx.fillRect(320, 0, 320, 360);
  const photo: LoadedPhoto = { id: "light", name: "test", bitmap: await createImageBitmap(source), thumbUrl: "" };
  ctx.fillStyle = "#21c835";
  ctx.fillRect(0, 0, 640, 360);
  ctx.fillStyle = "#222222";
  ctx.fillRect(200, 100, 240, 160);
  const comp = createCompositor({ resolutionScale: 1 / 3, createKeyer: () => null });
  comp.setAspect("landscape");
  const out = comp.canvas.getContext("2d")!;
  const pixel = (x: number, y = 180) => out.getImageData(x, y, 1, 1).data[0]!;
  const video = document.createElement("video");
  const render = (frame: number, light: boolean) => {
    comp.draw(video, [photo], { slots: [0] }, frame / 30, "jump", "none",
      { source, width: 640, height: 360 }, "standard", "none", light);
    return [pixel(202), pixel(320), pixel(437), pixel(554), pixel(120)];
  };
  try {
    const plain = render(7, false);
    expect(plain[0]).toBe(plain[2]);
    const lit = render(7, true);
    // 明るい側では外縁に沿って光が回り、線の中心や反対側を同じだけ持ち上げない。
    expect(lit[0]! - plain[0]!).toBeGreaterThan(48);
    expect(lit[0]! - lit[2]!).toBeGreaterThan(4);
    // Dark-side reflected light softens just the outer stroke, not the whole silhouette.
    expect(lit[2]! - lit[1]!).toBeGreaterThan(9);
    expect(lit[2]!).toBeLessThan(55);
    expect(lit[1]).toBeLessThan(38);
    expect(lit[4]).toBeGreaterThan(205);
    const cut = render(0, true);
    expect(cut[3]! - lit[3]!).toBeGreaterThan(55);
    expect(cut[1]! - lit[1]!).toBeGreaterThan(4);
    expect(cut[1]).toBeLessThan(55);
    expect(render(0, false)).toEqual(plain);
    expect(render(7, true)).toEqual(lit);
  } finally {
    comp.destroy();
    photo.bitmap.close();
  }
});

it("matches the measured pulse on a mid-dark plate after compositing and releases before the next pose", async () => {
  const source = document.createElement("canvas");
  source.width = 320;
  source.height = 180;
  const ctx = source.getContext("2d")!;
  ctx.fillStyle = "rgb(80 80 80)";
  ctx.fillRect(0, 0, 320, 180);
  const photo: LoadedPhoto = { id: "test", name: "mid", bitmap: await createImageBitmap(source), thumbUrl: "" };
  const comp = createCompositor({ resolutionScale: 1 / 3, createKeyer: () => null });
  const video = document.createElement("video");
  try {
    for (const mode of ["landscape", "portrait"] as const) {
      comp.setAspect(mode);
      for (const [k, target] of [[-1, 3], [0, 99], [1, 47], [2, 16], [3, 2], [4, 0]] as const) {
        comp.draw(video, [photo], { slots: [0, .5] }, (15 + k) / 30, "jump", "blur-strong", undefined, "standard", "none", true);
        const { width, height } = comp.canvas;
        const [r, g, b] = comp.canvas.getContext("2d")!.getImageData(width / 2, height / 2, 1, 1).data;
        const increase = .213 * r! + .715 * g! + .072 * b! - 80;
        expect(Math.abs(increase - target), `${mode} k=${k}: ${increase}`).toBeLessThanOrEqual(k === 0 ? 5 : 3);
      }
    }
  } finally {
    comp.destroy();
    photo.bitmap.close();
  }
});
