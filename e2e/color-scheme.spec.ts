import { expect, test, type Locator } from "@playwright/test";
import { blockAnalytics, openEditorTab, openStudio, PHOTO_FILE, stubShortTemplate, waitForAppReady } from "./helpers.ts";

// 配色が逆でも比率だけは高くなるので、背景と文字の明暗も確かめる。
async function expectContrastOn(locator: Locator, background: "dark" | "light") {
  const ratio = () => locator.evaluate((element, dark) => {
    function luminance(color: string) {
      const [r, g, b] = color.match(/\d+/g)!.map((channel) => {
        const c = Number(channel) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const style = getComputedStyle(element);
    const fg = luminance(style.color) + 0.05;
    const bg = luminance(style.backgroundColor) + 0.05;
    return dark ? fg / bg : bg / fg;
  }, background === "dark");
  await expect.poll(ratio, { message: `${locator} on ${background}` }).toBeGreaterThanOrEqual(4.5);
}

test("page and browser theme follow the system before hydration", async ({ page }) => {
  await blockAnalytics(page);
  await page.route("**/*.js", (route) => route.abort());
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");

  for (const scheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expectContrastOn(page.locator("body"), scheme);
    await expectContrastOn(page.locator("#toStudio"), "light");
    const theme = await page.evaluate(() => {
      const meta = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]
        .find((item) => matchMedia(item.media).matches);
      const sample = document.createElement("span");
      sample.style.color = meta?.content ?? "";
      return sample.style.color;
    });
    await expect(page.locator("body")).toHaveCSS("background-color", theme);
  }
});

test("the dark editor keeps the photo and active controls when the system switches", async ({ page }) => {
  await blockAnalytics(page);
  await stubShortTemplate(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/make/");
  await waitForAppReady(page);
  await expectContrastOn(page.locator("#studioEmpty"), "dark");
  await page.locator("#picker").setInputFiles(PHOTO_FILE.path);
  await expect(page.locator("#thumbs img")).toBeVisible();
  await openEditorTab(page, "look");
  const sheet = page.locator(".studio-sheet");
  await expectContrastOn(sheet, "dark");
  await expectContrastOn(page.locator(".aspect-switch label:has(input:checked)"), "light");
  const selected = page.locator("#studioPanel-look label:has(input:checked)").first();
  await expectContrastOn(selected, "light");

  await page.emulateMedia({ colorScheme: "light" });
  await expectContrastOn(sheet, "light");
  await expect(page.locator("#studioTab-look")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#thumbs img")).toHaveCount(1);
});

test("lazy reaction embeds get the current system theme", async ({ page }) => {
  await blockAnalytics(page);
  await stubShortTemplate(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await waitForAppReady(page);
  const reactions = page.locator("#reactionsEmbed");
  await reactions.scrollIntoViewIfNeeded();
  const post = reactions.locator("blockquote").first();
  await expect(post).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(post).toHaveAttribute("data-theme", "light");

  await openStudio(page);
  await expect(reactions).toBeHidden();
  await page.emulateMedia({ colorScheme: "dark" });
  // メディアクエリの change が届いた後も、非表示の埋め込みは更新しない。
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(post).toHaveAttribute("data-theme", "light");

  await page.locator("#studioHome").click();
  await expect(reactions).toBeVisible();
  await expect(post).toHaveAttribute("data-theme", "dark");
});
