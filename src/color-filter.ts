import { blurImage, releaseSoftwareBlurBuffers, softwareBlurDownscale, softwareBlurPasses, softwareBlurRadius } from "./blur.ts";
import { coverDest, filterBlurPx, JUMP_COVER_SCALE, OUTPUTS, type AspectMode, type ImageFilter } from "./layout.ts";
import { t, type Locale, type MessageKey } from "./i18n.ts";

export const COLOR_FILTERS = ["auto", "none"] as const;
export const DEFAULT_COLOR_FILTER = COLOR_FILTERS[0];
export type ColorFilter = (typeof COLOR_FILTERS)[number];

export function isColorFilter(value: unknown): value is ColorFilter {
  return typeof value === "string" && (COLOR_FILTERS as readonly string[]).includes(value);
}

export function normalizeColorFilter(value: unknown): ColorFilter {
  return isColorFilter(value) ? value : "none";
}

const LABEL_KEYS: Record<ColorFilter, MessageKey> = {
  none: "makerColorOff",
  auto: "makerFilterAuto",
};

export function colorFilterLabel(filter: ColorFilter, locale: Locale): string {
  return t(locale, LABEL_KEYS[filter]);
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const luma = (r: number, g: number, b: number) => (54 * r + 183 * g + 19 * b + 128) >> 8;

function percentile(histogram: Uint32Array, count: number, q: number): number {
  let left = Math.ceil(count * q);
  for (let i = 0; i < histogram.length; i++) {
    left -= histogram[i]!;
    if (left <= 0) return i;
  }
  return 255;
}

/**
 * カットやフラッシュに引っ張られないよう、動かす前の写真で一度だけ決める。
 * MVの静止点は暗部が青く、明部が淡い赤紫。各写真の明暗差は残し、
 * 全カットを同じ露出・彩度に揃えない。プレビューと書き出しで共用する。
 */
function gradeForPhoto(data: Uint8ClampedArray) {
  const levels = new Uint32Array(256);
  const chroma = new Uint32Array(256);
  const pixels = data.length / 4;
  const samples = Math.min(pixels, 16_384);
  let count = 0;
  for (let n = 0; n < samples; n++) {
    // 各区間から一つ。固定間隔だと縞模様や画像の同じ列だけを拾うことがある。
    const phase = ((n * 137) % 251) / 251;
    const i = Math.floor((n + phase) * pixels / samples) * 4;
    const weight = data[i + 3]!;
    if (!weight) continue;
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    levels[luma(r, g, b)]! += weight;
    chroma[Math.max(r, g, b) - Math.min(r, g, b)]! += weight;
    count += weight;
  }
  if (!count) return null;
  const low = percentile(levels, count, .05);
  const mid = percentile(levels, count, .5);
  const high = percentile(levels, count, .95);
  const vivid = percentile(chroma, count, .9);
  const exposure = clamp((98 - mid) * .24, -27, 22);
  const contrast = clamp((148 - (high - low)) / 14, -4, 7);
  const shoulder = clamp((high - 194) / 5, 0, 12);
  const tint = clamp((vivid - 4) / 24, 0, 1);
  const saturation = clamp(.80 - Math.max(0, vivid - 36) * .0023, .52, .80);

  // 単調なトーンカーブ。黒と白の近くで補正を弱め、色転びや白飛びを抑える。
  const knots = [
    [0, 3], [32, 20 + exposure * .18 - contrast * .45], [96, 93 + exposure - contrast * .4],
    [160, 160 + exposure + contrast * .6], [208, 212 + exposure * .5 + contrast - shoulder * .45],
    [255, 245 - shoulder],
  ] as const;
  const red = new Float32Array(256), green = new Float32Array(256), blue = new Float32Array(256);
  for (let k = 1; k < knots.length; k++) {
    const [x0, y0] = knots[k - 1]!, [x1, y1] = knots[k]!;
    for (let y = x0; y <= x1; y++) {
      const t = y / 255;
      const tone = y0 + (y1 - y0) * (y - x0) / (x1 - x0);
      red[y] = tone + tint * (9 * t - 1.5);
      green[y] = tone - tint * 2.6 * t;
      blue[y] = tone + tint * (5 + 9 * t * (1 - t) - 2 * t);
    }
  }
  return { red, green, blue, saturation };
}

/** 画素ループでは輝度の参照表と色差だけを使う。アルファは保持する。 */
export function applyColorFilter(
  data: Uint8ClampedArray,
  filter: ColorFilter,
  photoGrade?: ReturnType<typeof gradeForPhoto>,
): void {
  if (filter === "none") return;
  const grade = photoGrade === undefined ? gradeForPhoto(data) : photoGrade;
  if (!grade) return;
  const { red, green, blue, saturation } = grade;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const y = luma(r, g, b);
    // 広い青空や草の色を落としつつ、夕日や灯りの暖色は濁らせない。
    const sat = saturation + clamp((r - b - 64) / 800, 0, .14);
    data[i] = red[y]! + (r - y) * sat;
    data[i + 1] = green[y]! + (g - y) * sat;
    data[i + 2] = blue[y]! + (b - y) * sat;
  }
}

type SoftPlate = { mode: AspectMode; blur: Exclude<ImageFilter, "none">; compact: boolean };

/**
 * ジャンプの写真は常に画面より大きい。見える範囲をカバーする中央の矩形を
 * 一度だけぼかしてから動かす。保存時は強が1/4、弱が1/2。小さいプレビューでは
 * 弱の作業面も1/4へ落とし、縮小分を差し引いた半径で見た目の幅を揃える。
 */
function plateSize({ mode, blur, compact }: SoftPlate) {
  const { width, height } = OUTPUTS[mode];
  const px = filterBlurPx(blur, Math.max(width, height));
  const down = compact ? .25 : softwareBlurDownscale(px);
  const scale = Math.ceil(JUMP_COVER_SCALE * down * 3) / 3;
  return { width: width * scale, height: height * scale, px, down };
}

/** 透明写真の境界で色が漏れないよう、ぼかす前に下地と合成する。 */
function flatten(data: Uint8ClampedArray) {
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 255) continue;
    const a = data[i + 3]! / 255;
    data[i] = data[i]! * a + 10 * (1 - a);
    data[i + 1] = data[i + 1]! * a + 8 * (1 - a);
    data[i + 2] = data[i + 2]! * a + 6 * (1 - a);
    data[i + 3] = 255;
  }
}

/** 画素を持つのは現在の写真だけ。各写真の小さな補正表は素材の寿命に追従する。 */
export function createColorPhotoCache() {
  let cachedSource: ImageBitmap | undefined;
  let cachedFilter: ColorFilter = "none";
  let cachedSoft: SoftPlate | undefined;
  let canvas: HTMLCanvasElement | undefined;
  const grades = new WeakMap<ImageBitmap, ReturnType<typeof gradeForPhoto>>();
  const blurOwner = {};
  const invalidate = () => {
    if (canvas) canvas.width = canvas.height = 0;
    canvas = undefined;
    cachedSource = undefined;
    cachedSoft = undefined;
  };
  const clear = () => {
    invalidate();
    releaseSoftwareBlurBuffers(blurOwner);
  };
  return {
    clear,
    get(source: ImageBitmap | undefined, filter: ColorFilter, soft?: SoftPlate): ImageBitmap | HTMLCanvasElement | undefined {
      if (!source || (filter === "none" && !soft)) {
        clear();
        return source;
      }
      if (cachedSource === source && cachedFilter === filter &&
        cachedSoft?.mode === soft?.mode && cachedSoft?.blur === soft?.blur &&
        cachedSoft?.compact === soft?.compact) return canvas!;
      invalidate();
      if (!soft) releaseSoftwareBlurBuffers(blurOwner);
      const next = document.createElement("canvas");
      const ctx = next.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("Canvas2D が使えません");
      if (filter === "auto" && !grades.has(source)) {
        // 画角・ぼかしの変更で色が変わらないよう、トリミング前の全体を分析。
        next.width = next.height = 128;
        ctx.drawImage(source, 0, 0, next.width, next.height);
        grades.set(source, gradeForPhoto(ctx.getImageData(0, 0, next.width, next.height).data));
      }
      const size = soft && plateSize(soft);
      const { width, height } = size ?? source;
      next.width = width;
      next.height = height;
      const dest = coverDest(source.width, source.height, width, height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(source, dest.x, dest.y, dest.w, dest.h);
      const image = ctx.getImageData(0, 0, width, height);
      applyColorFilter(image.data, filter, grades.get(source));
      if (size) {
        flatten(image.data);
        blurImage(image, softwareBlurRadius(size.px, size.down), softwareBlurPasses(size.px), blurOwner);
      }
      ctx.putImageData(image, 0, 0);
      cachedSource = source;
      cachedFilter = filter;
      cachedSoft = soft;
      canvas = next;
      return canvas;
    },
  };
}
