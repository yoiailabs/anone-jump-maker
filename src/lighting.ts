import { boxBlurRgba } from "./blur.ts";
import { ensureCanvasSize } from "./canvas-size.ts";
import { portraitCutY, type Rect } from "./layout.ts";

/**
 * 線画を含む画面の明部を小さな面で拡散してから重ねる。写真だけのぼかしと
 * 異なり、明るい窓の横では線の上にも窓の色がにじみ、暗い側の線は残る。
 * 全画面の読み戻しや Safari 非対応の ctx.filter は使わない。
 */
export function createLightPass() {
  const glow = document.createElement("canvas");
  const buffer = glow.getContext("2d", { willReadFrequently: true });
  if (!buffer) throw new Error("Canvas2D が使えません");
  const ctx = buffer;
  const long = 192, short = 108;
  const length = long * short * 4;
  const buffers = { tmp: new Float32Array(length), work: new Float32Array(length) };

  function draw(target: CanvasRenderingContext2D, pose?: { mask: HTMLCanvasElement; rect: Rect }) {
    const { width: w, height: h } = target.canvas;
    const [sw, sh] = w > h ? [long, short] : [short, long];
    ensureCanvasSize(glow, sw, sh);
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(target.canvas, 0, 0, sw, sh);
    // 小さい面の RGB に背景、A に背景の見えている割合を入れ、1 回の読み戻しで扱う。
    // 紙の白で照り返しを作らず、周りの窓や空が明るい場所だけを光らせる。
    if (pose) {
      const { x, y, w: pw, h: ph } = pose.rect;
      ctx.globalCompositeOperation = "destination-out";
      ctx.drawImage(pose.mask, x * sw / w, y * sh / h, pw * sw / w, ph * sh / h);
    }
    const image = ctx.getImageData(0, 0, sw, sh);
    const { data } = image;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      // 緩やかな閾値で色のある光源も拾い、暗いインクの中心は黒のままにする。
      const light = Math.max(0, (Math.max(r, g, b) - 105) / 150) * data[i + 3]! / 255;
      // 写真の光源の色を残しながら、紙の反射をほんの少し藤色に。
      data[i] = r * light * 1.06;
      data[i + 1] = g * light * .86;
      data[i + 2] = b * light * 1.1;
    }
    boxBlurRgba(data, sw, sh, 2.2, 2, buffers);
    // ぼかしたアルファが中間値のときだけ輪郭を強調する。縦の水平カットは
    // 紙の縁ではないので、直前で弱めてカット自体に発光線を作らない。
    const cut = pose && h > w ? portraitCutY(pose.rect) * sh / h : Infinity;
    for (let y = 0; y < sh; y++) {
      const wrap = Math.min(1, Math.max(0, (cut - y - 2) / 6));
      for (let i = y * sw * 4; i < (y + 1) * sw * 4; i += 4) {
        const a = data[i + 3]! / 255;
        // 紙の縁の反射は暗い側にも薄く残す。明るい側では光源自体の色を優先する。
        const rim = 4 * a * (1 - a) * wrap;
        const strength = .28 + 1.65 * rim;
        data[i] = data[i]! * strength + 21 * rim;
        data[i + 1] = data[i + 1]! * strength + 16 * rim;
        data[i + 2] = data[i + 2]! * strength + 20 * rim;
        data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);

    target.save();
    target.globalCompositeOperation = "screen";
    target.globalAlpha = 1;
    target.drawImage(glow, 0, 0, w, h);
    target.globalCompositeOperation = "source-over";
    target.scale(w, h);
    const shade = target.createRadialGradient(.5, .44, .15, .5, .44, .73);
    shade.addColorStop(0, "rgba(9, 7, 28, 0)");
    shade.addColorStop(.48, "rgba(9, 7, 28, .055)");
    shade.addColorStop(.74, "rgba(9, 7, 28, .13)");
    shade.addColorStop(1, "rgba(9, 7, 28, .36)");
    target.fillStyle = shade;
    target.fillRect(0, 0, 1, 1);
    target.restore();
  }

  return {
    draw,
    destroy() {
      glow.width = glow.height = 0;
    },
  };
}
