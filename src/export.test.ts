import { beforeEach, describe, expect, it, vi } from "vitest";
import { PREVIEW_RESOLUTION_SCALE, scaleCanvasSize } from "./canvas-size.ts";
import { swapFx, outputSize } from "./layout.ts";
import { PREVIEW_FPS } from "./playback.ts";
import { pickOfflinePlan, resolveTemplateAudioSrc } from "./offline-encode.ts";
import { slotForTime } from "./timeline.ts";
import {
  EXPORT_ABORTED_MESSAGE,
  EXPORT_AUDIO_SOURCE,
  EXPORT_CHARACTER_FALLBACK,
  EXPORT_CHARACTER_PIXELS,
  EXPORT_CHARACTER_SOURCE,
  EXPORT_FALLBACK,
  EXPORT_FPS,
  EXPORT_PATH,
  EXPORT_PROBE_TIMEOUT_MS,
  SEEK_PRESENT_TIMEOUT_MS,
  TEMPLATE_FRAME_FROZEN_MESSAGE,
  TEMPLATE_FRAME_MISSING_MESSAGE,
  UNSUPPORTED_EXPORT_MESSAGE,
  assertCharacterAdvanced,
  characterFrameFromCanvas,
  chooseExportCharacterPath,
  copySampleRgba,
  exportJumpVideo,
  exportProgressPercent,
  assignFramesToTimes,
  fingerprintRgba,
  frameIsCurrentForTime,
  i420ToRgba,
  isI420CopyLayout,
  firstResolved,
  frameTimes,
  hasWebCodecsVideoEncoder,
  isAbortError,
  packedRgba,
  paintDecodedExportFrame,
  markCharacterVideoUsed,
  putRgbaOnCanvas,
  rewindCharacterVideo,
  seekVideo,
  shouldReloadCharacterVideo,
  templateFrameMatchesTime,
  throwIfAborted,
} from "./export.ts";

describe("offline export plan", () => {
  it("saves by seeking frames, not MediaRecorder", () => {
    expect(EXPORT_PATH).toBe("offline");
    expect(EXPORT_AUDIO_SOURCE).toBe("template-file");
    expect(EXPORT_FALLBACK).toBe("none");
  });

  it("keeps full template resolution and 30fps for offline save", () => {
    expect(EXPORT_FPS).toBe(30);
    expect(outputSize("portrait")).toEqual({ width: 1080, height: 1920 });
    expect(outputSize("landscape")).toEqual({ width: 1920, height: 1080 });
    expect(scaleCanvasSize(1080, 1920, 1)).toEqual({ width: 1080, height: 1920 });
    expect(scaleCanvasSize(1920, 1080, 1)).toEqual({ width: 1920, height: 1080 });
    expect(PREVIEW_RESOLUTION_SCALE).toBeLessThan(1);
    expect(scaleCanvasSize(1920, 1080, PREVIEW_RESOLUTION_SCALE)).toEqual({ width: 640, height: 360 });
    expect(PREVIEW_FPS).toBe(30);
    expect(PREVIEW_FPS).toBe(EXPORT_FPS);
  });

  it("muxes template-file audio so preview mute cannot silence a saved video", () => {
    expect(EXPORT_AUDIO_SOURCE).toBe("template-file");
  });

  it("muxes the picture file when audio is the same template", () => {
    const picture = "https://anone.local/official-assets/template/landscape.mp4";
    expect(resolveTemplateAudioSrc(picture, "/official-assets/template/landscape.mp4")).toBe(picture);
    expect(resolveTemplateAudioSrc(picture, "/other-audio.mp4")).toBe("/other-audio.mp4");
    expect(resolveTemplateAudioSrc(picture)).toBe(picture);
    expect(resolveTemplateAudioSrc("/official-assets/template/landscape.mp4", "/official-assets/template/landscape.mp4")).toBe(
      "/official-assets/template/landscape.mp4",
    );
  });

  it("keys the saved character from a file-decoded frame when that path works", () => {
    expect(EXPORT_CHARACTER_SOURCE).toBe("capability-branch");
    expect(EXPORT_CHARACTER_PIXELS).toBe("rgba-copyTo");
    expect(EXPORT_CHARACTER_FALLBACK).toBe("html-video-seek");
    expect(EXPORT_AUDIO_SOURCE).toBe("template-file");
  });

  it("emits one timestamp per frame without passing the duration", () => {
    const times = frameTimes(15.54, 30);
    expect(times).toHaveLength(466);
    expect(times[0]).toBe(0);
    expect(times.at(-1)).toBeLessThan(15.54);
    expect(times[1]! - times[0]!).toBeCloseTo(1 / 30, 5);
    for (let i = 1; i < times.length; i += 1) {
      expect(times[i]!).toBeGreaterThan(times[i - 1]!);
    }
  });

  it("returns a single zero frame when duration is empty", () => {
    expect(frameTimes(0, 30)).toEqual([0]);
    expect(frameTimes(Number.NaN, EXPORT_FPS)).toEqual([0]);
    expect(frameTimes(1, 0)).toEqual(frameTimes(1, EXPORT_FPS));
  });

  it("keeps hop and swap on the planned timestamp", () => {
    const slots = [0, 0.533, 1.0];
    const t = frameTimes(1, 30)[10]!;
    expect(t).toBeCloseTo(10 / 30, 8);
    expect(slotForTime(t, slots)).toBe(0);
    expect(swapFx(t, slots, "jump")).toEqual(swapFx(t, slots, "jump", "landscape"));
    expect(swapFx(t, slots, "zoom")).toEqual(swapFx(t, slots, "zoom", "landscape"));
    // the export clock lands exactly on slot starts stored as frame/30
    const exact = [0, 59 / 30, 118 / 30];
    expect(slotForTime(frameTimes(4, 30)[59]!, exact)).toBe(1);
    expect(slotForTime(frameTimes(4, 30)[118]!, exact)).toBe(2);
    expect(slotForTime(frameTimes(4, 30)[117]!, exact)).toBe(1);
  });
});

describe("offline capability", () => {
  it("detects a missing VideoEncoder in this environment", () => {
    expect(hasWebCodecsVideoEncoder()).toBe(typeof VideoEncoder === "function");
  });

  it("returns no offline plan when WebCodecs video encode is unavailable", async () => {
    if (hasWebCodecsVideoEncoder()) return;
    expect(await pickOfflinePlan(1080, 1920)).toBeNull();
  });

  it("fails with an explicit message instead of falling back to recording", async () => {
    if (hasWebCodecsVideoEncoder()) return;
    await expect(
      exportJumpVideo({
        video: { currentSrc: "", src: "", duration: 1 } as HTMLVideoElement,
        canvas: { width: 1080, height: 1920 } as HTMLCanvasElement,
        draw: () => undefined,
        duration: 1,
        fps: 30,
      }),
    ).rejects.toThrow(UNSUPPORTED_EXPORT_MESSAGE);
  });

  it("rejects with AbortError when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      exportJumpVideo({
        video: { currentSrc: "", src: "", duration: 1 } as HTMLVideoElement,
        canvas: { width: 1080, height: 1920 } as HTMLCanvasElement,
        draw: () => undefined,
        duration: 1,
        fps: 30,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError", message: EXPORT_ABORTED_MESSAGE });
  });
});

describe("export progress and cancel", () => {
  it("maps frame counts onto 0–100%", () => {
    expect(exportProgressPercent(0, 466)).toBe(0);
    expect(exportProgressPercent(0, 0)).toBe(0);
    expect(exportProgressPercent(-1, 10)).toBe(0);
    expect(exportProgressPercent(1, 466)).toBe(0);
    expect(exportProgressPercent(233, 466)).toBe(50);
    expect(exportProgressPercent(465, 466)).toBe(99);
    expect(exportProgressPercent(466, 466)).toBe(100);
    expect(exportProgressPercent(500, 466)).toBe(100);
  });

  it("throws AbortError only when the signal is aborted", () => {
    expect(() => throwIfAborted()).not.toThrow();
    expect(() => throwIfAborted(new AbortController().signal)).not.toThrow();
    const controller = new AbortController();
    controller.abort();
    expect(() => throwIfAborted(controller.signal)).toThrow(EXPORT_ABORTED_MESSAGE);
    try {
      throwIfAborted(controller.signal);
    } catch (error) {
      expect(isAbortError(error)).toBe(true);
    }
  });
});

type FrameCallback = (now: number, metadata?: { mediaTime?: number }) => void;

type VideoStub = {
  currentTime: number;
  duration: number;
  readyState: number;
  pause: () => void;
  addEventListener: (type: string, fn: () => void) => void;
  removeEventListener: (type: string, fn: () => void) => void;
  requestVideoFrameCallback: (cb: FrameCallback) => number;
  cancelVideoFrameCallback: (handle: number) => void;
  dispatch: (type: string) => void;
  present: (mediaTime: number) => void;
  events: string[];
};

function createVideo(init?: Partial<Pick<VideoStub, "currentTime" | "duration" | "readyState">>): VideoStub {
  const listeners = new Map<string, Set<() => void>>();
  const frameCallbacks: FrameCallback[] = [];
  const events: string[] = [];
  let shown = init?.currentTime ?? 0;
  return {
    events,
    duration: init?.duration ?? 10,
    readyState: init?.readyState ?? 2,
    get currentTime() {
      return shown;
    },
    set currentTime(value: number) {
      events.push("seek");
      shown = value;
    },
    pause() {},
    addEventListener(type, fn) {
      const set = listeners.get(type) ?? new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    requestVideoFrameCallback(cb) {
      events.push("rvfc");
      frameCallbacks.push(cb);
      return frameCallbacks.length;
    },
    cancelVideoFrameCallback() {
      frameCallbacks.length = 0;
    },
    dispatch(type) {
      events.push(type);
      for (const fn of [...(listeners.get(type) ?? [])]) fn();
    },
    present(mediaTime) {
      const cb = frameCallbacks.shift();
      cb?.(0, { mediaTime });
    },
  };
}

function asVideo(video: VideoStub | ReloadVideo): HTMLVideoElement {
  return video as unknown as HTMLVideoElement;
}

type ReloadVideo = VideoStub & {
  loadCount: number;
  pose: number;
  ended: boolean;
  src: string;
  currentSrc: string;
  dataset: { characterArmed?: string };
  removeAttribute: (name: string) => void;
  load: () => void;
};

function createReloadVideo(): ReloadVideo {
  const listeners = new Map<string, Set<() => void>>();
  let time = 0;
  let src = "/official-assets/template/landscape.mp4";
  let pose = 0;
  const dispatch = (type: string) => {
    for (const fn of [...(listeners.get(type) ?? [])]) fn();
  };
  const video: ReloadVideo = {
    events: [],
    loadCount: 0,
    ended: false,
    duration: 16,
    readyState: 2,
    dataset: {},
    get pose() {
      return pose;
    },
    set pose(value: number) {
      pose = value;
    },
    get src() {
      return src;
    },
    set src(value: string) {
      src = value;
    },
    get currentSrc() {
      return src;
    },
    get currentTime() {
      return time;
    },
    set currentTime(value: number) {
      video.events.push("seek");
      time = value;
      dispatch("seeked");
    },
    pause() {},
    removeAttribute(name: string) {
      if (name === "src") src = "";
    },
    load() {
      video.loadCount += 1;
      if (!src) {
        video.readyState = 0;
        return;
      }
      pose = 0;
      time = 0;
      video.readyState = 2;
      dispatch("loadeddata");
    },
    addEventListener(type, fn) {
      const set = listeners.get(type) ?? new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    requestVideoFrameCallback() {
      return 1;
    },
    cancelVideoFrameCallback() {},
    dispatch,
    present() {},
  };
  return video;
}

describe("decoded export frames", () => {
  it("accepts a sample at or just before the export timestamp", () => {
    expect(templateFrameMatchesTime(0, 0)).toBe(true);
    expect(templateFrameMatchesTime(10 / 30, 10 / 30)).toBe(true);
    expect(templateFrameMatchesTime(9 / 30, 10 / 30)).toBe(true);
    expect(templateFrameMatchesTime(1 / 30, 0)).toBe(true);
    expect(templateFrameMatchesTime(0, 10 / 30)).toBe(false);
    expect(templateFrameMatchesTime(1.2, 0.4)).toBe(false);
  });

  it("draws from the decoded canvas and rejects a frozen first frame", () => {
    const drawn: Array<{ time: number; width: number }> = [];
    const canvas = { width: 1920, height: 1080 };
    paintDecodedExportFrame(0.4, { canvas, timestamp: 0.4 }, (time, character) => {
      drawn.push({ time, width: character?.width ?? 0 });
    });
    expect(drawn).toEqual([{ time: 0.4, width: 1920 }]);
    expect(characterFrameFromCanvas(canvas).width).toBe(1920);
    expect(() => paintDecodedExportFrame(0.4, { canvas, timestamp: 0 }, () => undefined)).toThrow(
      TEMPLATE_FRAME_MISSING_MESSAGE,
    );
    expect(() => paintDecodedExportFrame(0.4, null, () => undefined)).toThrow(TEMPLATE_FRAME_MISSING_MESSAGE);
  });

  it("rejects an empty or undersized RGBA layout", () => {
    expect(() => packedRgba(new Uint8Array(4), 2, 2, 8)).toThrow(TEMPLATE_FRAME_MISSING_MESSAGE);
    expect(() => packedRgba(new Uint8Array(), 1, 1, 4)).toThrow(TEMPLATE_FRAME_MISSING_MESSAGE);
  });

  it("packs strided RGBA and fingerprints a grid of pixels", () => {
    const width = 2;
    const height = 2;
    const stride = 16;
    const src = new Uint8Array(stride * height);
    src.set([1, 2, 3, 255, 4, 5, 6, 255], 0);
    src.set([7, 8, 9, 255, 10, 11, 12, 255], stride);
    const packed = packedRgba(src, width, height, stride);
    expect([...packed]).toEqual([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255]);
    const a = fingerprintRgba(packed, width, height);
    packed[0] = 40;
    expect(fingerprintRgba(packed, width, height)).not.toBe(a);
  });

  it("uses RGBA copy when the probe can decode two advancing frames", () => {
    const ok = {
      copiedFirst: true,
      copiedLater: true,
      firstTimeOk: true,
      laterTimeOk: true,
      pixelsAdvanced: true,
    };
    expect(chooseExportCharacterPath(ok)).toBe(EXPORT_CHARACTER_PIXELS);
    expect(chooseExportCharacterPath({ ...ok, copiedFirst: false })).toBe(EXPORT_CHARACTER_FALLBACK);
    expect(chooseExportCharacterPath({ ...ok, copiedLater: false })).toBe(EXPORT_CHARACTER_FALLBACK);
    expect(chooseExportCharacterPath({ ...ok, firstTimeOk: false })).toBe(EXPORT_CHARACTER_FALLBACK);
    expect(chooseExportCharacterPath({ ...ok, laterTimeOk: false })).toBe(EXPORT_CHARACTER_FALLBACK);
    expect(chooseExportCharacterPath({ ...ok, pixelsAdvanced: false })).toBe(EXPORT_CHARACTER_FALLBACK);
  });

  it("rejects a character fingerprint that is still the first frame after 1s", () => {
    expect(() => assertCharacterAdvanced(1, 1, 0.5)).not.toThrow();
    expect(() => assertCharacterAdvanced(1, 2, 1)).not.toThrow();
    expect(() => assertCharacterAdvanced(1, 1, 1)).toThrow(TEMPLATE_FRAME_FROZEN_MESSAGE);
  });

  it("copies a sample to tight RGBA via copyTo", async () => {
    const width = 2;
    const height = 1;
    const pixels = new Uint8Array([9, 8, 7, 255, 1, 2, 3, 255]);
    const frame = await copySampleRgba({
      timestamp: 0.2,
      codedWidth: width,
      codedHeight: height,
      allocationSize: () => pixels.byteLength,
      async copyTo(dest) {
        const bytes = dest instanceof Uint8Array ? dest : new Uint8Array(dest as ArrayBuffer);
        bytes.set(pixels);
        return [{ stride: width * 4 }];
      },
    });
    expect(frame.timestamp).toBe(0.2);
    expect(frame.width).toBe(2);
    expect([...frame.data]).toEqual([9, 8, 7, 255, 1, 2, 3, 255]);
    expect(frame.fingerprint).toBe(fingerprintRgba(frame.data, 2, 1));
  });

  it("rejects a sample with no coded size", async () => {
    await expect(
      copySampleRgba({
        timestamp: 0,
        codedWidth: 0,
        codedHeight: 10,
        allocationSize: () => 0,
        async copyTo() {},
      }),
    ).rejects.toThrow(TEMPLATE_FRAME_MISSING_MESSAGE);
  });

  it("treats a 3-plane luma stride as WebKit I420, not RGBA", () => {
    expect(isI420CopyLayout([{ stride: 1920 }, { stride: 960 }, { stride: 960 }], 1920, 1080)).toBe(true);
    expect(isI420CopyLayout([{ stride: 8 }], 2, 1)).toBe(false);
    expect(isI420CopyLayout([{ stride: 2 }, { stride: 1 }], 2, 2)).toBe(false);
  });

  it("converts limited BT.709 I420 into tight RGBA", () => {
    const neutral = i420ToRgba(
      new Uint8Array([16, 235, 128, 173, 128, 128]),
      2,
      2,
      [
        { offset: 0, stride: 2 },
        { offset: 4, stride: 1 },
        { offset: 5, stride: 1 },
      ],
      { matrix: "bt709", fullRange: false },
    );
    expect([...neutral.subarray(0, 4)]).toEqual([0, 0, 0, 255]);
    expect([...neutral.subarray(4, 8)]).toEqual([255, 255, 255, 255]);
    expect([...neutral.subarray(8, 12)]).toEqual([130, 130, 130, 255]);
    const green = i420ToRgba(
      new Uint8Array([173, 173, 173, 173, 42, 26]),
      2,
      2,
      [
        { offset: 0, stride: 2 },
        { offset: 4, stride: 1 },
        { offset: 5, stride: 1 },
      ],
      { matrix: "bt709", fullRange: false },
    );
    expect([...green.subarray(0, 4)]).toEqual([0, 255, 1, 255]);
    expect(green[1]! - Math.max(green[0]!, green[2]!)).toBeGreaterThan(80);
  });

  it("copies a WebKit I420 layout through copySampleRgba", async () => {
    const width = 2;
    const height = 2;
    const bytes = new Uint8Array([16, 16, 16, 16, 128, 128]);
    const frame = await copySampleRgba({
      timestamp: 0,
      codedWidth: width,
      codedHeight: height,
      colorSpace: { matrix: "bt709", fullRange: false },
      allocationSize: () => bytes.byteLength,
      async copyTo(dest) {
        const view = dest instanceof Uint8Array ? dest : new Uint8Array(dest as ArrayBuffer);
        view.set(bytes);
        return [
          { offset: 0, stride: width },
          { offset: 4, stride: 1 },
          { offset: 5, stride: 1 },
        ];
      },
    });
    expect(frame.data).toHaveLength(16);
    expect([...frame.data.subarray(0, 4)]).toEqual([0, 0, 0, 255]);
    expect(frame.fingerprint).toBe(fingerprintRgba(frame.data, width, height));
  });

  it("keeps the frame just before a keyframe when assigning sequential timestamps", () => {
    const frames = Array.from({ length: 120 }, (_, index) => index / 30);
    const times = frameTimes(4, 30);
    const assigned = assignFramesToTimes(frames, times, 1 / 30);
    expect(assigned).toHaveLength(times.length);
    expect(assigned.every((timestamp, index) => timestamp === times[index])).toBe(true);
    expect(frameIsCurrentForTime(89 / 30, 89 / 30, 1 / 30)).toBe(true);
    expect(frameIsCurrentForTime(90 / 30, 89 / 30, 1 / 30)).toBe(false);
    const tail = assignFramesToTimes([0, 1 / 30, 2 / 30], [0, 1 / 30, 2 / 30, 3 / 30], 1 / 30);
    expect(tail).toEqual([0, 1 / 30, 2 / 30, 2 / 30]);
    expect(assignFramesToTimes([0.04, 0.04 + 1 / 30], [0, 1 / 30, 2 / 30], 1 / 30)).toEqual([
      0.04,
      0.04,
      0.04 + 1 / 30,
    ]);
    expect(assignFramesToTimes([0.2], [0], 1 / 30)).toEqual([null]);
  });

  it("rejects an I420 layout that does not cover the frame", () => {
    expect(() =>
      i420ToRgba(new Uint8Array(4), 2, 2, [
        { offset: 0, stride: 2 },
        { offset: 4, stride: 1 },
        { offset: 5, stride: 1 },
      ]),
    ).toThrow(TEMPLATE_FRAME_MISSING_MESSAGE);
  });
});

describe("seekVideo", () => {
  beforeEach(() => {
    if (!("HTMLMediaElement" in globalThis)) {
      Object.assign(globalThis, { HTMLMediaElement: { HAVE_CURRENT_DATA: 2 } });
    }
    if (!("window" in globalThis)) {
      Object.assign(globalThis, { window: globalThis });
    }
  });

  it("waits only for seeked by default so html-video-seek does not pay rVFC per frame", async () => {
    const video = createVideo();
    const pending = seekVideo(asVideo(video), 1.2);
    expect(video.events).toEqual(["seek"]);
    expect(video.events).not.toContain("rvfc");
    video.dispatch("seeked");
    await pending;
  });

  it("registers requestVideoFrameCallback before assigning currentTime when present wait is requested", async () => {
    const video = createVideo();
    const pending = seekVideo(asVideo(video), 1.2, { waitForPresented: true });
    expect(video.events.indexOf("rvfc")).toBe(0);
    expect(video.events.indexOf("seek")).toBe(1);
    video.dispatch("seeked");
    video.present(1.2);
    await pending;
  });

  it("returns immediately when the frame is already current", async () => {
    const video = createVideo({ currentTime: 1.2, readyState: 2 });
    video.events.length = 0;
    await seekVideo(asVideo(video), 1.2);
    expect(video.events).toEqual([]);
  });

  it("resolves after seeked even if the presented-frame wait times out", async () => {
    vi.useFakeTimers();
    try {
      const video = createVideo();
      const pending = seekVideo(asVideo(video), 1.2, { waitForPresented: true });
      video.dispatch("seeked");
      await vi.advanceTimersByTimeAsync(SEEK_PRESENT_TIMEOUT_MS);
      await pending;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("character video rewind", () => {
  beforeEach(() => {
    if (!("HTMLMediaElement" in globalThis)) {
      Object.assign(globalThis, { HTMLMediaElement: { HAVE_CURRENT_DATA: 2 } });
    }
    if (!("window" in globalThis)) {
      Object.assign(globalThis, { window: globalThis });
    }
  });

  it("keeps a fresh template that is still on the first frame", () => {
    expect(shouldReloadCharacterVideo({ ended: false, currentTime: 0, dataset: {} })).toBe(false);
    expect(shouldReloadCharacterVideo({ ended: false, currentTime: 0.05, dataset: {} })).toBe(false);
  });

  it("reloads once the element has played, ended, or already been used", () => {
    expect(shouldReloadCharacterVideo({ ended: true, currentTime: 0, dataset: {} })).toBe(true);
    expect(shouldReloadCharacterVideo({ ended: false, currentTime: 0.2, dataset: {} })).toBe(true);
    expect(
      shouldReloadCharacterVideo({ ended: false, currentTime: 0, dataset: { characterArmed: "1" } }),
    ).toBe(true);
  });

  it("leaves a newer scrub alone if the preview rewind was superseded during reload", async () => {
    const video = createReloadVideo();
    markCharacterVideoUsed(video);
    let current = true;
    const rewind = rewindCharacterVideo(asVideo(video), () => current);
    current = false;
    video.currentTime = 0.12;
    await rewind;
    expect(video.loadCount).toBeGreaterThan(0);
    expect(video.currentTime).toBe(0.12);
  });

  it("resets a stuck final pose before the next pass even when the clock is already 0", async () => {
    const video = createReloadVideo();
    await rewindCharacterVideo(asVideo(video));
    expect(video.loadCount).toBe(0);
    expect(video.pose).toBe(0);

    video.pose = 9;
    video.currentTime = 0;
    markCharacterVideoUsed(video);
    await rewindCharacterVideo(asVideo(video));
    expect(video.loadCount).toBeGreaterThan(0);
    expect(video.pose).toBe(0);
    expect(video.currentTime).toBe(0);
    expect(video.dataset.characterArmed).not.toBe("1");
  });
});

describe("putRgbaOnCanvas", () => {
  it("drops the previous bitmap on every frame even when the size is unchanged", () => {
    const original = globalThis.ImageData;
    class FakeImageData {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    }
    Object.assign(globalThis, { ImageData: FakeImageData });
    try {
      let widthWrites = 0;
      let heightWrites = 0;
      const canvas = {
        _w: 2,
        _h: 1,
        get width() {
          return this._w;
        },
        set width(value: number) {
          widthWrites += 1;
          this._w = value;
        },
        get height() {
          return this._h;
        },
        set height(value: number) {
          heightWrites += 1;
          this._h = value;
        },
      };
      const puts: Uint8ClampedArray[] = [];
      const ctx = {
        putImageData(image: { data: Uint8ClampedArray }) {
          puts.push(image.data);
        },
      };
      const first = new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]);
      const last = new Uint8ClampedArray([9, 9, 9, 255, 8, 8, 8, 255]);
      const frame = { width: 2, height: 1 };
      putRgbaOnCanvas(canvas as unknown as HTMLCanvasElement, ctx as unknown as CanvasRenderingContext2D, {
        ...frame,
        data: first,
      });
      putRgbaOnCanvas(canvas as unknown as HTMLCanvasElement, ctx as unknown as CanvasRenderingContext2D, {
        ...frame,
        data: last,
      });
      expect(widthWrites).toBe(2);
      expect(heightWrites).toBe(2);
      expect([...(puts[1] ?? [])]).toEqual([...last]);
    } finally {
      if (original) Object.assign(globalThis, { ImageData: original });
      else Reflect.deleteProperty(globalThis, "ImageData");
    }
  });
});

describe("iOS export timing", () => {
  it("does not wait the present-timeout on every html-video-seek frame", () => {
    const frames = frameTimes(15.54, 30);
    expect(frames).toHaveLength(466);
    expect(frames.length * SEEK_PRESENT_TIMEOUT_MS).toBe(186_400);
    expect(EXPORT_PROBE_TIMEOUT_MS).toBe(1200);
    expect(EXPORT_PROBE_TIMEOUT_MS).toBeLessThan(frames.length * SEEK_PRESENT_TIMEOUT_MS);
  });

  it("takes the first finished probe result so a hung software decode can fall back", async () => {
    let later = 0;
    const result = await firstResolved([
      new Promise<string>(() => undefined),
      Promise.resolve(EXPORT_CHARACTER_FALLBACK),
    ]);
    later = 1;
    expect(result).toBe(EXPORT_CHARACTER_FALLBACK);
    expect(later).toBe(1);
  });
});

// assignFramesToTimes の規則の固定。本番ループ（offline-encode.ts）は段1で同じ関数に寄せる。
// 本番は最初の null で throw する。末尾保持の最終値（0.2秒）は本番では届かず、既存の補助関数テストを集約したもの。
// 段1では偽の非同期イテレータで draw の PTS 列、各 sample の close が1回、null 位置での throw を検証する。
describe("held frame boundary safety table", () => {
  const d = 1 / 30;
  const tolerance = 3 / EXPORT_FPS + 1e-3;
  it.each([
    { name: "half frame inclusive", frames: [0, d / 2], times: [0], expected: [d / 2] },
    { name: "first PTS just inside probe", frames: [tolerance - 1e-8], times: [0], expected: [tolerance - 1e-8] },
    { name: "first PTS at probe limit", frames: [tolerance], times: [0], expected: [null] },
    { name: "tail hold expires", frames: [0], times: [0, 3 * d, tolerance, 0.2], expected: [0, 0, null, null] },
    { name: "missing PTS holds then advances", frames: [0, 4 * d], times: [0, d, 2 * d, 3 * d, 4 * d], expected: [0, 0, 0, 0, 4 * d] },
    { name: "gap uses one upcoming frame", frames: [0, 0.2, 0.21], times: [0, 0.12, 0.2], expected: [0, 0.2, 0.21] },
    { name: "gap beyond probe", frames: [0, 0.3], times: [0, 0.15], expected: [0, null] },
    { name: "no PTS", frames: [], times: [0], expected: [null] },
    { name: "24fps half frame differs from fixed probe width", frames: [0, 0.018, 0.03], times: [0, 0.03 + 0.11], frameDuration: 1 / 24, expected: [0.018, null] },
  ])("$name", ({ frames, times, expected, frameDuration = d }) => {
    expect(assignFramesToTimes(frames, times, frameDuration)).toEqual(expected);
  });
});
