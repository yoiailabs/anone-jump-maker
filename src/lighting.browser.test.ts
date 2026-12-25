import { expect, it } from "vitest";
import { createCompositor } from "./compositor.ts";
import { swapFx } from "./layout.ts";
import { createLightPass } from "./lighting.ts";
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

it("lights the inside edge facing a distant warm patch, not a white outline all around", async () => {
  const source = document.createElement("canvas");
  source.width = 640;
  source.height = 360;
  const ctx = source.getContext("2d")!;
  const photos: LoadedPhoto[] = [];
  for (const x of [76, 504]) {
    ctx.fillStyle = "#646464";
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = "#ffca73";
    ctx.fillRect(x, 136, 60, 64);
    // A brighter single pixel on the other side must not win over the window.
    ctx.fillStyle = "white";
    ctx.fillRect(640 - x, 156, 1, 1);
    photos.push({ id: String(x), name: "window", bitmap: await createImageBitmap(source), thumbUrl: "" });
  }
  ctx.fillStyle = "#21c835";
  ctx.fillRect(0, 0, 640, 360);
  ctx.fillStyle = "#222222";
  ctx.fillRect(200, 100, 240, 160);
  const comp = createCompositor({ resolutionScale: 1 / 3, createKeyer: () => null });
  comp.setAspect("landscape");
  const out = comp.canvas.getContext("2d")!;
  const video = document.createElement("video");
  const draw = (frame: number) => {
    comp.draw(video, photos, { slots: [0, .5] }, frame / 30, "jump", "none",
      { source, width: 640, height: 360 }, "standard", "none", true);
    const rgb = (x: number) => Array.from(out.getImageData(x, 180, 1, 1).data);
    return { left: rgb(202), right: rgb(437), outside: [rgb(198)[0]!, rgb(441)[0]!], center: rgb(320)[0]! };
  };
  try {
    const a = draw(7), b = draw(22);
    for (const [lit, shadow] of [[a.left, a.right], [b.right, b.left]] as const) {
      // Keep the sunward stroke legible even at small preview sizes.
      expect(lit[0]! - shadow[0]!).toBeGreaterThan(110);
      expect(lit[0]! - lit[2]!).toBeGreaterThan(18);
      expect(shadow[0]!).toBeLessThan(60);
    }
    for (const row of [a, b]) {
      expect(Math.max(...row.outside)).toBeLessThan(111);
      expect(row.center).toBeLessThan(38);
    }
    expect(draw(7)).toEqual(a);

    // Surface shading must reverse as well, including away from the rim.
    ctx.fillStyle = "#b4b4b4";
    ctx.fillRect(200, 100, 240, 160);
    const paper = (x: number) => out.getImageData(x, 180, 1, 1).data[0]!;
    draw(7);
    expect(paper(235) - paper(404)).toBeGreaterThan(12);
    draw(22);
    expect(paper(404) - paper(235)).toBeGreaterThan(12);
  } finally {
    comp.destroy();
    for (const photo of photos) photo.bitmap.close();
  }
});

it("lets the brightest window cast a local glow without whitening the entire photo", async () => {
  const plate = document.createElement("canvas");
  plate.width = 640;
  plate.height = 360;
  const ctx = plate.getContext("2d")!;
  ctx.fillStyle = "#505050";
  ctx.fillRect(0, 0, 640, 360);
  ctx.fillStyle = "#ffc878";
  ctx.fillRect(136, 160, 40, 40);
  const photo: LoadedPhoto = { id: "sun", name: "window", bitmap: await createImageBitmap(plate), thumbUrl: "" };
  const comp = createCompositor({ resolutionScale: 1 / 3 });
  comp.setAspect("landscape");
  const out = comp.canvas.getContext("2d")!;
  const video = document.createElement("video");
  const at = (x: number) => out.getImageData(x, 155, 1, 1).data;
  try {
    comp.draw(video, [photo], { slots: [0] }, 7 / 30, "jump", "none", undefined, "standard", "none", true);
    // Identical grey on both sides, well beyond the local blur kernel.
    // The warm light should also read on the midtones next to the window.
    const lift = at(158)[0]! - at(481)[0]!;
    expect(lift).toBeGreaterThan(12);
    expect(lift).toBeLessThan(20);
    expect(at(158)[0]! - at(158)[2]!).toBeGreaterThan(3);
    expect(Math.abs(at(320)[0]! - 80)).toBeLessThan(3);
    expect(at(12)[0]!).toBeGreaterThan(72);
  } finally {
    comp.destroy();
    photo.bitmap.close();
  }
});

it("lets a bright sky wrap further into the lit stroke than a dark slope below it", async () => {
  const source = document.createElement("canvas");
  source.width = 640;
  source.height = 360;
  const ctx = source.getContext("2d")!;
  ctx.fillStyle = "#333";
  ctx.fillRect(0, 0, 640, 360);
  ctx.fillStyle = "#d3e0ef";
  ctx.fillRect(165, 123, 120, 56);
  ctx.fillStyle = "#fff";
  ctx.fillRect(104, 179, 45, 44);
  const photo: LoadedPhoto = { id: "sky", name: "sky", bitmap: await createImageBitmap(source), thumbUrl: "" };
  ctx.fillStyle = "#21c835";
  ctx.fillRect(0, 0, 640, 360);
  ctx.fillStyle = "#222";
  ctx.fillRect(200, 80, 240, 200);
  const comp = createCompositor({ resolutionScale: 1 / 3, createKeyer: () => null });
  comp.setAspect("landscape");
  const out = comp.canvas.getContext("2d")!;
  const ink = (x: number, y: number) => out.getImageData(x, y, 1, 1).data[1]!;
  try {
    comp.draw(document.createElement("video"), [photo], { slots: [0] }, 7 / 30, "jump", "none",
      { source, width: 640, height: 360 }, "standard", "none", true);
    // Same distance to the window, same normal. Only the background next to the edge differs.
    expect(ink(202, 120) - ink(202, 240)).toBeGreaterThan(38);
    expect(ink(202, 120)).toBeLessThan(242); // Retain the line against bright sky.
    expect(ink(202, 240)).toBeGreaterThan(ink(437, 240) + 40);
    expect(ink(215, 120)).toBeLessThan(48);
    expect(ink(198, 240)).toBeLessThan(60);
  } finally {
    comp.destroy();
    photo.bitmap.close();
  }
});

it("lights the real lower edge without tracing the horizontal cut of the portrait plate", async () => {
  const plate = document.createElement("canvas");
  plate.width = 360;
  plate.height = 640;
  const ctx = plate.getContext("2d")!;
  ctx.fillStyle = "#505050";
  ctx.fillRect(0, 0, 360, 640);
  ctx.fillStyle = "#fff0d5";
  ctx.fillRect(150, 558, 60, 64);
  const photo = await createImageBitmap(plate);
  const mask = document.createElement("canvas").getContext("2d")!;
  mask.canvas.width = mask.canvas.height = 160;
  const rect = { x: 100, y: 325, w: 160, h: 160 };
  // The left half ends at the cut. The right half has a real edge 50px above it.
  mask.fillStyle = "#222";
  mask.fillRect(0, 0, 80, 160);
  mask.fillRect(80, 0, 80, 110);
  ctx.drawImage(mask.canvas, rect.x, rect.y);
  const pass = createLightPass();
  try {
    const light = pass.sourceFor(photo, "portrait", "jump");
    pass.draw(ctx, light, swapFx(7 / 30, [0], "jump", "portrait"), { mask, rect });
    const red = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data[0]!;
    expect(red(140, 482)).toBeLessThan(50);
    expect(red(220, 432)).toBeGreaterThan(145);
  } finally {
    pass.destroy();
    photo.close();
  }
});

it("chooses a real bright area inside each crop, not a clipped lamp or the gap between two windows", async () => {
  const src = document.createElement("canvas");
  src.width = 640;
  src.height = 360;
  const c = src.getContext("2d")!;
  c.fillStyle = "#303030";
  c.fillRect(0, 0, 640, 360);
  c.fillStyle = "white";
  c.fillRect(94, 60, 64, 56);
  c.fillStyle = "#f3c080";
  c.fillRect(258, 164, 30, 64);
  c.fillRect(352, 164, 30, 64);
  const photo = await createImageBitmap(src);
  const pass = createLightPass();
  try {
    const wide = pass.sourceFor(photo, "landscape", "jump");
    expect(wide.x).toBeLessThan(.2);
    expect(wide.y).toBeLessThan(.25);
    const tall = pass.sourceFor(photo, "portrait", "jump");
    expect(Math.abs(tall.x - .5)).toBeGreaterThan(.16);
    expect(tall.red).toBeGreaterThan(tall.blue + .2);
    expect(pass.sourceFor(photo, "landscape", "jump")).toBe(wide);
    expect(pass.sourceFor(photo, "landscape", "zoom").x).toBeGreaterThan(wide.x);
  } finally {
    pass.destroy();
    photo.close();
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
