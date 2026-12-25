import { readFile } from "node:fs/promises";
import { expect, test, type Download, type Page } from "@playwright/test";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";
import { UNSUPPORTED_EXPORT_MESSAGE } from "../src/export.ts";
import { t, type Locale } from "../src/i18n.ts";
import { PHOTO_MAX_COUNT } from "../src/photo-list.ts";
import { playbackPositions } from "../src/timeline.ts";
import { MORE_JUMPS_HREF, SHARE_TEXT } from "../src/share.ts";
import { blockAnalytics, chooseOption, disableFileSharing, expectVisibleText, fileChooserFor, jpegInput, openEditorTab, openStudio, PHOTO_FILE, stubShortTemplate, stripZwsp, waitForAppReady } from "./helpers.ts";

test.beforeEach(async ({ page }) => {
  await blockAnalytics(page);
  await stubShortTemplate(page);
  await page.goto("/");
  await waitForAppReady(page);
});

test("boots the maker with preview and save disabled until a photo is chosen", async ({ page }) => {
  await expect(page.locator("html")).not.toHaveAttribute("translate", "no");
  await expect(page.locator("#saveFeedback")).toHaveAttribute("translate", "no");
  await expect(page.locator("#photoFeedback")).toHaveAttribute("translate", "no");
  await expect(page).toHaveTitle("あのねジャンプメーカー");
  await expect(page.locator("#toStudio")).toBeVisible();
  await expect(page.locator("#toStudio")).toHaveText("動画をつくる");
  await expect(page.locator("#studioView")).toBeHidden();
  await expect(page.locator("#landingHashtags")).toHaveText(SHARE_TEXT);
  await expect(page.locator("#makerTitle")).toBeVisible();
  const heroLogo = page.locator("#makerTitle .hero-logo");
  await expect(heroLogo).toBeVisible();
  await expect(heroLogo).toHaveAttribute("alt", "あのねジャンプメーカー");
  await expect(page.locator("img.loop")).toHaveAttribute("src", "/official-assets/jump-loop-still.png");
  // React の SSR が island 内に出す先読みではなく、初期 HTML の head を確認する。
  await expect(page.locator('head > link[rel="preload"][as="image"]')).toHaveAttribute(
    "href",
    "/official-assets/jump-loop-still.png",
  );
  const makeCta = page.locator("#toStudio");
  const loop = page.locator("#makerView .loop-wrap");
  await expect(makeCta).toBeVisible();
  await expect(loop).toBeVisible();
  await expect(makeCta).toBeInViewport({ ratio: 1 });
  await expect(loop).toBeInViewport({ ratio: 1 });
  const ctaBoxOnBoot = await makeCta.boundingBox();
  const loopBoxOnBoot = await loop.boundingBox();
  // 縦に並ぶ端末でも、横に並ぶ端末でも、サンプルが主ボタンを覆わない。
  expect(loopBoxOnBoot && ctaBoxOnBoot && (
    loopBoxOnBoot.y + loopBoxOnBoot.height <= ctaBoxOnBoot.y + 1 ||
    ctaBoxOnBoot.x + ctaBoxOnBoot.width <= loopBoxOnBoot.x + 1
  )).toBe(true);
  const html = await page.request.get("/").then((response) => response.text());
  expect(html).not.toMatch(/<script[^>]+src="https:\/\/www\.googletagmanager\.com/);
  expect(html).not.toContain('src="/official-assets/jump-loop.mp4"');
  expect(html).not.toContain("youtube-nocookie.com");
  expect(html).not.toContain("youtube.com/embed");
  const firstLoad = await page.evaluate(() => {
    const resources = performance.getEntriesByType("resource").map((entry) => entry.name);
    return {
      templateVideo: resources.some((name) => /\/official-assets\/template\/(landscape|vertical)\.mp4/.test(name)),
      widgets: Boolean(document.getElementById("twitter-wjs")),
      officialMv: Boolean(document.querySelector("#officialMv iframe")),
    };
  });
  expect(firstLoad.templateVideo).toBe(false);
  expect(firstLoad.widgets).toBe(false);
  expect(firstLoad.officialMv).toBe(false);
  await expect
    .poll(async () =>
      page.locator("video.loop-video").evaluate((el) => {
        const video = el as HTMLVideoElement;
        return video.currentSrc.includes("jump-loop.mp4") || video.src.includes("jump-loop.mp4");
      }),
    )
    .toBe(true);
  await makeCta.click();
  await expect(page).toHaveURL(/\/make\/?$/);
  await expect(page.locator("#onDeviceNote")).toBeVisible();
  await expect(page.locator("#saveBtn")).toBeDisabled();
  await expect(page.locator("#previewToggle")).toBeDisabled();
  await expect(page.locator("#studioEmpty")).toBeVisible();
});

test("on a small phone the primary actions open the picker without scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => document.fonts.ready);
  const make = page.locator("#toStudio");
  await expect(make).toBeInViewport({ ratio: 1 });
  await make.click();
  const pick = page.locator("#studioView .file-btn");
  await expect(pick).toBeInViewport({ ratio: 1 });
  const chooser = await fileChooserFor(page, () => pick.click());
  await chooser.setFiles(PHOTO_FILE.path);
  await expect(page.locator("#saveBtn")).toBeEnabled();
});

test("the recommended size follows orientation and a manual choice survives switching during preview", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/make");
  await waitForAppReady(page);
  await uploadPhoto(page, await jpegInput("switch.jpg"));
  const stage = page.locator("#stage");
  const toggle = page.locator("#previewToggle");
  const character = page.locator('input[name="character"]:checked');
  await expect(character).toHaveValue("standard");
  await toggle.click();
  await expect(stage).toHaveAttribute("aria-pressed", "true");
  await showPreviewChrome(page);
  // The 350 ms double-tap guard must never swallow a real pause → rotate → play.
  await page.clock.setFixedTime(new Date("2026-01-01T00:00:00Z"));
  await toggle.click();
  await expect(stage).toHaveAttribute("aria-pressed", "false");
  await chooseOption(page, "aspect", "landscape");
  await expect(character).toHaveValue("1.2");
  await toggle.click();
  await expect(stage).toHaveAttribute("aria-pressed", "true", { timeout: 5_000 });
  await chooseOption(page, "aspect", "portrait");
  await expect(character).toHaveValue("standard");
  await chooseOption(page, "character", "1.4");
  await chooseOption(page, "aspect", "landscape");
  await expect(character).toHaveValue("1.4");
  await expect(stage).toHaveAttribute("aria-pressed", "true");
});

test("empty preview opens the photo picker and does not start playback", async ({ page }) => {
  await openStudio(page);
  const empty = page.locator("#studioEmpty");
  await expect(empty).toBeVisible();
  await empty.focus();
  const chooser = await fileChooserFor(page, () => page.keyboard.press("Enter"));
  expect(chooser.isMultiple()).toBe(true);
  await chooser.setFiles(PHOTO_FILE.path);
  await expect(page.locator("#thumbs img")).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator("#photoFeedback")).toHaveText("");
  await expect(empty).toBeHidden();
  await expect(page.locator("#stage")).toHaveAttribute("aria-pressed", "false");
});

test("loads a photo then previews, mutes, and switches aspect in Chromium and WebKit", async ({ page }) => {
  await uploadPhoto(page);
  await expect(page.locator("#thumbs img")).toHaveCount(1);
  await expect(page.locator("#saveBtn")).toBeEnabled();
  await expect(page.locator("#previewSeek")).toBeEnabled();
  await expect(page.locator("#previewTime")).toHaveText(/\d+:\d{2}/);
  await expect(page.locator("#previewTransport")).toBeVisible();
  // 編集中も動画全体に暗幕を重ねない。コントロールの背景だけで視認性を確保する。
  await expect(page.locator("#previewDim")).toHaveCount(0);
  await expect(page.locator("#previewToggle")).toBeVisible();
  await expect(page.locator("#previewStatus")).toHaveAttribute("data-state", "stopped");
  await expect(page.locator("#previewStatus")).toHaveAttribute("aria-label", "停止中");
  // 既定は縦。狭いプレビューでは状態アイコンを省く。
  // アイコンは横の広いプレビューで確かめ、あとで縦へ戻す。
  await expect(page.locator('input[name="aspect"][value="portrait"]')).toBeChecked();
  await expect(page.locator("#stage")).toHaveAttribute("data-aspect", "portrait");
  await chooseOption(page, "aspect", "landscape");
  await expect(page.locator("#stage")).toHaveAttribute("data-aspect", "landscape");
  await expect(page.locator(".preview-status-icon-pause")).toBeVisible();
  await expect(page.locator(".preview-status-icon-play")).toBeHidden();
  await expect(page.locator('input[name="aspect"][value="landscape"]')).toBeChecked();
  // 向きはプレビューの上でいつでも選べる。編集シートは「写真」タブから、エフェクトは「うごき」タブ。
  await expect(page.locator('#studioView input[name="aspect"][value="landscape"]')).toBeVisible();
  await expect(page.locator('.studio-sheet input[name="aspect"]')).toHaveCount(0);
  await expect(page.locator('#studioView input[name="swap"][value="jump"]')).toBeChecked();
  await expect(page.locator('#studioView input[name="swap"][value="jump"]')).toBeHidden();
  await openEditorTab(page, "motion");
  await expect(page.locator('#studioView input[name="swap"][value="jump"]')).toBeVisible();
  await openEditorTab(page, "photos");
  expect(
    await page.evaluate(() =>
      performance.getEntriesByType("resource").some((entry) => /\/official-assets\/template\/(landscape|vertical)\.mp4/.test(entry.name)),
    ),
  ).toBe(true);

  await expect(page.locator("#stage")).toHaveAttribute("aria-pressed", "false");
  await page.locator("#previewToggle").click();
  await expect(page.locator("#stage canvas.stage-canvas")).toBeVisible();

  await settlePreviewPlayback(page);
  await expect(page.locator("#stage")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#previewStatus")).toHaveAttribute("data-state", "playing");
  await expect(page.locator(".preview-status-icon-play")).toBeVisible();
  await expect(page.locator(".preview-status-icon-pause")).toBeHidden();
  await showPreviewChrome(page);
  await page.locator("#stage").click({ position: { x: 10, y: 14 } });
  await expect(page.locator("#previewTransport")).toBeHidden();
  await expect(page.locator("#stage")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#stage").click({ position: { x: 10, y: 14 } });
  await expect(page.locator("#previewTransport")).toBeVisible();
  await page.locator("#previewToggle").click();
  await expect(page.locator("#stage")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#saveBtn")).toBeVisible();
  await expect(page.locator("#saveBtn")).toHaveText("動画を保存");
  await expectVisibleText(
    page.locator("#previewSaveHint"),
    "端末上で動画を生成します。数十秒かかることがあります。",
  );
  await expect(page.locator("#previewTransport")).toBeVisible();
  await expect(page.locator("#previewStatus")).toHaveAttribute("data-state", "stopped");
  await expect(page.locator("#previewStatus")).toHaveAttribute("aria-label", "停止中");
  await expect(page.locator(".preview-status-icon-pause")).toBeVisible();
  await expect(page.locator(".preview-status-icon-play")).toBeHidden();
  await expect(page.locator("#previewStatusLabel")).toHaveCount(0);
  await page.locator("#stage").click({ position: { x: 10, y: 14 } });
  await expect(page.locator("#previewTransport")).toBeVisible();
  await expect(page.locator("#stage")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#muteBtn")).toBeVisible();
  await expect(page.locator("#muteBtn .preview-mute-hint")).toHaveText("プレビュー時のみ");
  await expect(page.locator("#modalPlayBtn")).toHaveCount(0);
  await expect(page.locator("#previewState")).toHaveCount(0);
  await expect(page.locator("#slotMeter")).toHaveCount(0);

  const mute = page.locator("#muteBtn");
  await mute.click();
  await expect(mute).toContainText(/音声オフ|音声オン/);

  await chooseOption(page, "aspect", "portrait");
  await expect(page.locator("#stage")).toHaveAttribute("data-aspect", "portrait");

  await openEditorTab(page, "motion");
  const zoomOption = page.locator('#studioView label:has(input[name="swap"][value="zoom"])');
  const jumpOption = page.locator('#studioView label:has(input[name="swap"][value="jump"])');
  await expect(zoomOption).toBeVisible();
  await expect(jumpOption).toBeVisible();
  expect((await jumpOption.boundingBox())?.x ?? Number.POSITIVE_INFINITY).toBeLessThan(
    (await zoomOption.boundingBox())?.x ?? 0,
  );
  await zoomOption.click();
  await expect(page.locator('#studioView input[name="swap"][value="zoom"]')).toBeChecked();

  await chooseOption(page, "filter", "blur-strong");

  await chooseOption(page, "character", "1.2");
  await expect(page.locator('#studioView input[name="character"][value="1.2"]')).toBeChecked();
  await expect(page.locator("#stage")).toBeVisible();
  await expect(page.locator("#saveBtn")).toBeEnabled();
});

test("opens a generation modal with progress and cancel", async ({ page }) => {
  await uploadPhoto(page);
  let releaseTemplate!: () => void;
  const templateGate = new Promise<void>((resolve) => { releaseTemplate = resolve; });
  await page.route("**/official-assets/template/*.mp4", async (route) => {
    await templateGate;
    await route.fallback();
  });
  const dialog = page.locator("#exportPanel");
  await page.locator("#saveBtn").click();
  try {
    await expect(dialog).toBeVisible({ timeout: 3_000 });
  } catch {
    releaseTemplate();
    await expect(page.locator("#saveFeedback")).toContainText(UNSUPPORTED_EXPORT_MESSAGE);
    return;
  }
  await expect(page.locator("#exportTitle")).toHaveText("動画を生成中");
  await expect(page.locator("dialog:modal")).toHaveCount(1);
  await expect(dialog).toHaveAttribute("aria-labelledby", "exportTitle");
  await expect(dialog).toHaveAttribute("aria-describedby", "exportKeepOpen");
  await expect(page.locator("#saveBtn")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("data-export-phase", "busy");
  await expect(page.locator("#exportProgress")).toHaveAttribute("max", "100");
  await expect(page.locator("#exportProgressLabel")).toContainText("%");
  await expect(page.locator("#exportKeepOpen")).toBeVisible();
  await expectVisibleText(
    page.locator("#exportKeepOpen"),
    "端末上で動画を生成します。数十秒かかることがあります。",
  );
  await expect(page.locator("#cancelExportBtn")).toBeEnabled();
  await expect(page.locator("#exportStatus")).toBeHidden();
  await expect(page.locator("#exportStatus")).toHaveText("");
  await expect(page.locator("#exportProgress")).toBeVisible();
  await page.locator("#cancelExportBtn").click();
  releaseTemplate();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(dialog).not.toHaveAttribute("data-open");
  await expect(page.locator("#saveBtn")).toBeFocused();
  await expect(page.locator("#saveFeedback")).toBeHidden();
});

test("adds, reorders, and removes photos after the first pick", async ({ page }) => {
  await openStudio(page);
  await expect(page.locator("#pickerLabel")).toHaveText("写真を選ぶ");
  await expect(page.locator("#pickHint")).toBeVisible();
  await expect(page.locator("#pickHint")).toHaveText(t("ja", "makerPhotoCountHint"));
  await expect(page.locator("#thumbs")).toBeHidden();
  await expect(page.locator("#thumbsHint")).toBeHidden();

  await uploadPhoto(page);
  // The thumbnails' ＋ is the only way to add more; the big button stays in the DOM for boot, out of sight.
  await expect(page.locator("#pickerLabel")).toHaveText("写真を追加");
  await expect(page.locator(".file-btn")).toBeHidden();
  await expect(page.locator("#pickHint")).toBeHidden();
  await expect(page.locator("#picker")).toBeAttached();
  await expectVisibleText(page.locator("#thumbsHint"), "長押しして画像の順序を変更できます。");
  await expect(page.locator(".thumb[data-photo-id]")).toHaveCount(1);
  await expect(page.locator(".thumb-add")).toBeVisible();
  await expect(page.locator(".thumb-add")).toHaveAccessibleName("写真を追加");

  const extra = await jpegInput("extra.jpg");
  const chooser = await fileChooserFor(page, () => page.locator(".thumb-add").click());
  await chooser.setFiles({ name: extra.name, mimeType: extra.mimeType, buffer: extra.buffer });
  await expect(page.locator(".thumb[data-photo-id]")).toHaveCount(2, { timeout: 20_000 });
  await expect(page.locator("#thumbs img").nth(0)).toHaveAttribute("alt", "photo.jpg");
  await expect(page.locator("#thumbs img").nth(1)).toHaveAttribute("alt", "extra.jpg");

  await page.locator(".thumb").nth(0).press("ArrowRight");
  await expect(page.locator("#thumbs img").nth(0)).toHaveAttribute("alt", "extra.jpg");
  await expect(page.locator("#thumbs img").nth(1)).toHaveAttribute("alt", "photo.jpg");
  await expect(page.locator(".thumb").nth(0).locator(".thumb-index")).toHaveText(
    playbackPositions(0, 2).map(String),
  );
  await expect(page.locator(".thumb").nth(1).locator(".thumb-index")).toHaveText(
    playbackPositions(1, 2).map(String),
  );

  await page.locator(".thumb-remove").nth(0).click();
  await expect(page.locator("#photoFeedback")).toHaveText("");
  await expect(page.locator(".thumb[data-photo-id]")).toHaveCount(1);
  await expect(page.locator(".thumb-add")).toBeVisible();
  await expect(page.locator("#thumbs img")).toHaveAttribute("alt", "photo.jpg");
  await expect(page.locator("#previewTransport")).toBeVisible();
  await expect(page.locator("#previewSeek")).toBeEnabled();

  await page.locator(".thumb-remove").click();
  await expect(page.locator("#photoFeedback")).toHaveText("");
  await expect(page.locator("#thumbs")).toBeHidden();
  await expect(page.locator(".thumb-add")).toBeHidden();
  await expect(page.locator("#pickerLabel")).toHaveText("写真を選ぶ");
  await expect(page.locator(".file-btn")).toBeVisible();
  await expect(page.locator("#pickHint")).toBeVisible();
  await expect(page.locator("#previewTransport")).toBeHidden();
});

test("keeps at most 32 photos and disables adding at the cap", async ({ page }) => {
  await openStudio(page);
  const files = await Promise.all(Array.from({ length: PHOTO_MAX_COUNT + 1 }, (_, i) => jpegInput(`p${i}.jpg`)));
  await page.locator("#picker").setInputFiles(files);
  await expect(page.locator(".thumb[data-photo-id]")).toHaveCount(PHOTO_MAX_COUNT, { timeout: 45_000 });
  await expect(page.locator("#thumbs img").nth(0)).toHaveAttribute("alt", "p0.jpg");
  await expect(page.locator("#thumbs img").nth(PHOTO_MAX_COUNT - 1)).toHaveAttribute("alt", `p${PHOTO_MAX_COUNT - 1}.jpg`);
  await expect(page.locator(".thumb-add")).toBeDisabled();
  await expect(page.locator("#picker")).toBeDisabled();
  await expect(page.locator("#pickerLabel")).toHaveText(t("ja", "makerPhotosFull", { n: PHOTO_MAX_COUNT }));
  await expect
    .poll(async () => stripZwsp((await page.locator("#thumbsHint").textContent()) ?? ""))
    .toBe(t("ja", "makerThumbsHintFull", { n: PHOTO_MAX_COUNT }));
  await expect(page.locator("#photoFeedback")).not.toContainText("失敗");
});

test("shows each photo's playback positions on its thumbnail", async ({ page }) => {
  await openStudio(page);
  const files = await Promise.all([jpegInput("a.jpg"), jpegInput("b.jpg"), jpegInput("c.jpg")]);
  await page.locator("#picker").setInputFiles(files);
  await expect(page.locator(".thumb[data-photo-id]")).toHaveCount(3, { timeout: 20_000 });
  await expect(page.locator(".thumb").nth(0).locator(".thumb-index")).toHaveText(
    playbackPositions(0, 3).map(String),
  );
  await expect(page.locator(".thumb").nth(1).locator(".thumb-index")).toHaveText(
    playbackPositions(1, 3).map(String),
  );
  await expect(page.locator(".thumb").nth(2).locator(".thumb-index")).toHaveText(
    playbackPositions(2, 3).map(String),
  );
  const clip = await page.locator(".thumb").nth(0).evaluate((thumb) => {
    const row = thumb.querySelector(".thumb-indexes");
    const badges = [...thumb.querySelectorAll(".thumb-index")];
    if (!row || badges.length < 2) return null;
    const rowBox = row.getBoundingClientRect();
    const thumbBox = thumb.getBoundingClientRect();
    const first = badges[0]!.getBoundingClientRect();
    const second = badges[1]!.getBoundingClientRect();
    return {
      inside:
        rowBox.left >= thumbBox.left - 1 &&
        rowBox.right <= thumbBox.right + 1 &&
        rowBox.bottom <= thumbBox.bottom + 1,
      separate: second.left >= first.right - 1,
      // Don't let half a two-digit position look like a different number.
      partial: badges.some((badge) => {
        const box = badge.getBoundingClientRect();
        return box.top < rowBox.bottom - 1 && box.left < rowBox.right - 1 &&
          (box.right > rowBox.right + 1 || box.bottom > rowBox.bottom + 1);
      }),
    };
  });
  expect(clip?.inside).toBe(true);
  expect(clip?.separate).toBe(true);
  expect(clip?.partial).toBe(false);
});

test("reorders photos by drag and drop", async ({ page }) => {
  await uploadPhoto(page);
  await page.locator("#picker").setInputFiles(await jpegInput("extra.jpg"));
  await expect(page.locator(".thumb[data-photo-id]")).toHaveCount(2, { timeout: 20_000 });
  await expect(page.locator("#thumbs img").nth(0)).toHaveAttribute("alt", "photo.jpg");
  await expect(page.locator("#thumbs img").nth(1)).toHaveAttribute("alt", "extra.jpg");

  const first = page.locator(".thumb[data-photo-id]").nth(0);
  const second = page.locator(".thumb[data-photo-id]").nth(1);
  await first.scrollIntoViewIfNeeded();
  const from = await first.boundingBox();
  const to = await second.boundingBox();
  expect(from && to).toBeTruthy();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + to!.width * 0.82, to!.y + to!.height / 2, { steps: 16 });
  await page.mouse.up();

  await expect(page.locator("#thumbs img").nth(0)).toHaveAttribute("alt", "extra.jpg");
  await expect(page.locator("#thumbs img").nth(1)).toHaveAttribute("alt", "photo.jpg");
  await expect(page.locator(".thumb").nth(0).locator(".thumb-index")).toHaveText(
    playbackPositions(0, 2).map(String),
  );
  await expect(page.locator(".thumb").nth(1).locator(".thumb-index")).toHaveText(
    playbackPositions(1, 2).map(String),
  );

  // Narrow screens use a swipeable strip. With space next to the movie, rows scroll vertically instead.
  const side = !(await page.locator("#sheetHandle").isVisible());
  const thumbsStyle = await page.locator("#thumbs").evaluate((el) => {
    const style = getComputedStyle(el);
    return { layout: style.display, wrap: style.flexWrap, overflowX: style.overflowX };
  });
  if (side) expect(thumbsStyle.layout).toBe("grid");
  else {
    expect(thumbsStyle.wrap).toBe("nowrap");
    expect(thumbsStyle.overflowX).toBe("auto");
  }
  await expect(page.locator(".thumb").first()).toHaveCSS("touch-action", side ? "pan-y" : "pan-x");
});

test("a touch swipe does not reorder photos without a long press", async ({ page }) => {
  await uploadPhoto(page);
  await page.locator("#picker").setInputFiles(await jpegInput("extra.jpg"));
  await expect(page.locator(".thumb[data-photo-id]")).toHaveCount(2, { timeout: 20_000 });
  await expect(page.locator("#thumbs img").nth(0)).toHaveAttribute("alt", "photo.jpg");
  await expect(page.locator("#thumbs img").nth(1)).toHaveAttribute("alt", "extra.jpg");

  await page.evaluate(() => {
    const first = document.querySelector<HTMLElement>(".thumb[data-photo-id]");
    const thumbs = document.querySelector("#thumbs");
    if (!first || !thumbs) throw new Error("missing thumbs");
    const start = first.getBoundingClientRect();
    const fire = (type: string, x: number, buttons: number) => {
      const target = type === "pointermove" ? thumbs : first;
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: "touch",
          button: 0,
          buttons,
          clientX: x,
          clientY: start.top + 10,
        }),
      );
    };
    fire("pointerdown", start.left + 8, 1);
    fire("pointermove", start.left + 90, 1);
    fire("pointerup", start.left + 90, 0);
  });

  await expect(page.locator("#thumbs img").nth(0)).toHaveAttribute("alt", "photo.jpg");
  await expect(page.locator("#thumbs img").nth(1)).toHaveAttribute("alt", "extra.jpg");
});

// A filename alone does not prove that the saved file contains a usable video track.
async function expectVideoDownload(download: Download, width: number, height: number) {
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(await readFile(await download.path())) });
  try {
    const track = await input.getPrimaryVideoTrack();
    expect(track).not.toBeNull();
    expect(await track!.getDisplayWidth()).toBe(width);
    expect(await track!.getDisplayHeight()).toBe(height);
    expect(await track!.computeDuration()).toBeCloseTo(0.5, 1);
  } finally {
    input.dispose();
  }
}

test("saves a short clip when an encoder plan exists, and explains when it does not", async ({ page }) => {
  await disableFileSharing(page);
  await uploadPhoto(page);
  const exportDialog = page.locator("#exportPanel");
  await expect(exportDialog).toBeHidden();
  await expect(page.locator("#exportTitle")).toHaveText("動画を生成中");
  await expect(page.locator("#cancelExportBtn")).toHaveText("キャンセル");
  await expectVisibleText(
    page.locator("#exportKeepOpen"),
    "端末上で動画を生成します。数十秒かかることがあります。",
  );
  await expect(page.locator("#exportProgress")).toHaveAttribute("max", "100");
  await expect(page.locator("#exportProgressLabel")).toHaveText("0%");

  // VideoEncoder があっても pickOfflinePlan が null なら未対応（WebKit でよくある）。
  let autoDownloaded = false;
  page.on("download", () => {
    autoDownloaded = true;
  });
  await page.locator("#saveBtn").click();
  const outcome = await waitForExportOutcome(page);
  expect(autoDownloaded).toBe(false);
  if (outcome === "ready") {
    await expect(exportDialog).toBeVisible();
    await expect(page.locator("#exportStatus")).toBeHidden();
    await expect(page.locator("#exportStatus")).toHaveText("");
    await expect(page.locator("#exportProgressLabel")).toHaveText("100%");
    await expect(page.locator("#downloadExportBtn")).toBeVisible();
    await expect(page.locator("#cancelExportBtn")).toBeHidden();
    const downloadPromise = page.waitForEvent("download", { timeout: 10_000 });
    await page.locator("#downloadExportBtn").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^anone-jump-9x16-blur-weak-auto\.(mp4|webm)$/);
    await expectVideoDownload(download, 1080, 1920);
    await expect(page.locator("#exportStatus")).toHaveText("");
    await expect(page.locator("#saveFeedback")).toBeHidden();
    await page.locator("#closeExportBtn").click();
    await expect(exportDialog).toBeHidden();
    await expect(exportDialog).not.toHaveAttribute("data-open");
    await expect(page.locator("#saveBtn")).toBeFocused();
    return;
  }
  await expect(exportDialog).toBeHidden();
  await expect(page.locator("#saveFeedback")).toContainText(UNSUPPORTED_EXPORT_MESSAGE);
});

test("download opens a file share sheet when the browser can share files", async ({ page }) => {
  await page.addInitScript(() => {
    const calls: { text?: string; name?: string; type?: string; size?: number; keys: string[] }[] = [];
    Object.assign(window, { __fileShareCalls: calls });
    let releaseShare: () => void = () => {};
    Object.assign(window, {
      __releaseFileShare: () => {
        releaseShare();
      },
    });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data: ShareData) => {
        const pending = new Promise<void>((resolve) => {
          releaseShare = resolve;
        });
        const file = data.files?.[0];
        calls.push({
          text: data.text,
          name: file?.name,
          type: file?.type,
          size: file?.size,
          keys: Object.keys(data),
        });
        await pending;
      },
    });
    Object.defineProperty(navigator, "canShare", {
      configurable: true,
      value: (data: ShareData) => Boolean(data.files?.length),
    });
  });
  await page.goto("/");
  await waitForAppReady(page);
  await uploadPhoto(page);
  await expect(page.locator("#shareExportBtn")).toHaveCount(0);
  await expect(page.locator("#downloadExportBtn")).toBeHidden();

  let downloaded = false;
  page.on("download", () => {
    downloaded = true;
  });
  await page.locator("#saveBtn").click();
  const outcome = await waitForExportOutcome(page);
  expect(downloaded).toBe(false);
  if (outcome !== "ready") {
    await expect(page.locator("#exportPanel")).toBeHidden();
    await expect(page.locator("#saveFeedback")).toContainText(UNSUPPORTED_EXPORT_MESSAGE);
    return;
  }

  await expect(page.locator("#exportPanel")).toBeVisible();
  await expect(page.locator("#downloadExportBtn")).toBeVisible();
  await expect(page.locator("#downloadExportBtn")).toHaveText("ダウンロード");
  await expect(page.locator("#exportStatus")).toBeHidden();
  await expect(page.locator("#exportStatus")).toHaveText("");
  expect(
    await page.evaluate(() => (window as unknown as { __fileShareCalls: unknown[] }).__fileShareCalls.length),
  ).toBe(0);

  await page.locator("#downloadExportBtn").click();
  await expect
    .poll(async () =>
      page.evaluate(() => (window as unknown as { __fileShareCalls: unknown[] }).__fileShareCalls.length),
    )
    .toBe(1);
  await expect(page.locator("#exportStatus")).toBeHidden();
  await expect(page.locator("#exportStatus")).toHaveText("");
  await expect(page.locator("#saveFeedback")).toBeHidden();
  await page.evaluate(() => (window as unknown as { __releaseFileShare: () => void }).__releaseFileShare());
  expect(downloaded).toBe(false);
  const payload = await page.evaluate(
    () =>
      (
        window as unknown as {
          __fileShareCalls: { text?: string; name?: string; type?: string; size?: number; keys: string[] }[];
        }
      ).__fileShareCalls[0],
  );
  expect(payload?.name).toMatch(/^anone-jump-9x16-blur-weak-auto\.(mp4|webm)$/);
  expect(payload?.type).toMatch(/^video\/(mp4|webm)$/);
  expect(payload?.size ?? 0).toBeGreaterThan(0);
  expect(payload?.text).toBe(SHARE_TEXT);
  expect(payload?.keys).not.toContain("url");
  expect(payload?.keys).not.toContain("title");
  await expect(page.locator("#exportStatus")).toBeHidden();
  await expect(page.locator("#exportStatus")).toHaveText("");
  await expect(page.locator("#saveFeedback")).toBeHidden();
  await expect(page.locator("#exportPanel")).toBeVisible();
});

test("cancelling the share sheet stays on the export dialog", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async () => {
        throw Object.assign(new Error("share canceled"), { name: "AbortError" });
      },
    });
    Object.defineProperty(navigator, "canShare", {
      configurable: true,
      value: (data: ShareData) => Boolean(data.files?.length),
    });
  });
  await page.goto("/");
  await waitForAppReady(page);
  await uploadPhoto(page);
  let downloaded = false;
  page.on("download", () => {
    downloaded = true;
  });
  await page.locator("#saveBtn").click();
  const outcome = await waitForExportOutcome(page);
  if (outcome !== "ready") return;
  expect(downloaded).toBe(false);
  await page.locator("#downloadExportBtn").click();
  await expect(page.locator("#exportStatus")).toBeHidden();
  await expect(page.locator("#exportStatus")).toHaveText("");
  await expect(page.locator("#saveFeedback")).toBeHidden();
  await expect(page.locator("#saveFeedback")).not.toContainText("共有をやめました");
  expect(downloaded).toBe(false);
  await expect(page.locator("#exportPanel")).toBeVisible();
  await expect(page.locator("#downloadExportBtn")).toBeEnabled();
});

test("opens the official embed on scroll and links to hashtag search", async ({ page }) => {
  await expect(page.locator("#reactionsTitle")).toBeVisible();
  await expect(page.locator("#officialMvTitle")).toHaveText("「あのね」MV");
  await expect(page.locator("#makerView .loop-link")).toHaveAttribute(
    "href",
    "https://www.youtube.com/watch?v=M-IayQIR0XA&t=63s",
  );
  await page.locator("#officialMv").scrollIntoViewIfNeeded();
  await expect(page.locator("#officialMvEmbed")).toHaveAttribute(
    "src",
    "https://www.youtube-nocookie.com/embed/M-IayQIR0XA",
  );
  await expect(page.locator("#officialMvEmbed")).toHaveAttribute(
    "title",
    "「あのね」の公式ミュージックビデオ",
  );
  await expect(page.locator("#officialMvEmbed")).toHaveAttribute("loading", "lazy");

  const toCommunity = page.locator("#toCommunity");
  await expect(toCommunity).toHaveText("みんなの #あのねジャンプ を見る");
  await expect(toCommunity).toHaveAttribute("href", MORE_JUMPS_HREF);
  await expect(toCommunity).toHaveAttribute("target", "_blank");
  await expect(toCommunity).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.locator("#reactionsEmbed")).toBeAttached();
});

test("opens retired community URLs on the locale top page", async ({ page }) => {
  const cases = [
    ["/community", "/"],
    ["/community/", "/"],
    ["/ja/community", "/"],
    ["/en/community", "/en"],
    ["/ko/community/", "/ko"],
    ["/zh/community", "/zh"],
  ] as const;
  for (const [from, expected] of cases) {
    await page.goto(from);
    await expect.poll(() => new URL(page.url()).pathname.replace(/\/$/, "") || "/").toBe(expected);
    await waitForAppReady(page);
    await expect(page.locator("#makerView")).toBeVisible();
    await expect(page.locator("#communityView")).toHaveCount(0);
    await expect(page.locator("#toCommunity")).toHaveAttribute("href", MORE_JUMPS_HREF);
    await expect(page.locator("#toCommunity")).toHaveAttribute("target", "_blank");
  }
});

test("drops a leftover #community hash back on the maker", async ({ page }) => {
  await page.goto("/#community");
  await waitForAppReady(page);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("#makerView")).toBeVisible();
  await expect(page.locator("#toCommunity")).toHaveAttribute("href", MORE_JUMPS_HREF);
  await expect(page.locator("#toCommunity")).toHaveAttribute("target", "_blank");
});

async function uploadPhoto(page: Page, file: string | Awaited<ReturnType<typeof jpegInput>> = PHOTO_FILE.path): Promise<void> {
  await openStudio(page);
  await page.locator("#picker").setInputFiles(file);
  await expect(page.locator("#thumbs img")).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator("#previewSeek")).toBeEnabled({ timeout: 20_000 });
  await expect(page.locator("#previewTransport")).toBeVisible();
}

async function showPreviewChrome(page: Page): Promise<void> {
  if (await page.locator("#previewTransport").isHidden()) {
    await page.locator("#stage").click();
  }
  await expect(page.locator("#previewTransport")).toBeVisible();
}

async function settlePreviewPlayback(page: Page): Promise<void> {
  await expect(page.locator("#stage canvas.stage-canvas")).toBeVisible();
  if ((await page.locator("#previewFeedback").textContent())?.includes("再生できませんでした")) {
    await showPreviewChrome(page);
    await page.locator("#muteBtn").click();
    await page.locator("#previewToggle").click();
  }
  await expect(page.locator("#stage canvas.stage-canvas")).toBeVisible();
}

async function waitForExportOutcome(page: Page, locale: Locale = "ja"): Promise<"ready" | "unsupported"> {
  let outcome: "ready" | "unsupported" | "" = "";
  await expect
    .poll(
      async () => {
        if (await page.locator("#downloadExportBtn").isVisible()) {
          outcome = "ready";
          return outcome;
        }
        const feedback = stripZwsp((await page.locator("#saveFeedback").textContent()) ?? "").trim();
        if (feedback.includes(t(locale, "errorUnsupportedExport"))) {
          outcome = "unsupported";
          return outcome;
        }
        return "";
      },
      { timeout: 45_000 },
    )
    .not.toBe("");
  // エンコード可能な Chromium で未対応扱いになったら、保存・共有の回帰として検出する。
  if (test.info().project.name === "chromium") expect(outcome).toBe("ready");
  if (outcome === "") throw new Error("export outcome was empty");
  return outcome;
}

for (const locale of ["ja", "en"] as const) {
  test(`${locale}: combines automatic color, light and blur at 375px and names the saved clip`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    // A single cut keeps transition effects out of the photo/filter comparison.
    await page.route("**/official-assets/template/landscape-cuts.json", (route) => route.fulfill({
      json: { duration: 0.5, fps: 30, slots: [0] },
    }));
    await page.goto(locale === "ja" ? "/make" : "/en/make");
    await waitForAppReady(page);
    // Stripes make both the photo layer and changes in blur observable.
    const photo = await page.evaluate(() => {
      const image = document.createElement("canvas");
      image.width = 96;
      image.height = 64;
      const ctx = image.getContext("2d")!;
      ctx.fillStyle = "rgb(204, 84, 49)";
      ctx.fillRect(0, 0, image.width, image.height);
      ctx.fillStyle = "#f0dca0";
      for (let x = 0; x < image.width; x += 16) ctx.fillRect(x, 0, 8, image.height);
      return image.toDataURL("image/png").split(",")[1]!;
    });
    await uploadPhoto(page, { name: "striped-photo.png", mimeType: "image/png", buffer: Buffer.from(photo, "base64") });
    await expect(page.locator("#saveBtn")).toBeEnabled();
    await expect(page.locator("#filterLabel")).toHaveText(locale === "ja" ? "ぼかし" : "Blur");
    // The canvas renderer must have the local credit face even with external fonts blocked.
    expect(await page.evaluate(() => Array.from(document.fonts).some(face =>
      face.family === "AnoneCredit" && face.status === "loaded",
    ))).toBe(true);
    await page.locator("#studioTab-look").click();
    const colorLabel = locale === "ja" ? "カラー調整" : "Color adjustment";
    const color = page.getByRole("radiogroup", { name: colorLabel, exact: true });
    await expect(page.locator("#color_filterLabel")).toHaveText(colorLabel);
    await expect(color.getByRole("radio")).toHaveCount(2);
    await expect(color.getByRole("radio", { name: locale === "ja" ? "自動" : "Auto", exact: true })).toBeChecked();
    await expect(color.getByRole("radio", { name: locale === "ja" ? "オフ" : "Off", exact: true })).not.toBeChecked();
    if (locale === "ja") {
      const lines = await page.locator("#color_filterLabel").evaluate(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      });
      expect(lines).toBe(1);
    }
    await expect(page.locator('input[name="filter"][value="blur-weak"]')).toBeChecked();
    await expect(page.locator('input[name="color_filter"][value="auto"]')).toBeChecked();
    await expect(page.locator('input[name="light"][value="on"]')).toBeChecked();
    // Isolate each change from the recommended look and the cut pulse.
    await chooseOption(page, "swap", "zoom");
    await chooseOption(page, "light", "off");
    await chooseOption(page, "filter", "none");
    await chooseOption(page, "color_filter", "none");
    await expect(page.locator('input[name="filter"][value="none"]')).toBeChecked();
    await expect(page.locator('input[name="color_filter"][value="none"]')).toBeChecked();
    const canvas = page.locator("canvas.stage-canvas");
    // Sample photo detail through the fixture's static green bar. Its moving
    // horizontal band lies outside this rectangle: pausing the media clock does
    // not guarantee the decoder's last frame was already copied to the canvas.
    // Whole-canvas PNG equality can therefore fail on a later filter repaint.
    const photoPixels = () => canvas.evaluate((el: HTMLCanvasElement) => Array.from(
      el.getContext("2d")!.getImageData(
        Math.floor(el.width * 0.65), Math.floor(el.height * 0.25), Math.floor(el.width * 0.07), 1,
      ).data,
    ));
    // The initial WebKit canvas can still be black. Wait for photo detail.
    await page.locator("#previewToggle").click();
    await expect(page.locator("#stage")).toHaveAttribute("aria-pressed", "true");
    const expectPhotoDrawn = async () => {
      await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => {
        // This rectangle is inside the fixture video's solid green bar. Only
        // the striped photo underneath can add horizontal contrast here, even
        // with the character keyer's partial alpha.
        const { data } = el.getContext("2d")!.getImageData(
          Math.floor(el.width * 0.65), Math.floor(el.height * 0.25), Math.floor(el.width * 0.07), 1,
        );
        let min = 255;
        let max = 0;
        for (let i = 0; i < data.length; i += 4) {
          min = Math.min(min, data[i]!);
          max = Math.max(max, data[i]!);
        }
        return max - min;
      })).toBeGreaterThan(5);
    };
    await expectPhotoDrawn();
    await showPreviewChrome(page);
    await page.locator("#previewToggle").click();
    await expect(page.locator("#stage")).toHaveAttribute("aria-pressed", "false");
    await expectPhotoDrawn();
    const video = page.locator("video.offscreen-video");
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.paused && !el.seeking)).toBe(true);
    const pausedTime = await video.evaluate((el: HTMLVideoElement) => el.currentTime);
    const original = await photoPixels();

    await expect(page.locator('.studio-options input[name="color_filter"]')).toHaveCount(2);
    expect(await page.locator('input[name="color_filter"]').evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value),
    )).toEqual(["auto", "none"]);
    await openEditorTab(page, "look");
    await page.locator('label:has(input[name="color_filter"][value="auto"])').click();
    await expect.poll(photoPixels).not.toEqual(original);
    const graded = await photoPixels();
    await chooseOption(page, "light", "on");
    await expect.poll(photoPixels).not.toEqual(graded);
    await expect(page.locator('input[name="color_filter"][value="auto"]')).toBeChecked();
    await chooseOption(page, "light", "off");
    await expect.poll(photoPixels).toEqual(graded);
    await page.locator('label:has(input[name="color_filter"][value="none"])').click();
    await expect.poll(photoPixels).toEqual(original);
    await page.locator('label:has(input[name="color_filter"][value="auto"])').click();
    await expect.poll(photoPixels).toEqual(graded);

    await page.locator('label:has(input[name="filter"][value="blur-weak"])').click();
    await expect.poll(photoPixels).not.toEqual(graded);
    await page.locator('label:has(input[name="filter"][value="none"])').click();
    await expect.poll(photoPixels).toEqual(graded);
    await page.locator('label:has(input[name="filter"][value="blur-weak"])').click();
    await expect.poll(photoPixels).not.toEqual(graded);
    expect(await video.evaluate((el: HTMLVideoElement) => ({ time: el.currentTime, paused: el.paused, seeking: el.seeking })))
      .toEqual({ time: pausedTime, paused: true, seeking: false });

    // 縦（既定）→ 横 → 縦 → 横。切り替えてもフィルターは残り、横で書き出す。
    await chooseOption(page, "aspect", "landscape");
    await expect(page.locator("#stage")).toHaveAttribute("data-aspect", "landscape");
    await page.locator('label:has(input[name="aspect"][value="portrait"])').click();
    await expect(page.locator("#stage")).toHaveAttribute("data-aspect", "portrait");
    await page.locator('label:has(input[name="aspect"][value="landscape"])').click();
    await expect(page.locator("#stage")).toHaveAttribute("data-aspect", "landscape");
    await expect(page.locator('input[name="filter"][value="blur-weak"]')).toBeChecked();
    await expect(page.locator('input[name="color_filter"][value="auto"]')).toBeChecked();
    await disableFileSharing(page);
    await page.locator("#saveBtn").click();
    const outcome = await waitForExportOutcome(page, locale);
    if (outcome === "unsupported") {
      await expect(page.locator("#exportPanel")).toBeHidden();
      await expect(page.locator("#saveFeedback")).toBeVisible();
      await expectVisibleText(page.locator("#saveFeedback"), t(locale, "errorUnsupportedExport"));
      return;
    }
    await expect(page.locator("#exportPanel")).toHaveAttribute("data-export-phase", "done");
    const download = page.waitForEvent("download");
    await page.locator("#downloadExportBtn").click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^anone-zoom-16x9-blur-weak-auto\.(mp4|webm)$/);
    await expectVideoDownload(file, 1920, 1080);
  });
}
