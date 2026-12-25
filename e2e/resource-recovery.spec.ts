import { expect, test, type Page, type Route } from "@playwright/test";
import { blockAnalytics, openStudio, PHOTO_FILE, stubShortTemplate, waitForAppReady } from "./helpers.ts";

async function prepare(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await blockAnalytics(page);
  await stubShortTemplate(page, { seekable: true });
  return errors;
}

for (const chunk of ["compositor", "PhotoThumbs"] as const) {
  test(`recovers from a missing ${chunk} chunk without unmounting the app`, async ({ page }) => {
    const errors = await prepare(page);
    const pattern = `**/_astro/${chunk}.*.js`;
    await page.goto("/");
    await waitForAppReady(page);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const requested = page.waitForRequest(pattern);
    await page.route(pattern, async (route) => {
      await held;
      await route.fulfill({ status: 404, headers: { "Cache-Control": "no-store" }, body: "Not found" });
    });
    await openStudio(page);
    try {
      await page.locator("#picker").setInputFiles(PHOTO_FILE.path);
      await requested;
    } finally {
      release();
    }
    const reload = page.getByRole("button", { name: "ページを再読み込み" });
    await expect(reload).toBeVisible();
    await expect(page.locator("#picker")).toBeDisabled();
    await expect(page.locator("#pickerLabel")).toBeHidden();
    await expect(page.locator("#studioEmpty")).toBeDisabled();
    await expect(page.locator("#saveBtn")).toBeDisabled();
    await expect(page.locator("#previewToggle")).toBeDisabled();
    await expect(page.locator("#thumbs img")).toHaveCount(0);
    await page.goBack();
    await expect(page.locator("#makerView")).toBeVisible();
    await page.goForward();
    await expect(reload).toBeVisible();
    await page.unroute(pattern);
    await reload.click();
    await expect(reload).toHaveCount(0);
    await waitForAppReady(page);
    await page.locator("#picker").setInputFiles(PHOTO_FILE.path);
    await expect(page.locator("#thumbs img")).toHaveCount(1);
    await expect(page.locator("#saveBtn")).toBeEnabled();
    expect(errors).toEqual([]);
  });
}

for (const resource of ["app", "cuts"]) {
  test(`offers a working reload when ${resource} prevents startup`, async ({ page }) => {
    const errors = await prepare(page);
    const pattern = resource === "app" ? "**/_astro/app.*.js" : "**/landscape-cuts.json";
    const interrupt = (route: Route) => resource === "app"
      ? route.fulfill({ status: 503, headers: { "Cache-Control": "no-store" }, body: "Unavailable" })
      : route.abort();
    await page.route(pattern, interrupt);
    await page.goto(resource === "app" ? "/" : "/make/");
    const retry = page.getByRole("button", { name: "ページを再読み込み" });
    await expect(retry).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("起動に失敗しました");
    await page.unroute(pattern, interrupt);
    await retry.click();
    await waitForAppReady(page);
    await expect(retry).toHaveCount(0);
    await openStudio(page);
    await page.locator("#picker").setInputFiles(PHOTO_FILE.path);
    await expect(page.locator("#saveBtn")).toBeEnabled();
    expect(errors).toEqual([]);
  });
}

for (const recoverAt of ["selection", "retry"]) {
  test(`recovers a failed template on ${recoverAt} without losing the photo`, async ({ page }) => {
    const errors = await prepare(page);
    let offline = true;
    await page.route("**/official-assets/template/landscape.mp4", (route) => offline
      ? route.fulfill({ status: 503, headers: { "Cache-Control": "no-store" }, body: "Unavailable" })
      : route.fallback());
    await page.goto("/make/");
    await waitForAppReady(page);
    const feedback = page.locator("#previewFeedback");
    await expect(feedback).toContainText("テンプレ動画を読み込めませんでした");
    if (recoverAt === "selection") offline = false;
    await page.locator("#picker").setInputFiles(PHOTO_FILE.path);
    const thumb = page.locator("#thumbs img");
    await expect(thumb).toHaveCount(1);
    const src = await thumb.getAttribute("src");
    if (recoverAt === "retry") {
      const retry = feedback.getByRole("button", { name: "動画を再読み込み" });
      await expect(retry).toBeVisible();
      await expect(page.locator("#saveBtn")).toBeDisabled();
      await expect(page.locator("#previewToggle")).toBeDisabled();
      offline = false;
      await retry.click();
    }
    await expect(page.locator("#previewToggle")).toBeEnabled();
    await expect(page.locator("#saveBtn")).toBeEnabled();
    await expect(feedback).toBeHidden();
    await expect(thumb).toHaveAttribute("src", src!);
    expect(errors).toEqual([]);
  });
}

test("keeps the photo when reloading the template fails during save", async ({ page }) => {
  const errors = await prepare(page);
  await page.goto("/make/");
  await waitForAppReady(page);
  await page.locator("#picker").setInputFiles(PHOTO_FILE.path);
  const save = page.locator("#saveBtn");
  await expect(save).toBeEnabled();
  const thumb = page.locator("#thumbs img");
  await expect(thumb).toHaveCount(1);
  const src = await thumb.getAttribute("src");

  // 冒頭以外から保存すると、先頭フレームに戻すための再読み込みが走る。
  await page.locator("#previewSeek").evaluate((input: HTMLInputElement) => {
    input.value = "0.2";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>(".offscreen-video");
    return video && !video.seeking && video.currentTime > 0.1;
  });
  const url = "**/official-assets/template/landscape.mp4";
  const fail = (route: Route) => route.fulfill({ status: 503, body: "Unavailable" });
  await page.route(url, fail);
  await save.click();
  const retry = page.locator("#saveFeedback").getByRole("button", { name: "動画を再読み込み" });
  await expect(retry).toBeVisible();
  await expect(save).toBeDisabled();
  await page.unroute(url, fail);
  await retry.click();
  await expect(save).toBeEnabled();
  await expect(page.locator("#saveFeedback")).toBeHidden();
  await expect(thumb).toHaveAttribute("src", src!);
  expect(errors).toEqual([]);
});
