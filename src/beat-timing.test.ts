import { describe, expect, it } from "vitest";
import cuts from "../public/official-assets/template/landscape-cuts.json" with { type: "json" };
import { ASPECT_MODES, jumpDropFrac, swapFx } from "./layout.ts";

describe.each(ASPECT_MODES)("%s: decoded timestamps vs six-decimal cuts", (mode) => {
  it("starts every jump at full displacement, including rounded-up timestamps", () => {
    for (const [i, frame] of cuts.slotFrames.entries()) {
      const fx = swapFx(frame / cuts.fps, cuts.slots, "jump", mode);
      expect(fx.plateSlot, `frame ${frame}`).toBe(i);
      expect(fx.dy, `frame ${frame}`).toBeCloseTo(jumpDropFrac(mode), 8);
      expect(fx.scale, `frame ${frame}`).toBeCloseTo(0.947, 8);
    }
  });

  it("never holds the old photo an extra frame after a zoom", () => {
    const delay = mode === "landscape" ? 1 : 2;
    for (const [i, frame] of cuts.slotFrames.entries()) {
      if (i === 0) continue;
      const plate = (n: number) => swapFx((frame + n) / cuts.fps, cuts.slots, "zoom", mode).plateSlot;
      expect(plate(delay - 1), `frame ${frame}`).toBe(i - 1);
      expect(plate(delay), `frame ${frame}`).toBe(i);
    }
  });
});
