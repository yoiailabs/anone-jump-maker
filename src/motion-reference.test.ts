import { describe, expect, it } from "vitest";
import cuts from "../public/official-assets/template/landscape-cuts.json" with { type: "json" };
import { plateDest } from "./compositor.ts";
import { ASPECT_MODES, OUTPUTS, swapFx } from "./layout.ts";
import { slotsForStyle } from "./timeline.ts";

// Measure the *same point of the photo*, not just the bounding box:
// scaling around a shifted origin otherwise steals several pixels of travel.
describe.each(ASPECT_MODES)("%s: jump at 30fps", (mode) => {
  it("follows the measured centre displacement and delayed scale recovery without exposing an edge", () => {
    const { width: w, height: h } = OUTPUTS[mode];
    const displacement = [17.61, 11.99, 7.85, 4.78, 2.57, 1.07, 0.23, 0, 0.27, 1.10, 2.47, 4.35, 6.73, 9.73, 13.30];
    const scale = [.947, .960, .9713, .9811, .9887, .9946, .9984, 1, 1, .9983, .9945, .9887, .9809, .9713, .9597];
    for (const [pw, ph] of [[1800, 900], [800, 2400], [1920, 1080]] as const) {
      const at = (k: number) => plateDest(pw, ph, w, h, swapFx(k / 30, [0], "jump", mode), "jump");
      const rest = at(7);
      const centreY = (h / 2 - rest.y) / rest.h;
      for (const [i, measured] of displacement.entries()) {
        const rect = at(i);
        expect(rect.w / rest.w, `scale ${i}`).toBeCloseTo(scale[i]!, 3);
        const travel = rect.y + rect.h * centreY - h / 2;
        expect(Math.abs(travel - measured * Math.min(w, h) / 100), `travel ${i}`).toBeLessThan(1);
        expect(rect.x).toBeLessThanOrEqual(0);
        expect(rect.y).toBeLessThanOrEqual(0);
        expect(rect.x + rect.w).toBeGreaterThanOrEqual(w);
        expect(rect.y + rect.h).toBeGreaterThanOrEqual(h);
      }
    }
  });

  it("keeps the outgoing photo near its normal brightness and clears the pulse within four frames", () => {
    const pulse = (k: number) => swapFx((15 + k) / 30, [0, 0.5], "jump", mode).flashAdd;
    const peak = pulse(0);
    expect(pulse(-1) / peak).toBeLessThan(.06);
    expect(pulse(1) / peak).toBeCloseTo(.447, 2);
    expect(pulse(2) / peak).toBeCloseTo(.144, 2);
    expect(pulse(3) / peak).toBeLessThan(.04);
    expect(pulse(4)).toBe(0);
  });
});

it("aligns the common 24 cuts, then fills all eight remaining photo slots without changing zoom or short timelines", () => {
  const slots = slotsForStyle(cuts, "jump");
  const frames = slots.map((t) => Math.round(t * cuts.fps));
  expect(frames.slice(0, 25)).toEqual([
    0, 15, 30, 44, 59, 74, 88, 102, 117, 132, 147, 161, 176, 191, 205, 219, 234, 249, 264, 278, 293, 308, 322, 336, 351,
  ]);
  expect(frames).toHaveLength(32);
  const ends = [...frames.slice(1), Math.round(cuts.duration * cuts.fps)];
  for (const [i, f] of frames.entries()) {
    expect([14, 15]).toContain(ends[i]! - f);
    expect(swapFx(f / 30, slots).plateSlot).toBe(i);
    expect(swapFx(f / 30, slots).scale).toBeCloseTo(.947, 8);
    if (i) expect(swapFx((f - 1) / 30, slots).plateSlot).toBe(i - 1);
  }
  expect(slotsForStyle(cuts, "zoom")).toBe(cuts.slots);
  expect(slotsForStyle({ slots: [0, .25] }, "jump")).toEqual([0, .25]);
});
