import { expect, test, type Page } from "@playwright/test";
import { previewResolutionScale, scaleCanvasSize } from "../src/canvas-size.ts";
import { OUTPUTS } from "../src/layout.ts";
import { blockAnalytics, chooseOption, PHOTO_FILE, waitForAppReady } from "./helpers.ts";

// 画面比と高さの制約が異なるケースを選ぶ。言語ごとの文字幅は options.spec.ts で検証。
const viewports = [
  { locale: "ja", width: 375, height: 812 },
  { locale: "ko", width: 768, height: 1024 },
  { locale: "en", width: 1280, height: 900 },
  { locale: "zh", width: 375, height: 480 },
  { locale: "en", width: 812, height: 375 },
  { locale: "ja", width: 1280, height: 480 },
];

/** 1 回のレイアウトで測る。向きの切替やシートの開閉でスクロール位置が動くため。 */
function measure(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#stage canvas.stage-canvas")!;
    const frame = canvas.parentElement!;
    const rect = canvas.getBoundingClientRect();
    const border = getComputedStyle(frame);
    const borderX = parseFloat(border.borderLeftWidth) + parseFloat(border.borderRightWidth);
    const borderY = parseFloat(border.borderTopWidth) + parseFloat(border.borderBottomWidth);
    const wrap = document.querySelector(".stage-wrap")!.getBoundingClientRect();
    const box = (selector: string) => {
      const { x, y, width, height } = document.querySelector(selector)!.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      width: rect.width,
      height: rect.height,
      frameHeight: frame.getBoundingClientRect().height,
      availableWidth: wrap.width - borderX,
      availableHeight: wrap.height - borderY,
      borderY,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      stage: box("#stage"),
      sheet: box(".studio-sheet"),
      view: box("#studioView"),
      play: box("#previewToggle"),
      seek: box("#previewSeek"),
      mute: box("#muteBtn"),
    };
  });
}

for (const { locale, ...viewport } of viewports) {
  // 横持ちでは常に、縦持ちタブレットでは縦動画のときに横並び。
  const wide = viewport.width > viewport.height;
  const tablet = viewport.width === 768;
  test(`${locale}: preview fits available width and player height at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await blockAnalytics(page);
    await page.goto(locale === "ja" ? "/make" : `/${locale}/make`);
    await waitForAppReady(page);
    // Reserve the empty preview's height even before its canvas is created lazily.
    const emptyFrame = await page.locator("#stage").boundingBox();
    expect(emptyFrame!.height).toBeGreaterThan(100);
    expect(emptyFrame!.height).toBeLessThanOrEqual(viewport.height * 0.75 + 1);
    await page.locator("#picker").setInputFiles(PHOTO_FILE.path);
    const canvas = page.locator("#stage canvas.stage-canvas");
    await expect(canvas).toBeVisible();
    await expect(page.locator("#previewSeek")).toBeEnabled();
    await expect(page.locator("#studioView")).toHaveAttribute("data-phase", "edit");

    // Portrait first: that is the default, measured as it comes up, then both ways across.
    for (const aspect of ["portrait", "landscape", "portrait"] as const) {
      await chooseOption(page, "aspect", aspect);
      await expect(page.locator("#stage")).toHaveAttribute("data-aspect", aspect);
      // CSS サイズだけでなく、端末に必要な実画素を回転後も用意する。
      await expect.poll(async () => {
        const { width, height, css, dpr } = await canvas.evaluate((el: HTMLCanvasElement) => ({
          width: el.width, height: el.height, css: document.querySelector("#stage")!.clientWidth, dpr: devicePixelRatio,
        }));
        const full = OUTPUTS[aspect];
        const expected = scaleCanvasSize(full.width, full.height, previewResolutionScale(aspect, css, dpr));
        return width === expected.width && height === expected.height && width >= Math.min(full.width, css * dpr);
      }).toBe(true);
      const size = await measure(page);
      const ratio = aspect === "landscape" ? 16 / 9 : 9 / 16;
      expect(Math.abs(size.width - size.height * ratio)).toBeLessThan(1);
      expect(size.scrollWidth).toBeLessThanOrEqual(viewport.width);
      // The preview fills the player area along whichever side limits it.
      const expected = Math.min(size.availableWidth, size.availableHeight * ratio);
      expect(Math.abs(size.width - expected)).toBeLessThan(2);
      expect(size.width).toBeGreaterThan(100);
      // The frame must wrap the canvas exactly, without a border-sized gap.
      expect(Math.abs(size.frameHeight - size.height - size.borderY)).toBeLessThan(1);
      // A drawer can cover part of the picture, but not playback controls.
      const side = wide || (tablet && aspect === "portrait");
      if (side) expect(size.stage.x + size.stage.width).toBeLessThanOrEqual(size.sheet.x + 0.5);
      else {
        expect(size.seek.y + size.seek.height).toBeLessThanOrEqual(size.sheet.y + 0.5);
        expect(size.mute.y + size.mute.height).toBeLessThanOrEqual(size.sheet.y + 0.5);
      }
      // Every screen shows preview and sheet together in one screen, without page scroll.
      expect(size.view.y).toBeGreaterThanOrEqual(-0.5);
      expect(size.view.y + size.view.height).toBeLessThanOrEqual(viewport.height + 1);
      expect(size.scrollHeight).toBeLessThanOrEqual(viewport.height);
      if (aspect === "landscape" && viewport.width < 600 && viewport.height >= 600) {
        // Phones: the landscape preview spans the column (minus its 20px padding).
        expect(size.width).toBeGreaterThanOrEqual(viewport.width - 41);
      }
      await expect(page.locator("#previewTransport")).toBeVisible();
      // Transport and play button remain inside the frame and do not overlap.
      const { stage: frame, play, seek, mute } = size;
      for (const control of [play, seek, mute]) {
        expect(control.x).toBeGreaterThanOrEqual(frame.x);
        expect(control.x + control.width).toBeLessThanOrEqual(frame.x + frame.width);
        expect(control.y + control.height).toBeLessThanOrEqual(frame.y + frame.height);
      }
      expect(seek.x + seek.width).toBeLessThan(mute.x);
      if (!side && aspect === "portrait") expect(seek.y + seek.height).toBeLessThan(play.y);
      else expect(play.y + play.height).toBeLessThan(seek.y);
      await expect(page.locator("#saveBtn")).toBeEnabled();
    }

    // The portrait frame does not follow the drawer.
    const open = await measure(page);
    if (viewport.height >= 800) {
      // Even with the sheet open, tall screens keep a usable portrait preview.
      expect(open.width).toBeGreaterThan(140);
      expect(open.height).toBeGreaterThan(viewport.height * 0.3);
    }
    if (wide || tablet) {
      // Side by side, the sheet takes no height from the preview, so it does not fold.
      await expect(page.locator("#sheetHandle")).toBeHidden();
      await expect(page.locator("#studioSheetBody")).not.toHaveAttribute("inert");
      await expect(page.getByRole("tablist")).toBeVisible();
      expect(open.height).toBeGreaterThan(viewport.height * 0.5);
      return;
    }
    await page.locator("#sheetHandle").click();
    await expect(page.locator("#sheetHandle")).toHaveAttribute("aria-expanded", "false");
    await expect.poll(async () => (await measure(page)).sheet.height).toBeLessThan(open.sheet.height / 2);
    const closed = await measure(page);
    expect(closed.stage).toEqual(open.stage);
    expect(closed.width).toEqual(open.width);
    expect(closed.height).toEqual(open.height);
    expect(Math.abs(closed.width - Math.min(closed.availableWidth, closed.availableHeight * 9 / 16))).toBeLessThan(2);
    if (viewport.height >= 800) expect(closed.height).toBeGreaterThan(viewport.height * 0.55);
  });
}
