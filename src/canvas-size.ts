import { OUTPUTS, type AspectMode } from "./layout.ts";

/** サイズ不明の初回と小さい表示での下限。 */
export const PREVIEW_RESOLUTION_SCALE = 1 / 3;
export const PORTRAIT_PREVIEW_RESOLUTION_SCALE = PREVIEW_RESOLUTION_SCALE;

/**
 * ステージの表示画素を満たす最小の段階。シートのドラッグ中に毎フレーム
 * 再確保しない。書き出しは画面の解像度にかかわらず常に等倍。
 */
export function previewResolutionScale(mode: AspectMode, width = 0, density = 1): number {
  if (!Number.isFinite(width) || width <= 0) return PREVIEW_RESOLUTION_SCALE;
  const ratio = width * (Number.isFinite(density) && density > 0 ? density : 1) / OUTPUTS[mode].width;
  if (ratio <= PREVIEW_RESOLUTION_SCALE) return PREVIEW_RESOLUTION_SCALE;
  if (ratio <= 1 / 2) return 1 / 2;
  if (ratio <= 2 / 3) return 2 / 3;
  return 1;
}

/** Assigning `canvas.width` even to the same value resets the bitmap. */
export function ensureCanvasSize(
  canvas: { width: number; height: number },
  width: number,
  height: number,
): boolean {
  if (canvas.width === width && canvas.height === height) {
    return false;
  }
  canvas.width = width;
  canvas.height = height;
  return true;
}

/** 出力サイズに倍率を掛ける。保存は 1。 */
export function scaleCanvasSize(
  width: number,
  height: number,
  scale: number,
): { width: number; height: number } {
  const safe = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return {
    width: Math.max(1, Math.round(width * safe)),
    height: Math.max(1, Math.round(height * safe)),
  };
}
