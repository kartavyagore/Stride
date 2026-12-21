import { expect, test } from "@playwright/test";

test("landing page renders STRIDE AI branding and navigation", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Track every mile/i })).toBeVisible();
  await expect(page.getByRole("link", { name: /Create free account/i })).toBeVisible();
  await expect(page.getByRole("link", { name: /Sign in/i }).first()).toBeVisible();
});

test("health endpoint returns structured integration flags", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.ok()).toBeTruthy();
  const data = await res.json();
  expect(data.status).toBe("ok");
  expect(data.app).toBe("STRIDE AI");
  expect(typeof data.integrations.supabaseAuth).toBe("boolean");
});

test("manifest and offline page are reachable", async ({ page, request }) => {
  const manifestRes = await request.get("/manifest.webmanifest");
  expect(manifestRes.ok()).toBeTruthy();
  const manifest = await manifestRes.json();
  expect(manifest.short_name).toBe("STRIDE AI");

  await page.goto("/offline");
  await expect(page.getByRole("heading", { name: /You are offline/i })).toBeVisible();
});
