import { boxBlurRgba } from "./blur.ts";
import { ensureCanvasSize } from "./canvas-size.ts";
import { plateDest, portraitCutY, type AspectMode, type Rect, type SwapFx, type SwapStyle } from "./layout.ts";

const LONG = 192, SHORT = 108;
const unit = (x: number) => Math.max(0, Math.min(1, x));
type Pose = { mask: CanvasRenderingContext2D; rect: Rect };
type PhotoLight = ReturnType<typeof findLight>;

/**
 * 最も明るい一点ではなく、面として光る場所を選ぶ。空のような広い明部は
 * その中央寄りに。窓が二つでも、窓の間の暗い壁を光源にしない。
 */
function findLight({ data, width: w, height: h }: ImageData) {
  const level = (i: number) => .213 * data[i]! + .715 * data[i + 1]! + .072 * data[i + 2]!;
  let peak = 0, sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const y = level(i);
    peak = Math.max(peak, y);
    sum += y;
  }
  const contrast = peak - sum / (w * h);
  const band = Math.max(6, contrast * .14);
  let cx = 0, cy = 0, mass = 0;
  for (let p = 0; p < w * h; p++) {
    const weight = Math.max(0, level(4 * p) - peak + band) ** 2;
    cx += (p % w) * weight;
    cy += Math.floor(p / w) * weight;
    mass += weight;
  }
  cx /= mass;
  cy /= mass;
  let best = -Infinity, at = 0;
  for (let p = 0; p < w * h; p++) {
    const d2 = (p % w - cx) ** 2 + (Math.floor(p / w) - cy) ** 2;
    const score = level(4 * p) - band * d2 / (w * w + h * h);
    if (score > best) { best = score; at = p; }
  }
  const x = (at % w + .5) / w, y = (Math.floor(at / w) + .5) / h;
  const dx = (x - .5) * w, dy = (y - .5) * h;
  const distance = Math.max(h * .08, Math.hypot(dx, dy));
  const intensity = unit((peak - 65) / 150) * unit(contrast / 42);
  const nx = dx / distance, ny = dy / distance;
  // 拡散光だけの写真では勾配を弱める。黒い紙の縁だけでなく紙面も同じ側を照らす。
  const shade = { x: -1.65 * nx * intensity, y: -1.5 * ny * intensity };
  const r = data[at * 4]!, g = data[at * 4 + 1]!, b = data[at * 4 + 2]!;
  const top = Math.max(1, r, g, b);
  return {
    x, y, nx, ny, intensity, shade,
    red: .2 + .8 * r / top, green: .2 + .8 * g / top, blue: .2 + .8 * b / top,
  };
}

/** 一度の小面読み戻しで、背景の光とキャラの輪郭の向きを別々に求める。 */
export function createLightPass() {
  const glow = document.createElement("canvas");
  const buffer = glow.getContext("2d", { willReadFrequently: true });
  if (!buffer) throw new Error("Canvas2D が使えません");
  const ctx = buffer;
  const length = LONG * SHORT * 4;
  const buffers = { tmp: new Float32Array(length), work: new Float32Array(length) };
  const rim = new Uint8ClampedArray(length);
  const sources = new WeakMap<ImageBitmap, Map<string, PhotoLight>>();

  // 静止時の表示範囲から切替前に決める。紙の白、フラッシュ、ブラー、
  // 再生解像度に左右されず、同じ写真をシークしても同じ光になる。
  function sourceFor(photo: ImageBitmap, mode: AspectMode, style: SwapStyle): PhotoLight {
    const cache = sources.get(photo) ?? new Map<string, PhotoLight>();
    const key = `${mode}:${style}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const [w, h] = mode === "landscape" ? [LONG, SHORT] : [SHORT, LONG];
    ensureCanvasSize(glow, w, h);
    const dest = plateDest(photo.width, photo.height, w, h, { scale: 1, dy: 0 }, style);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#0a0806";
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(photo, dest.x, dest.y, dest.w, dest.h);
    const photoSample = ctx.getImageData(0, 0, w, h);
    boxBlurRgba(photoSample.data, w, h, 1.5, 2, buffers);
    const result = findLight(photoSample);
    cache.set(key, result);
    sources.set(photo, cache);
    return result;
  }

  // 小さい画像上で、背景へ返す光（image）と線画の内側へ返す光（rim）を分ける。
  function buildMaps(image: ImageData, light: PhotoLight, fx: SwapFx, cut?: number) {
    const { data, width: sw, height: sh } = image;
    // RGB は周囲の明部、A は背景の見える割合。紙自体の白は発光させない。
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      const k = Math.max(0, (Math.max(r, g, b) - 105) / 150) * data[i + 3]! / 255;
      data[i] = r * k;
      data[i + 1] = g * k;
      data[i + 2] = b * k;
    }
    boxBlurRgba(data, sw, sh, 1.65, 2, buffers);
    // 発光位置は写真とともに動かす。光の向きはカット中変えない。
    const sx = (.5 + (light.x - .5) * fx.scale) * sw;
    const sy = (.5 + (light.y - .5) * fx.scale + fx.dy) * sh;
    const stride = sw * 4;
    rim.fill(0);
    for (let y = 0; y < sh; y++) {
      const wrap = cut === undefined ? 0 : unit((cut - y - 2) / 6);
      for (let x = 0; x < sw; x++) {
        const i = y * stride + x * 4, j = i + 3;
        const a = data[j]! / 255;
        // 写真自体にも、光源の近くにだけ同じ色の拡散光を加える。
        const d2 = ((x + .5 - sx) ** 2 + (y + .5 - sy) ** 2) / (SHORT * SHORT);
        const bloom = 62 * light.intensity * a / (1 + d2 / .0324) ** 2;
        const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
        data[i] = .28 * r + bloom * light.red;
        data[i + 1] = .28 * g + bloom * light.green;
        data[i + 2] = .28 * b + bloom * light.blue;
        if (!wrap || a <= 0 || a >= 1) continue;
        // 背景が増える方向が外向き法線。影側には弱い反射光だけを残す。
        const gx = data[x < sw - 1 ? j + 4 : j]! - data[x ? j - 4 : j]!;
        const gy = data[y < sh - 1 ? j + stride : j]! - data[y ? j - stride : j]!;
        const facing = unit((gx * light.nx + gy * light.ny) / Math.sqrt(gx * gx + gy * gy + 225));
        const falloff = 1 / (1 + d2);
        // 同じ向きでも、空と重なる髪には強く、暗い地面と重なる線には弱く。
        // RGB は背景の被覆率 a を含むため、面積で割って局所光の強さを得る。
        const nearby = unit((r + 2 * g + b) / (4 * 210 * a));
        const incident = light.intensity * facing * (82 + 88 * falloff) * (.84 + .58 * nearby);
        // 光源側だけ最大 25% 強める。空に重なる明るい縁では増分を絞り、線と色を残す。
        const direct = incident * (1 + .25 * unit((200 - incident) / 80));
        const coverage = unit(a * 2.7);
        const edge = coverage * (.45 + .55 * coverage) * wrap;
        rim[i] = edge * (21 + light.red * direct + .24 * r);
        rim[i + 1] = edge * (18 + light.green * direct + .24 * g);
        rim[i + 2] = edge * (20 + light.blue * direct + .24 * b);
        rim[j] = 255;
      }
    }
    for (let j = 3; j < data.length; j += 4) data[j] = 255;
  }

  function draw(target: CanvasRenderingContext2D, light: PhotoLight, fx: SwapFx, pose?: Pose) {
    const { width: w, height: h } = target.canvas;
    const [sw, sh] = w > h ? [LONG, SHORT] : [SHORT, LONG];
    ensureCanvasSize(glow, sw, sh);
    ctx.imageSmoothingQuality = "medium";
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(target.canvas, 0, 0, sw, sh);
    if (pose) {
      const { x, y, w: pw, h: ph } = pose.rect;
      ctx.globalCompositeOperation = "destination-out";
      ctx.drawImage(pose.mask.canvas, x * sw / w, y * sh / h, pw * sw / w, ph * sh / h);
    }
    const image = ctx.getImageData(0, 0, sw, sh);
    const cut = pose && h > w ? portraitCutY(pose.rect) * sh / h : Infinity;
    buildMaps(image, light, fx, pose ? cut : undefined);
    ctx.putImageData(image, 0, 0);
    target.save();
    target.globalCompositeOperation = "screen";
    target.globalAlpha = 1;
    target.drawImage(glow, 0, 0, w, h);
    if (pose) {
      // 拡大した光を原寸のアルファで切り抜く。細い髪の隙間や背景に白縁を出さない。
      const { mask, rect } = pose;
      const rx = mask.canvas.width / rect.w, ry = mask.canvas.height / rect.h;
      ctx.putImageData(new ImageData(rim, sw, sh), 0, 0);
      mask.globalCompositeOperation = "source-in";
      mask.drawImage(glow, -rect.x * rx, -rect.y * ry, w * rx, h * ry);
      mask.globalCompositeOperation = "source-over";
      target.drawImage(mask.canvas, rect.x, rect.y, rect.w, rect.h);
    }
    target.globalCompositeOperation = "source-over";
    target.scale(w, h);
    const shade = target.createRadialGradient(.5, .44, .15, .5, .44, .73);
    shade.addColorStop(0, "rgba(9, 7, 28, 0)");
    shade.addColorStop(.48, "rgba(9, 7, 28, .025)");
    shade.addColorStop(.74, "rgba(9, 7, 28, .065)");
    shade.addColorStop(1, "rgba(9, 7, 28, .19)");
    target.fillStyle = shade;
    target.fillRect(0, 0, 1, 1);
    target.restore();
  }

  return { sourceFor, draw, destroy() { glow.width = glow.height = 0; } };
}
