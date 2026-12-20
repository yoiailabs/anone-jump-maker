import { expect, test } from "@playwright/test";
import { GOOGLE_PRIVACY_POLICY_URL } from "../src/privacy.ts";
import { blockAnalytics, waitForAppReady } from "./helpers.ts";

// 本文の網羅確認は terms-copy / privacy-copy の単体テスト。ここでは利用者の導線を検証する。
for (const { path, link, article, disclosure } of [
  { path: "/terms", link: "#termsLink", article: "#termsOfUse", disclosure: "非公式サービス" },
  { path: "/privacy", link: "#privacyPolicyLink", article: "#privacyPolicy", disclosure: "アップロードすることはありません" },
]) {
  test(`footer opens ${path} with a visible disclosure and a working return link`, async ({ page }) => {
    await blockAnalytics(page);
    await page.goto("/");
    await waitForAppReady(page);
    const footerLink = page.locator(link);
    await expect(footerLink).toHaveAttribute("href", path);
    await page.evaluate(() => document.fonts.ready);
    await footerLink.scrollIntoViewIfNeeded();
    await expect(footerLink).toBeInViewport({ ratio: 1 });
    await footerLink.click();
    await expect(page).toHaveURL((url) => url.pathname.replace(/\/$/, "") === path);
    await expect(page.locator(article)).toBeVisible();
    await expect(page.locator(article)).toContainText(disclosure);
    await expect(page.locator(link)).toHaveAttribute("aria-current", "page");
    if (path === "/privacy") {
      await expect(page.locator(`a[href="${GOOGLE_PRIVACY_POLICY_URL}"]`)).toBeVisible();
    } else {
      await expect(page.locator(`${article} a[href="/privacy"]`)).toBeVisible();
    }
    await expect(page.locator("#legalHome")).toHaveAccessibleName(/.+/);
    await page.locator("#legalHome").click();
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await waitForAppReady(page);
    await expect(page.locator("#toStudio")).toBeVisible();
  });

  test.describe(`${path} is Japanese only`, () => {
    test.use({ locale: "en-US" });
    test("the English footer and old localized URLs lead to the same canonical page", async ({ page }) => {
      await blockAnalytics(page);
      await page.goto("/en");
      await waitForAppReady(page);
      await expect(page.locator(link)).toHaveAttribute("href", path);
      await page.goto(`/en${path}`);
      await expect(page).toHaveURL((url) => url.pathname.replace(/\/$/, "") === path);
      await expect(page.locator("html")).toHaveAttribute("lang", "ja");
      await expect(page.locator(article)).toContainText(disclosure);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://anone.yoiailabs.com${path}`);
      await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveCount(0);
    });
  });
}
