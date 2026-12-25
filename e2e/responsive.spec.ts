import { expect, test, type Locator } from "@playwright/test";
import { blockAnalytics, jpegInput, stubShortTemplate, waitForAppReady } from "./helpers.ts";

async function bounds(target: Locator) {
  return target.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
}

test("the movie and start action share the first screen, then stack on phones", async ({ page }) => {
  await blockAnalytics(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await waitForAppReady(page);
  await page.evaluate(() => document.fonts.ready);
  const movie = page.locator(".loop-link");
  const start = page.locator("#toStudio");
  for (const viewport of [{ width: 1440, height: 900 }, { width: 744, height: 1133 }]) {
    await page.setViewportSize(viewport);
    await expect(start).toBeInViewport({ ratio: 1 });
    await expect(movie).toBeInViewport({ ratio: 1 });
    const action = await bounds(start);
    const preview = await bounds(movie);
    expect(action.right).toBeLessThan(preview.left);
    expect(preview.width).toBeGreaterThan(viewport.width * 0.38);
    expect((await bounds(page.locator(".link-banners"))).right).toBeLessThan((await bounds(page.locator("#officialMv"))).left);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await bounds(movie)).bottom).toBeLessThan((await bounds(start)).top);
  await expect(start).toBeInViewport({ ratio: 1 });
});

test("the album link fits on the first screen below the maker actions", async ({ page }) => {
  await blockAnalytics(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const path of ["/", "/en/"]) {
    await page.goto(path);
    await waitForAppReady(page);
    await page.evaluate(() => document.fonts.ready);
    // Include the Duo cover, unfolded display and rotated display with Safari controls visible.
    for (const [width, height, logoWidth] of [
      [320, 568, 256], [360, 540, 256], [375, 600, 256], [390, 664, 256], [430, 740, 256], [1280, 640, 400],
      [382, 580, 256], [951, 537, 320], [669, 819, 352],
    ]) {
      await page.setViewportSize({ width, height });
      const logo = await bounds(page.locator("#makerTitle .hero-logo"));
      expect.soft(logo.width, `${path} logo at ${width}×${height}`).toBeCloseTo(logoWidth, 0);
      const album = await bounds(page.locator(".album-news"));
      const community = await bounds(page.locator("#toCommunity"));
      expect.soft(album.bottom, `${path} at ${width}×${height}`).toBeLessThanOrEqual(height);
      expect(album.top).toBeGreaterThan(community.bottom);
      expect((await bounds(page.locator("#toStudio"))).height).toBeGreaterThanOrEqual(44);
    }
  }
});

test("both ways to pick photos fit without scrolling on a laptop and tablet", async ({ page }) => {
  await blockAnalytics(page);
  await page.goto("/make/");
  await waitForAppReady(page);
  for (const viewport of [{ width: 1280, height: 720 }, { width: 768, height: 1024 }]) {
    await page.setViewportSize(viewport);
    const picker = page.locator(".file-btn");
    const empty = page.locator("#studioEmpty");
    const target = await bounds(empty);
    expect(target.bottom).toBeLessThanOrEqual(viewport.height);
    expect(target.left).toBeGreaterThan((await bounds(picker)).right);
    await expect(picker).toBeInViewport({ ratio: 1 });
    await expect(empty).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
  }
});

test("short screens show the start and photo actions without scrolling", async ({ page }) => {
  await blockAnalytics(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [path, target] of [["/", "#toStudio"], ["/make/", ".file-btn"]]) {
    await page.goto(path);
    await waitForAppReady(page);
    await page.evaluate(() => document.fonts.ready);
    for (const viewport of [{ width: 320, height: 448 }, { width: 480, height: 320 }, { width: 568, height: 320 }]) {
      await page.setViewportSize(viewport);
      const action = await bounds(page.locator(target));
      expect.soft(action.bottom, `${path} at ${viewport.width}px`).toBeLessThanOrEqual(viewport.height);
      expect(action.height).toBeGreaterThanOrEqual(44);
    }
  }
});

test("enlarged text leaves room for the sample, photo target and page links", async ({ page }) => {
  await blockAnalytics(page);
  for (const [path, width, target] of [
    ["/", 320, ".link-banners"],
    ["/", 768, ".loop-link"],
    ["/en/make/", 768, "#studioEmpty"],
    ["/privacy", 1024, "article"],
  ] as const) {
    await page.setViewportSize({ width, height: 1024 });
    await page.goto(path);
    if (path !== "/privacy") await waitForAppReady(page);
    await page.evaluate(async () => {
      document.documentElement.style.fontSize = "200%";
      await document.fonts.ready;
    });
    const horizontalOverflow = await page.locator(`html, ${target}, .site-footer`).evaluateAll((els) =>
      els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.tagName),
    );
    expect.soft(horizontalOverflow, `${path} at ${width}px`).toEqual([]);
    expect.soft((await bounds(page.locator(target))).width, target).toBeGreaterThan(width * 0.4);
  }
});

test("the photo target rejects non-images and accepts several local photos in order", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await blockAnalytics(page);
  await stubShortTemplate(page);
  await page.goto("/make/");
  await waitForAppReady(page);
  const target = page.locator("#studioEmpty");
  await target.drop({ files: { name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("note") } });
  await expect(page.locator("#photoFeedback")).toContainText("画像ファイルを選んでください");
  await expect(target).toBeVisible();
  await target.drop({ files: [await jpegInput("sky.jpg"), await jpegInput("lake.jpg")] });
  await expect(page.locator("#thumbs img")).toHaveCount(2);
  expect(await page.locator("#thumbs img").evaluateAll((images) => images.map((img) => img.getAttribute("alt"))))
    .toEqual(["sky.jpg", "lake.jpg"]);
  await expect(page.locator("#previewToggle")).toBeEnabled();
});

test("a wide legal page links directly to each clause without widening the text column", async ({ page }) => {
  await blockAnalytics(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const path of ["/terms", "/privacy"]) {
    await page.goto(path);
    const sections = page.locator("article section");
    const links = page.locator('nav[aria-label="目次"] a');
    expect(await links.count()).toBe(await sections.count());
    const list = await bounds(links.first());
    const text = await bounds(page.locator("article"));
    expect(list.right).toBeLessThan(text.left);
    expect(text.width).toBeLessThanOrEqual(760);
    await links.nth(3).click();
    await expect(sections.nth(3).locator("h2")).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#legalHome")).toBeInViewport({ ratio: 1 });
  }
});

test("a short side panel keeps the first photo and enlarged options accessible", async ({ page }) => {
  await blockAnalytics(page);
  await stubShortTemplate(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto("/make/");
  await waitForAppReady(page);
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await page.locator("#picker").setInputFiles(await jpegInput("sea.jpg"));
  await expect(page.locator("#previewToggle")).toBeEnabled();
  const remove = await bounds(page.locator(".thumb-remove"));
  expect.soft(remove.bottom).toBeLessThanOrEqual(320);
  const panel = page.locator(".sheet-panels");
  await panel.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.locator("#studioTab-motion").click();
  const choices = page.locator('.sheet-panel[data-panel="motion"] .option-scroll');
  await expect(choices.first()).toBeVisible();
  expect.soft(await choices.evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth)))
    .toEqual([0, 0]);
  expect((await bounds(choices.first())).top).toBeGreaterThanOrEqual((await bounds(panel)).top);

  // Even at the narrowest side layout, the Save label must leave room for playback.
  await page.setViewportSize({ width: 480, height: 320 });
  const film = await bounds(page.locator(".stage-canvas"));
  expect(film.height).toBeGreaterThanOrEqual(160);
  expect((await bounds(page.locator("#previewToggle"))).top).toBeGreaterThanOrEqual(film.top);
});

test("a tablet keeps the movie large while editing and reflows its photo grid without losing the edit", async ({ page }) => {
  await blockAnalytics(page);
  await stubShortTemplate(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/make/");
  await waitForAppReady(page);
  await page.locator("#picker").setInputFiles(await Promise.all(
    Array.from({ length: 12 }, (_, n) => jpegInput(`sky${n}.jpg`)),
  ));
  const photos = page.locator("#thumbs .thumb");
  const movie = page.locator(".stage-canvas");
  await expect(photos).toHaveCount(12);
  await expect(page.locator("#previewSeek")).toBeEnabled();
  const size = await bounds(movie);
  expect(size.height).toBeGreaterThan(900);
  expect(size.right).toBeLessThan((await bounds(page.locator(".studio-sheet"))).left);
  await expect(page.locator("#sheetHandle")).toBeHidden();
  const columns = await photos.evaluateAll((items) => items.filter((item) =>
    item.getBoundingClientRect().top === items[0].getBoundingClientRect().top,
  ).length);
  expect(columns).toBeGreaterThanOrEqual(2);
  expect(columns).toBeLessThan(6);
  expect(await page.locator("#thumbs").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await photos.first().press("ArrowDown");
  await expect(photos.nth(columns)).toHaveAttribute("data-photo-name", "sky0.jpg");
  await expect(photos.nth(columns)).toBeFocused();
  await page.locator("#studioTab-look").click();
  const colorOff = page.locator('input[name="color_filter"]').last();
  await colorOff.locator("..").click();
  await expect(colorOff).toBeChecked();
  expect(await bounds(movie)).toEqual(size);
  await page.setViewportSize({ width: 390, height: 844 });
  const grip = page.locator("#sheetHandle");
  await expect(grip).toBeVisible();
  const before = await bounds(movie);
  await grip.click();
  await expect(grip).toHaveAttribute("aria-expanded", "false");
  expect(await bounds(movie)).toEqual(before);
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(grip).toBeHidden();
  await expect(page.locator("#studioTab-look")).toHaveAttribute("aria-selected", "true");
  await expect(colorOff).toBeChecked();
  await page.locator("#studioTab-photos").click();
  await expect(photos.nth(columns)).toHaveAttribute("data-photo-name", "sky0.jpg");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(grip).toHaveAttribute("aria-expanded", "false");
  await grip.click();
  await expect(photos.first()).toBeVisible();
  await expect(photos.first()).toHaveCSS("touch-action", "pan-x");
  expect(await bounds(movie)).toEqual(before);

  // Reorder across the fold with the keyboard, without implicitly scrolling via locator.press().
  await page.setViewportSize({ width: 568, height: 320 });
  await expect(grip).toBeHidden();
  await photos.first().focus();
  for (let row = 0; row < 4; row++) await page.keyboard.press("ArrowDown");
  const focused = page.locator("#thumbs .thumb:focus");
  await expect(photos.nth(8)).toBeFocused();
  await expect(focused).toHaveAttribute("data-photo-name", "sky1.jpg");
  await expect(focused).toBeInViewport({ ratio: 0.99 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
