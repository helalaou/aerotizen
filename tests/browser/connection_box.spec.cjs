const { test, expect } = require("./launcher_fixture.cjs");

const CHUNK = Buffer.alloc(4 * 1_048_576);

const openHome = async (page, settings) => {
  const testRequests = [];
  page.on("request", (request) => {
    if (/(empty|garbage)\.php/.test(request.url())) {
      testRequests.push(request.url());
    }
  });
  await page.route("https://**/*", (route) => route.fulfill({ json: {} }));
  await page.route("http://127.0.0.1:47790/**", (route) => route.fulfill({ body: "{}" }));
  await page.route("**/empty.php?*", (route) => route.fulfill({ body: "" }));
  await page.route("**/garbage.php?*", (route) => route.fulfill({ body: CHUNK }));
  await page.addInitScript((values) => {
    localStorage.setItem("aerotizen.settings.v1", JSON.stringify(values));
  }, settings);
  await page.goto("/");
  await page.waitForFunction(() => AeroTizen.apps.getSnapshot().ready);
  return testRequests;
};

// Needs a real browser: remote focus moves between Home and the box, which is placed from the icon's position.
test("the remote opens the connection box, and OK or Back returns to the icon", async ({ page }) => {
  const testRequests = await openHome(page, { language: "ar" });
  const box = page.locator("[data-connection-box]");
  const icon = page.locator("#network");
  await page.keyboard.press("ArrowUp");
  await expect(page.locator("#home-tab")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(icon).toBeFocused();

  await test.step("the box opens under the icon without sending anything", async () => {
    await page.keyboard.press("Enter");
    await expect(box).toHaveAttribute("data-internet", "unknown");
    expect(testRequests).toEqual([]);
    await expect(box).toBeInViewport({ ratio: 1 });
    const edges = await page.evaluate(() =>
      ["#network", "[data-connection-box]"].map((part) =>
        Math.round(document.querySelector(part).getBoundingClientRect().right),
      ),
    );
    expect(edges[0]).toBe(edges[1]);
  });

  await test.step("the Speed test button shows a speed", async () => {
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(box).toHaveAttribute("data-internet", "online");
    await expect(box.locator("[data-connection-speed=download]")).toContainText("Mbps");
  });

  await test.step("OK closes it", async () => {
    await page.keyboard.press("Enter");
    await expect(box).toHaveCount(0);
    await expect(icon).toBeFocused();
  });

  await test.step("Back closes it", async () => {
    await page.keyboard.press("Enter");
    await expect(box).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await expect(icon).toBeFocused();
  });
});

test("the remote skips the network icon when it is hidden", async ({ page }) => {
  await openHome(page, { showNetwork: false });
  await page.keyboard.press("ArrowUp");
  await expect(page.locator("#home-tab")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#samsung-home-shortcut")).toBeFocused();
  await expect(page.locator("#network")).toHaveCount(0);
});
