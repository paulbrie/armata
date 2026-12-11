import { expect, test } from "@playwright/test";

// The blog (#919): anyone reads its posts, from the header's link. Paths are relative (the base path).

test("anyone reads the blog: the list, a post with its screenshots, back to the list", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("link", { name: "Blog" }).first().click();
  await expect(page.getByRole("heading", { name: "Blog", level: 1 })).toBeVisible();
  await expect(page.getByTestId("blog-posts").getByRole("listitem")).toHaveCount(2);

  await page.getByRole("link", { name: "The first commander: one network of 365 weights", exact: true }).click();
  await expect(page.getByRole("heading", { name: "The first commander: one network of 365 weights", level: 1 })).toBeVisible();
  const figures = page.getByTestId("blog-post-body").getByRole("figure");
  await expect(figures).toHaveCount(2);
  for (const image of await figures.getByRole("img").all()) {
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  }
  await page.getByRole("link", { name: "All posts" }).click();
  await expect(page.getByRole("heading", { name: "Blog", level: 1 })).toBeVisible();

  expect((await page.request.get("blog/no-such-post")).status()).toBe(404);
});
