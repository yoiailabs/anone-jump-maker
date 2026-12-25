import { expect, test, type Page, type Locator } from "@playwright/test";
import {
  blockAnalytics,
  chooseOption,
  openEditorTab,
  PHOTO_FILE,
  stubShortTemplate,
  waitForAppReady,
  type EditorTab,
} from "./helpers.ts";
import { inspectOptions } from "./options-layout.js";

const lastColorSelector = 'input[name="color_filter"][value="none"]';
const filterFrame = '.studio-option-row:has(input[name="color_filter"]) .option-scroll-frame';

// 編集シートのタブごとの radio 行。向き（aspect）はシートの外、上部のツールバーにある。
const TAB_ROWS: Record<EditorTab, string[]> = {
  photos: [],
  motion: ["swap", "character"],
  look: ["color_filter", "light", "filter"],
};

async function expectRevealed(input: Locator) {
  await expect.poll(() => input.evaluate((node) => {
    const box = node.closest("label")!.getBoundingClientRect();
    const viewport = node.closest(".option-scroll")!.getBoundingClientRect();
    return box.left >= viewport.left - 0.5 && box.right <= viewport.right + 0.5;
  })).toBe(true);
}

/** 写真を 1 枚選んで編集シートを出す。オプションは写真を選んだあとに触る。 */
async function openEditor(page: Page) {
  await page.locator("#picker").setInputFiles(PHOTO_FILE.path);
  await expect(page.locator("#thumbs img")).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator("#studioView")).toHaveAttribute("data-phase", "edit");
}

// Short labels normally fit. Force only the color row to overflow to exercise
// native keyboard navigation, clipped labels and both edge fades independently.
const enlargedLayout = `
  html { font-size: 130% !important; }
  #studioView ${filterFrame} .option-scroll { max-width: 9rem; }
  #studioView ${filterFrame} label { min-width: 6rem; }
`;

async function openEnlarged(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/make");
  await waitForAppReady(page);
  await page.addStyleTag({ content: enlargedLayout });
  await page.evaluate(() => document.fonts.ready);
  await openEditor(page);
  await openEditorTab(page, "look");
  await expect.poll(() => page.locator(filterFrame).getAttribute("data-fade-end")).toBe("true");
}

test.beforeEach(async ({ page }) => {
  await blockAnalytics(page);
  await stubShortTemplate(page);
});

// 全言語の狭幅・拡大表示と、横スクロールが不要な広幅を代表点で確認する。
// 390px / 130% のスクロール・フォーカス・復元は下の操作テストで扱う。
const layoutCases = [
  { locale: "ja", width: 320, fontSize: 100 },
  { locale: "ja", width: 320, fontSize: 160 },
  { locale: "en", width: 320, fontSize: 160 },
  { locale: "ko", width: 320, fontSize: 160 },
  { locale: "zh", width: 320, fontSize: 160 },
  { locale: "en", width: 768, fontSize: 100 },
  { locale: "ko", width: 768, fontSize: 130 },
  { locale: "ja", width: 1280, fontSize: 100 },
];

for (const { locale, width, fontSize } of layoutCases) {
  test(`${locale}: editor options remain readable at ${width}px with ${fontSize}% text`, async ({ page }) => {
    await page.setViewportSize({ width, height: width >= 768 ? 800 : 844 });
    await page.goto(locale === "ja" ? "/make" : `/${locale}/make`);
    await waitForAppReady(page);
    await page.addStyleTag({ content: `html { font-size: ${fontSize}% !important; }` });
    await page.evaluate(() => document.fonts.ready);
    // 写真を選ぶ前は選ぶ導線だけ。設定の行もタブも出さない。
    await expect(page.getByRole("radiogroup")).toHaveCount(0);
    await expect(page.getByRole("tab")).toHaveCount(0);
    await openEditor(page);
    await expect(page.getByRole("tab")).toHaveCount(3);
    const sheet = page.locator(".studio-sheet");
    for (const [tab, names] of Object.entries(TAB_ROWS) as [EditorTab, string[]][]) {
      await openEditorTab(page, tab);
      await expect(sheet.getByRole("radiogroup")).toHaveCount(names.length);
      for (const row of await sheet.getByRole("radiogroup").all()) {
        await expect(row).toBeVisible();
        await expect(row).toHaveAccessibleName(await row.locator(".studio-option-label").innerText());
      }
      if (names.length === 0) continue;
      await expect.poll(async () => (await page.evaluate(inspectOptions)).issues).toEqual([]);
      expect((await page.evaluate(inspectOptions)).rows.map((row) => row.name)).toEqual(names);
      if (width >= 768 && fontSize === 100) {
        await expect.poll(async () => (await page.evaluate(inspectOptions)).rows
          .filter((row) => row.scrollWidth > row.clientWidth)).toEqual([]);
        for (const frame of await page.locator(".option-scroll-frame:visible").all()) {
          await expect(frame).toHaveAttribute("data-fade-start", "false");
          await expect(frame).toHaveAttribute("data-fade-end", "false");
        }
      }
    }
    // 広い画面は映像の横に、スマホでは映像に重ねても再生操作は覆わない。
    const { stage, tray, play, transport } = await page.evaluate(() => {
      const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect().toJSON() as DOMRect;
      return { stage: box("#stage"), tray: box(".studio-sheet"), play: box("#previewToggle"), transport: box("#previewTransport") };
    });
    if (width >= 768) expect(stage.right).toBeLessThanOrEqual(tray.left + 0.5);
    else {
      expect(Math.max(play.bottom, transport.bottom)).toBeLessThanOrEqual(tray.top);
      expect(tray.top - stage.top).toBeGreaterThan(stage.height * 0.7);
    }
  });
}

test("only overflowing rows scroll, show edge fades and reveal the selected color option without moving the page", async ({ page }) => {
  await openEnlarged(page);
  const frame = page.locator(filterFrame);
  const scroller = frame.locator(".option-scroll");
  for (const tab of ["photos", "motion"] as const) {
    await openEditorTab(page, tab);
    for (const row of (await page.evaluate(inspectOptions)).rows) {
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    }
  }
  await openEditorTab(page, "look");
  const layout = await page.evaluate(inspectOptions);
  for (const row of layout.rows.filter((row) => row.name !== "color_filter")) {
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
  }
  expect(layout.rows.find((row) => row.name === "color_filter")!.scrollWidth)
    .toBeGreaterThan(layout.rows.find((row) => row.name === "color_filter")!.clientWidth);
  // A subsequent choice is partially visible, so the fade accompanies a hint of its label.
  expect(await scroller.evaluate((element) => [...element.querySelectorAll("label")].some((label) => {
    const a = label.getBoundingClientRect(), b = element.getBoundingClientRect();
    return a.left > b.left && a.left < b.right && a.right > b.right;
  }))).toBe(true);
  await expect(frame).toHaveAttribute("data-fade-start", "false");
  await expect(frame).toHaveAttribute("data-fade-end", "true");
  expect(await frame.evaluate((el) => getComputedStyle(el, "::after").opacity)).toBe("1");
  await scroller.evaluate((el) => { el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2; });
  await expect(frame).toHaveAttribute("data-fade-start", "true");
  await expect(frame).toHaveAttribute("data-fade-end", "true");
  await scroller.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await expect(frame).toHaveAttribute("data-fade-end", "false");
  await page.locator('label:has(input[name="color_filter"][value="none"])').click();
  await expect(page.locator(lastColorSelector)).toBeChecked();
  await expectRevealed(page.locator(lastColorSelector));
  const pageY = await page.evaluate(() => window.scrollY);
  // Programmatic setting uses the same change contract as app integrations.
  await page.locator('input[name="color_filter"][value="auto"]').evaluate((input: HTMLInputElement) => {
    input.checked = true;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(frame).toHaveAttribute("data-fade-start", "false");
  await expect(frame).toHaveAttribute("data-fade-end", "true");
  await page.locator(lastColorSelector).evaluate((input: HTMLInputElement) => {
    input.checked = true;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expectRevealed(page.locator(lastColorSelector));
  await expect(frame).toHaveAttribute("data-fade-start", "true");
  await expect(frame).toHaveAttribute("data-fade-end", "false");
  expect(await page.evaluate(() => window.scrollY)).toBe(pageY);
  expect(await frame.evaluate((el) => getComputedStyle(el, "::before").opacity)).toBe("1");
  expect(await frame.evaluate((el) => getComputedStyle(el, "::after").opacity)).toBe("0");
});

test("native arrow keys move checked focus into view with an unclipped ring and reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openEnlarged(page);
  const inputs = page.locator('input[name="color_filter"]');
  await inputs.first().focus();
  const count = await inputs.count();
  expect(count).toBe(2);
  for (let i = 1; i < count; i++) {
    await page.keyboard.press("ArrowRight");
    await expect(inputs.nth(i)).toBeChecked();
    await expect(inputs.nth(i)).toBeFocused();
    await expectRevealed(inputs.nth(i));
    expect(await inputs.nth(i).evaluate((input) => {
      const style = getComputedStyle(input.closest("label")!);
      return style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0 && parseFloat(style.outlineOffset) < 0;
    })).toBe(true);
  }
  // WebKit stops at the group's end; use native leftward movement rather than
  // imposing Chromium's wraparound behavior on every browser.
  for (let i = count - 2; i >= 0; i--) {
    await page.keyboard.press("ArrowLeft");
    await expect(inputs.nth(i)).toBeChecked();
    await expect(inputs.nth(i)).toBeFocused();
    await expectRevealed(inputs.nth(i));
  }
  await expect(page.locator(`${filterFrame} .option-scroll`)).toHaveCSS("scroll-behavior", "auto");
});

async function selectBeforeBoot(page: Page, name: string, value: string) {
  await page.addInitScript(({ name, value }) => {
    const query = Element.prototype.querySelectorAll;
    Element.prototype.querySelectorAll = function (this: Element, selector: string) {
      const result = query.call(this, selector);
      if (this.id === "app" && selector === `input[name="${name}"]`) {
        this.querySelector<HTMLInputElement>(`${selector}[value="${value}"]`)!.checked = true;
        Element.prototype.querySelectorAll = query;
      }
      return result;
    } as typeof query;
  }, { name, value });
}

test("initial landscape uses the recommended size without a change event", async ({ page }) => {
  await selectBeforeBoot(page, "aspect", "landscape");
  await page.goto("/make");
  await waitForAppReady(page);
  await expect(page.locator("#stage")).toHaveAttribute("data-aspect", "landscape");
  await expect(page.locator('input[name="character"]:checked')).toHaveValue("1.2");
});

test("initial programmatic selection before boot reveals the last color option", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await selectBeforeBoot(page, "color_filter", "none");
  await page.goto("/make");
  await waitForAppReady(page);
  await expect(page.locator(lastColorSelector)).toBeChecked();
  // The selection made while the look tab was hidden is revealed when it opens.
  await openEditor(page);
  await openEditorTab(page, "look");
  await expectRevealed(page.locator(lastColorSelector));
  // Resizing/reflow must keep the selection visible too.
  await page.addStyleTag({ content: enlargedLayout });
  await expectRevealed(page.locator(lastColorSelector));
});

test("back navigation restores landscape, zoom and ungraded color and reveals the restored choice", async ({ page }) => {
  await openEnlarged(page);
  // 配信先で /make から 307 を挟むとブラウザの復元対象から外れる。
  expect(new URL(page.url()).pathname).toBe("/make/");
  // 既定は縦。既定でない横を選び、戻ってきたときに横のままかを見る。
  await chooseOption(page, "aspect", "landscape");
  await chooseOption(page, "swap", "zoom");
  await openEditorTab(page, "look");
  await page.locator(`${filterFrame} .option-scroll`).evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await page.locator('label:has(input[name="color_filter"][value="none"])').click();
  await page.goto("/privacy");
  await page.goBack();
  await waitForAppReady(page);
  await page.addStyleTag({ content: enlargedLayout });
  await expect(page.locator('input[name="aspect"][value="landscape"]')).toBeChecked();
  await expect(page.locator('input[name="swap"][value="zoom"]')).toBeChecked();
  await expect(page.locator(lastColorSelector)).toBeChecked();
  await expect(page.locator("#stage")).toHaveAttribute("data-aspect", "landscape");
  // Photos live only in memory; without the back/forward cache they are picked again.
  if ((await page.locator("#studioView").getAttribute("data-phase")) === "pick") await openEditor(page);
  await openEditorTab(page, "look");
  await expectRevealed(page.locator(lastColorSelector));
  for (const tab of ["motion", "look"] as const) {
    await openEditorTab(page, tab);
    await expect.poll(async () => (await page.evaluate(inspectOptions)).issues).toEqual([]);
  }
  const character = page.locator('input[name="character"]:checked');
  await expect(character).toHaveValue("1.2");
  await chooseOption(page, "aspect", "portrait");
  await expect(character).toHaveValue("1.4");
});

test("starting over clears the manual character size even on a revisited history entry", async ({ page }) => {
  await page.goto("/");
  await waitForAppReady(page);
  await page.locator("#toStudio").click();
  await openEditor(page);
  await chooseOption(page, "character", "standard");
  await page.goBack();
  await expect(page.locator("#makerView")).toBeVisible();
  await page.goForward();
  await expect(page.locator("#studioView")).toBeVisible();
  await page.goto("/privacy");
  await page.goBack();
  await waitForAppReady(page);
  await openEditor(page);
  const character = page.locator('input[name="character"]:checked');
  await expect(character).toHaveValue("1.4");
  await chooseOption(page, "aspect", "landscape");
  await expect(character).toHaveValue("1.2");
});

for (const [aspect, other, nextSize] of [["portrait", "landscape", "1.2"], ["landscape", "portrait", "1.4"]] as const) {
  test(`back navigation restores a manual size only until switching from ${aspect}`, async ({ page }) => {
    await page.goto("/make");
    await waitForAppReady(page);
    await openEditor(page);
    await chooseOption(page, "aspect", aspect);
    await chooseOption(page, "character", "standard");
    await page.goto("/privacy");
    await page.goBack();
    await waitForAppReady(page);
    if ((await page.locator("#studioView").getAttribute("data-phase")) === "pick") await openEditor(page);
    const character = page.locator('input[name="character"]:checked');
    await expect(page.locator("#stage")).toHaveAttribute("data-aspect", aspect);
    await expect(character).toHaveValue("standard");
    await chooseOption(page, "aspect", other);
    await expect(character).toHaveValue(nextSize);
    await page.goto("/privacy");
    await page.goBack();
    await waitForAppReady(page);
    await expect(page.locator("#stage")).toHaveAttribute("data-aspect", other);
    await expect(character).toHaveValue(nextSize);
  });
}
