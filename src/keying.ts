/** Adaptive near-solid background key + mild green chroma assist. */

export const KEY_PARAMS = {
  /** RGB distance (0–255) treated as background. */
  tolerance: 38,
  /** Soft edge width in RGB distance. */
  softness: 22,
  /** Keep pixels darker than this fully opaque (line art). */
  darkProtect: 48,
  /** Extra transparency when G exceeds max(R,B) by this much. */
  greenBoost: 18,
  greenSoft: 40,
} as const;

/** Shared with the WebGL keyer so CPU / GPU stay on the same look. */
export const KEY_GREEN_KILL = 0.85;
export const KEY_DESPILL_INNER = 0.4;
export const KEY_DESPILL_STRENGTH = 0.7;
export const KEY_SAMPLE_COUNT = 7;

// 元プレート中央の濃い線は RGB 約(41,41,43)、紙は約180。
// 黒を切り捨てず、無彩色の線だけを深い藍墨に近づける。
export const INK_DENSITY = { black: 42, paper: 182, red: 31, green: 28, blue: 22 } as const;

// テンプレの中心から影側へ向かう勾配。写真のない場合だけ既定の向きを使う。
export type PaperShade = { x: number; y: number };
export const PAPER_LIGHT = { x: 1.025, y: 1.136, highlight: .03, shadow: .22, reflection: 16 } as const;
// 中央の紙はわずかに赤紫、黄の差し色は橙寄り。緑を抜いた後の値で判定する。
export const PAPER_TONE = { fill: 7, rose: 9, gold: [17, -10, -20] } as const;

export function colorDistance(
  r: number,
  g: number,
  b: number,
  kr: number,
  kg: number,
  kb: number,
): number {
  const dr = r - kr;
  const dg = g - kg;
  const db = b - kb;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export function luma(r: number, g: number, b: number): number {
  return r * 0.299 + g * 0.587 + b * 0.114;
}

/** 0 = fully keyed (transparent), 1 = keep foreground. */
export function keyAlpha(
  r: number,
  g: number,
  b: number,
  kr: number,
  kg: number,
  kb: number,
  params = KEY_PARAMS,
): number {
  const dist = colorDistance(r, g, b, kr, kg, kb);
  let alpha = clamp01((dist - params.tolerance) / params.softness);
  const greenScreen = Math.max(0, g - Math.max(r, b));
  const greenKill = clamp01((greenScreen - params.greenBoost) / params.greenSoft) * KEY_GREEN_KILL;
  alpha = Math.min(alpha, 1 - greenKill);
  if (luma(r, g, b) < params.darkProtect) {
    alpha = 1;
  }
  return alpha;
}

export function despill(
  r: number,
  g: number,
  b: number,
  kr: number,
  kg: number,
  kb: number,
  params = KEY_PARAMS,
): [number, number, number] {
  const dist = colorDistance(r, g, b, kr, kg, kb);
  const spill = 1 - clamp01((dist - params.tolerance * KEY_DESPILL_INNER) / (params.tolerance + params.softness));
  const y = luma(r, g, b);
  const t = spill * KEY_DESPILL_STRENGTH;
  // 4:2:0 の色滲みは暗いインクまで届く。アルファ保護とは別に、緑の
  // スクリーンを検出した時だけ余分なGを抑え、黄や赤の差し色は残す。
  const red = r + (y - r) * t;
  const green = g + (y - g) * t;
  const blue = b + (y - b) * t;
  const keyedGreen = kg - Math.max(kr, kb) > params.greenBoost;
  return [red, keyedGreen ? Math.min(green, Math.max(red, blue) + 2) : green, blue];
}

/** Corner / top-edge pixels used to estimate the plate color each frame. */
export function keySamplePixels(width: number, height: number): ReadonlyArray<readonly [number, number]> {
  return [
    [2, 2],
    [width - 3, 2],
    [Math.floor(width / 2), 3],
    [Math.floor(width * 0.15), Math.floor(height * 0.04)],
    [Math.floor(width * 0.85), Math.floor(height * 0.04)],
    [2, height - 3],
    [width - 3, height - 3],
  ];
}

/**
 * Sample UVs in WebGL space (origin bottom-left) after the video band is mapped
 * through `rectToUvBottomLeft`. Pixel centers match `keySamplePixels`.
 */
export function keySampleUvBottomLeft(
  width: number,
  height: number,
  bandUv: readonly [number, number, number, number] = [0, 0, 1, 1],
): Float32Array {
  const points = keySamplePixels(width, height);
  const uv = new Float32Array(KEY_SAMPLE_COUNT * 2);
  const [bx, by, bw, bh] = bandUv;
  for (let i = 0; i < KEY_SAMPLE_COUNT; i += 1) {
    const [px, py] = points[i]!;
    const glX = (px + 0.5) / width;
    const glY = 1 - (py + 0.5) / height;
    uv[i * 2] = bx + glX * bw;
    uv[i * 2 + 1] = by + glY * bh;
  }
  return uv;
}

export function sampleKeyColor(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): [number, number, number] {
  const points = keySamplePixels(width, height);
  let r = 0;
  let g = 0;
  let b = 0;
  for (const [x, y] of points) {
    const i = (y * width + x) * 4;
    r += data[i]!;
    g += data[i + 1]!;
    b += data[i + 2]!;
  }
  const n = points.length;
  return [r / n, g / n, b / n];
}

/** In-place RGBA key. Returns the sampled key color. */
export function keyImageData(image: ImageData, params = KEY_PARAMS, lighting?: PaperShade): [number, number, number] {
  const { data, width, height } = image;
  const key = sampleKeyColor(data, width, height);
  const [kr, kg, kb] = key;
  const greenPlate = kg - Math.max(kr, kb) > params.greenBoost;
  const { black, paper, red, green, blue } = INK_DENSITY;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const a = keyAlpha(r, g, b, kr, kg, kb, params);
    if (a === 0) {
      data[i + 3] = 0;
      continue;
    }
    const [nr, ng, nb] = despill(r, g, b, kr, kg, kb, params);
    const y = luma(nr, ng, nb);
    const chroma = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
    const amount = greenPlate && y < paper
      ? Math.min(y / black, (paper - y) / (paper - black)) * clamp01((32 - chroma) / 20)
      : 0;
    let rr = nr - red * amount;
    let gg = ng - green * amount;
    let bb = nb - blue * amount;
    if (lighting && greenPlate) {
      const page = clamp01((y - black) / (paper - black));
      const fill = PAPER_TONE.fill * clamp01(y / black) + 2 * page;
      const gold = clamp01((Math.min(nr, ng) - nb - 16) / 48);
      rr += fill + PAPER_TONE.rose * page + PAPER_TONE.gold[0] * gold;
      gg += fill + PAPER_TONE.gold[1] * gold;
      bb += fill + PAPER_TONE.gold[2] * gold;
    }
    if (lighting) {
      const pixel = i / 4;
      const x = (pixel % width + .5) / width;
      const y = (Math.floor(pixel / width) + .5) / height;
      const d = (x - .5) * lighting.x + (y - .5) * lighting.y;
      const lit = clamp01(-d / .38);
      const t = d > 0 ? PAPER_LIGHT.shadow * clamp01(d / .62) : PAPER_LIGHT.highlight * lit;
      // 光源側の紙だけを持ち上げる。インクは輪郭に入る光以外では白くしない。
      const bounce = PAPER_LIGHT.reflection * lit * clamp01((gg - 96) / 96);
      rr += ((d > 0 ? 25 : 255) - rr) * t + bounce;
      gg += ((d > 0 ? 12 : 221) - gg) * t + bounce;
      bb += ((d > 0 ? 40 : 236) - bb) * t + bounce;
    }
    data[i] = rr;
    data[i + 1] = gg;
    data[i + 2] = bb;
    data[i + 3] = Math.round(a * 255);
  }
  return key;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
