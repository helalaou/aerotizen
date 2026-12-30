const { test, expect } = require("./launcher_fixture.cjs");
const { openCategory } = require("./drawer_helpers.cjs");

const CATEGORIES = [
  "appearance",
  "apps",
  "wallpaper",
  "status",
  "weather",
  "sources",
  "bluetooth",
  "language",
  "tv",
  "about",
];
const DAY = "2026-09-30T10:20:00Z";

const openHome = async (page, settings) => {
  await page.route("https://**/*", (route) => route.fulfill({ body: "{}" }));
  await page.route("http://127.0.0.1:47790/**", (route) => route.fulfill({ body: "{}" }));
  await page.clock.setFixedTime(new Date(DAY));
  await page.addInitScript(
    ([settings, day]) => {
      const defaults = { background: "black", clockLayout: "classic", showWeather: true, weatherShowLocation: true };
      localStorage.setItem("aerotizen.settings.v1", JSON.stringify({ ...defaults, ...settings }));
      localStorage.setItem(
        "aerotizen.weather.v2",
        JSON.stringify({ temp: 12, code: 3, day: 1, at: Date.parse(day), unit: "C", source: "auto", city: "London" }),
      );
    },
    [settings, DAY],
  );
  await page.goto("/");
  await page.waitForFunction(() => AeroTizen.apps.getSnapshot().ready);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
};

// Controls wider than their box, and words split over two lines.
const misfits = (page, category) =>
  page.evaluate((category) => {
    const pane = document.querySelector(`[data-section-pane="${category}"]`);
    const found = [];
    for (const box of [pane, document.querySelector("[data-settings-drawer=scroll]"), ...pane.querySelectorAll("*")]) {
      if (box.clientWidth && box.matches("[data-section-pane], [data-settings-drawer], [data-key]")) {
        if (box.scrollWidth > box.clientWidth + 1) found.push(`${category}: ${box.dataset.key || "pane"} is too wide`);
      }
    }
    for (const option of pane.querySelectorAll("[data-key][aria-pressed]")) {
      const texts = document.createTreeWalker(option, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        for (const word of texts.currentNode.data.matchAll(/[\p{Script=Latin}]+/gu)) {
          const range = document.createRange();
          range.setStart(texts.currentNode, word.index);
          range.setEnd(texts.currentNode, word.index + word[0].length);
          const lines = new Set([...range.getClientRects()].filter((rect) => rect.width > 1).map((rect) => rect.top));
          if (lines.size > 1) found.push(`${category}: ${word[0]} is split`);
        }
      }
    }
    return found;
  }, category);

// The widest fonts with the longest labels.
for (const [theme, language] of [
  ["mint", "es-ES"],
  ["amethyst", "de"],
  ["mint", "fr"],
]) {
  test(`${theme} ${language} Settings fits at the largest text size`, async ({ page }) => {
    await openHome(page, { theme, language, textSize: "veryLarge" });
    await page.locator("#gear").click();
    const found = [];
    for (const category of CATEGORIES) {
      await openCategory(page, category);
      found.push(...(await misfits(page, category)));
    }
    expect(found).toEqual([]);
  });
}

for (const [theme, language] of [
  ["mint", "pl"],
  ["retro", "ar"],
]) {
  test(`${theme} ${language} header keeps the whole date at the largest text size`, async ({ page }) => {
    await openHome(page, { theme, language, textSize: "veryLarge" });
    const date = page.locator("#date");
    await expect(date).toBeVisible();
    const cut = await date.evaluate((element) =>
      Math.max(...[element, ...element.querySelectorAll("*")].map((part) => part.scrollWidth - part.clientWidth)),
    );
    expect(cut).toBeLessThanOrEqual(1);
  });
}

test("the header controls stay lined up and clear of Settings at every text size", async ({ page }) => {
  await openHome(page, { theme: "pop", clockLayout: "custom" });
  const measure = (textSize) =>
    page.evaluate((textSize) => {
      document.documentElement.setAttribute("data-text-size", textSize);
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const [bar, tab, gear] = ["[data-header-tabs]", "#home-tab", "#gear"].map(box);
      const middle = (rect) => rect.top + rect.height / 2;
      return {
        bottom: bar.bottom,
        iconsBelowTabs: Math.round(middle(gear) - middle(bar)),
        tabOffCentre: Math.round(middle(tab) - middle(bar)),
      };
    }, textSize);
  const medium = await measure("medium");
  await page.locator("#gear").click();
  // The resting position: the panel slides in, so its box moves at first.
  const panelTop = await page.locator("[data-settings-drawer=frame]").evaluate((panel) => panel.offsetTop);
  for (const textSize of ["large", "veryLarge"]) {
    const { bottom, iconsBelowTabs, tabOffCentre } = await measure(textSize);
    expect(tabOffCentre).toBe(0);
    expect(iconsBelowTabs).toBe(medium.iconsBelowTabs);
    expect(bottom).toBeLessThan(panelTop);
  }
});

test("the add apps icon does not shrink when the text grows to Large", async ({ page }) => {
  await openHome(page, { theme: "mint", language: "fr" });
  await page.locator("#gear").click();
  await openCategory(page, "apps");
  const icon = page.locator('[data-section-pane="apps"] [data-app-store-part="icon"]');
  const setSize = (size) =>
    page.evaluate((size) => document.documentElement.setAttribute("data-text-size", size), size);
  const before = (await icon.boundingBox()).height;
  await setSize("large");
  expect((await icon.boundingBox()).height).toBeGreaterThanOrEqual(before);
});
