import { expect, test, type Page } from "@playwright/test";
import { blockAnalytics, chooseOption, PHOTO_FILE, stubShortTemplate, waitForAppReady } from "./helpers.ts";

async function edit(page: Page, path = "/make/") {
  await blockAnalytics(page);
  await stubShortTemplate(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(path);
  await waitForAppReady(page);
  await page.locator("#picker").setInputFiles(PHOTO_FILE.path);
  await expect(page.locator("#thumbs img")).toBeVisible();
  await expect(page.locator("#previewSeek")).toBeEnabled();
}

// 枠の中で最大でも、枠そのものが小さい退行は見逃す。実際の映像の長辺を画面に対して測る。
test("rotating a phone or tablet leaves room for the movie with the editor open", async ({ page }) => {
  await edit(page);
  for (const [width, height] of [[320, 568], [375, 667], [390, 844], [744, 1133], [1024, 1366]] as const) {
    for (const wide of [false, true]) {
      const viewport = wide ? { width: height, height: width } : { width, height };
      await page.setViewportSize(viewport);
      await expect(page.locator("#studioSheetBody")).not.toHaveAttribute("inert");
      for (const aspect of ["portrait", "landscape"] as const) {
        await chooseOption(page, "aspect", aspect);
        await expect(page.locator("#stage")).toHaveAttribute("data-aspect", aspect);
        const side = wide || (width >= 744 && aspect === "portrait");
        await expect(page.locator("#sheetHandle")).toBeVisible({ visible: !side });
        const { canvas, sheet, controls } = await page.evaluate(() => ({
          controls: document.querySelector("#previewTransport")!.getBoundingClientRect().toJSON() as DOMRect,
          canvas: document.querySelector(".stage-canvas")!.getBoundingClientRect().toJSON() as DOMRect,
          sheet: document.querySelector(".studio-sheet")!.getBoundingClientRect().toJSON() as DOMRect,
        }));
        const name = `${viewport.width}x${viewport.height} ${aspect}`;
        if (aspect === "portrait") {
          // 編集中も高さを活用する。スマホでは横幅いっぱい、タブレットではツールと横並び。
          expect(canvas.height, name).toBeGreaterThanOrEqual(viewport.height * (side ? 0.7 : 0.75));
          if (!side) {
            const fitted = Math.min(viewport.width - 16, (viewport.height - 128) * 9 / 16);
            expect(canvas.width, name).toBeGreaterThanOrEqual(fitted - 1);
          }
        } else {
          // 横動画は左右に小さな余白だけ。横持ちは設定パネルを除いた幅と高さの狭い方で決まる。
          const available = wide ? Math.min(sheet.left, (viewport.height - 80) * 16 / 9) : viewport.width;
          expect(canvas.width, name).toBeGreaterThanOrEqual(available - 32);
        }
        const overlay = !side && aspect === "portrait";
        if (overlay) {
          // 空だけが見え、ジャンプする顔が操作で隠れる配置に戻さない。
          expect(canvas.bottom).toBeGreaterThan(sheet.top);
          expect(sheet.top - canvas.top, name).toBeGreaterThan(canvas.height * 0.7);
          expect(controls.bottom - canvas.top, name).toBeLessThan(canvas.height * 0.4);
        } else {
          expect(side ? sheet.left - canvas.right : sheet.top - canvas.bottom, name).toBeGreaterThanOrEqual(-0.5);
        }
        if (!side) expect(controls.bottom, name).toBeLessThanOrEqual(sheet.top + 0.5);
      }
    }
  }
});

test("compact controls remain separate and reachable with enlarged text", async ({ page }) => {
  await edit(page, "/en/make/");
  for (const { fontSize, side = false, ...viewport } of [
    { width: 320, height: 568, fontSize: 160 },
    { width: 568, height: 320, fontSize: 160, side: true },
    { width: 375, height: 480, fontSize: 200 },
    { width: 320, height: 448, fontSize: 200 },
    { width: 414, height: 480, fontSize: 200 },
    { width: 320, height: 360, fontSize: 200 },
    { width: 420, height: 320, fontSize: 100 },
  ]) {
    await page.setViewportSize(viewport);
    await page.addStyleTag({ content: `html { font-size: ${fontSize}% !important; }` });
    // フォント環境に依存せず、低い画面で英語のヒントが折り返す場合も調べる。
    if (viewport.width === 414) await page.addStyleTag({ content: ".sheet-hint { letter-spacing: 0.12em; }" });
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator("#sheetHandle")).toBeVisible({ visible: !side });
    for (const aspect of ["portrait", "landscape"] as const) {
      await chooseOption(page, "aspect", aspect);
      await expect(page.locator("#stage")).toHaveAttribute("data-aspect", aspect);
      const problems = await page.evaluate(({ aspect, side }) => {
        const issues: string[] = [];
        const controls = document.querySelectorAll(
          ".studio-back, #saveBtn, .aspect-switch label, #previewToggle, #previewSeek, #muteBtn, .sheet-tab, .thumb-remove",
        );
        for (const el of controls) {
          const { left, top, width, height } = el.getBoundingClientRect();
          if (Math.min(width, height) < 43.5) issues.push(`${el.id || el.className || el.localName} too small`);
          if (!el.contains(document.elementFromPoint(left + width / 2, top + height / 2))) {
            issues.push(`${el.id || el.className || el.localName} unreachable`);
          }
          if (el.scrollWidth > el.clientWidth + 1) issues.push(`${el.id || el.className || el.localName} text clipped`);
        }
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        if (box("#previewToggle").top < box("#stage").top) issues.push("play clipped");
        const play = box("#previewToggle");
        const seek = box("#previewSeek");
        if (play.bottom > seek.top && seek.bottom > play.top && play.right > seek.left && seek.right > play.left) {
          issues.push("play overlaps seek");
        }
        const sheet = box(".studio-sheet");
        if (!side && Math.max(play.bottom, box("#previewTransport").bottom) > sheet.top + 0.5) {
          issues.push("panel covers playback");
        }
        if (box(".sheet-panels").height < 44) issues.push("options too short");
        if (box("#previewSeek").right >= box("#muteBtn").left) issues.push("seek and mute need separate space");
        const canvas = box(".stage-canvas");
        const stage = box("#stage");
        const ratio = aspect === "landscape" ? 16 / 9 : 9 / 16;
        if (Math.abs(canvas.width - canvas.height * ratio) > 1 || Math.abs(canvas.height - stage.height) > 1) {
          issues.push("movie distorted or clipped");
        }
        if (box(".studio-back").right > box(".aspect-switch").left || box(".aspect-switch").right > box("#saveBtn").left) {
          issues.push("toolbar overlaps");
        }
        if (document.documentElement.scrollHeight > innerHeight) issues.push("page scrolls");
        return issues;
      }, { aspect, side });
      expect(problems, `${viewport.width}x${viewport.height} ${aspect}`).toEqual([]);
    }
  }
});

test("options fit together on a phone and stay reachable when space is tight", async ({ page }) => {
  await edit(page);
  await page.setViewportSize({ width: 375, height: 480 });
  await expect(page.locator("#thumbs img")).toBeInViewport({ ratio: 1 });
  const panels = page.locator(".sheet-panels");
  for (const height of [844, 664]) { // full screen and with Safari's bars
    await page.setViewportSize({ width: 390, height });
    for (const tab of ["motion", "look"]) {
      await page.locator(`#studioTab-${tab}`).click();
      expect(await panels.evaluate((el) => el.scrollHeight - el.clientHeight), `${height} ${tab}`).toBeLessThanOrEqual(1);
    }
  }

  await page.setViewportSize({ width: 320, height: 568 });
  await page.addStyleTag({ content: "html { font-size: 160% !important; }" });
  const row = page.getByRole("tabpanel").getByRole("radiogroup").last();
  const choice = row.locator("label").last();
  await choice.click();
  await expect(choice.locator("input")).toBeChecked();
  await expect(choice).toBeInViewport({ ratio: 1 });
  expect(await panels.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

async function importJump(page: Page, slots: number[]) {
  await blockAnalytics(page);
  await stubShortTemplate(page, { seekable: true });
  // Keep a complete jump in the short WebM fixture.
  await page.route("**/official-assets/template/landscape-cuts.json", (route) => route.fulfill({
    json: { duration: 0.5, fps: 30, slots, jumpSlots: [0, 0.45] },
  }));
  await page.goto("/make/");
  await waitForAppReady(page);
  await page.locator("#picker").setInputFiles(PHOTO_FILE.path);
}

test("mismatched jump slots never seek the opening pose into the next cut", async ({ page }) => {
  await importJump(page, [0, 0.2, 0.4]);
  await expect(page.locator("#previewToggle")).toBeEnabled();
  await expect(page.locator("#picker")).toBeEnabled();
  await expect(page.locator("video.offscreen-video")).toHaveJSProperty("currentTime", 0);
});

test("a manual seek wins while the next preview loop reloads", async ({ page }) => {
  await importJump(page, [0, 0.45]);
  const video = page.locator("video.offscreen-video");
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) =>
    v.paused && !v.seeking && Math.floor(v.currentTime * 30),
  )).toBe(7);
  // 1 周目の終了後、再読み込みが終わる直前にシークする。実行速度に依存させない。
  await video.evaluate((v: HTMLVideoElement) => {
    v.addEventListener("loadedmetadata", () => {
      const seek = document.querySelector<HTMLInputElement>("#previewSeek")!;
      seek.value = "0.12";
      seek.dispatchEvent(new Event("input", { bubbles: true }));
      seek.dispatchEvent(new Event("change", { bubbles: true }));
    }, { once: true });
    v.addEventListener("loadeddata", () => { v.dataset.reloaded = "1"; }, { once: true });
  });
  await page.locator("#previewToggle").click();
  await expect(video).toHaveAttribute("data-reloaded", "1");
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) =>
    v.paused && !v.seeking && v.currentTime,
  ), { timeout: 5000 }).toBeCloseTo(.12, 2);
  await expect(page.locator("#previewSeek")).toHaveValue("0.12");
  await expect(page.locator("#stage")).toHaveAttribute("aria-pressed", "false");
});

test("shows the unflashed apex on import but plays from zero, respecting a manual seek", async ({ page }) => {
  await importJump(page, [0, 0.45]);
  const video = page.locator("video.offscreen-video");
  const toggle = page.locator("#previewToggle");
  await expect(toggle).toBeEnabled();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) =>
    v.paused && !v.seeking && Math.floor(v.currentTime * 30),
  ), { timeout: 5000 }).toBe(7);
  await chooseOption(page, "aspect", "landscape");
  // Observe the exact play request rather than racing the media clock after a click.
  await video.evaluate((v: HTMLVideoElement) => {
    const play = v.play.bind(v);
    v.addEventListener("playing", () => {
      v.dataset.canPause = String(!document.querySelector<HTMLButtonElement>("#previewToggle")!.disabled);
    }, { once: true });
    v.play = () => {
      v.dataset.requested ??= String(v.currentTime);
      return play();
    };
  });
  await toggle.click();
  await expect(video).toHaveAttribute("data-requested", "0");
  await expect(video).toHaveAttribute("data-can-pause", "true", { timeout: 3000 });
  await expect(toggle).toBeEnabled({ timeout: 2000 });
  await expect(page.locator("#saveBtn")).toBeEnabled({ timeout: 2000 });
  await expect(page.locator("#stage")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#previewSeek").evaluate((el: HTMLInputElement) => {
    el.value = "0.12";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused && !v.seeking && v.currentTime)).toBeCloseTo(.12, 2);
  await expect(page.locator("#stage")).toHaveAttribute("aria-pressed", "false");
  await video.evaluate((v: HTMLVideoElement) => { delete v.dataset.requested; });
  await toggle.click();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => Number(v.dataset.requested))).toBeCloseTo(.12, 2);
});
