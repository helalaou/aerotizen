const { readdirSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { test, expect } = require("./launcher_fixture.cjs");

const folder = path.join(__dirname, "../../launcher/src/shared/i18n");
// No theme font has any of these letters, so the TV's own font draws every word of them.
const drawnByTheTv = ["he", "hi", "ko", "zh-CN"];
const digits = { ar: "٠١٢٣٤٥٦٧٨٩", fa: "۰۱۲۳۴۵۶۷۸۹" };

const languages = readdirSync(folder)
  .filter((file) => file.endsWith(".json"))
  .map((file) => path.basename(file, ".json"));

// Whole words, because a letter's shape and its accents depend on its neighbours.
const wordsOf = (language) => {
  const messages = Object.values(JSON.parse(readFileSync(path.join(folder, `${language}.json`), "utf8")));
  const text = messages
    .join(" ")
    .replace(/{{\w+}}/g, " ")
    // "Arabic (١٢٣)" names a digit style in every language, but only Arabic uses those digits.
    .replace(/[٠-٩]/g, " ")
    .replace(/[^\p{L}\p{M}\p{Nd}\u200c]+/gu, " ");
  return `${text} ${digits[language] ?? "0123456789"}`;
};

for (const theme of ["gloss", "amethyst", "mint", "halo", "pop", "frost", "retro"]) {
  test(`${theme} never mixes a system font into a word`, async ({ page }) => {
    await page.route("https://**/*", (route) => route.fulfill({ json: {} }));
    await page.route("http://127.0.0.1:47790/**", (route) => route.fulfill({ body: "{}" }));
    await page.addInitScript((theme) => {
      localStorage.setItem("aerotizen.settings.v1", JSON.stringify({ background: "black", theme }));
    }, theme);
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-theme", theme);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");

    const mixed = {};
    for (const language of languages.filter((language) => !drawnByTheTv.includes(language))) {
      await page.evaluate(
        async ({ language, words }) => {
          document.documentElement.lang = language;
          const sample = document.getElementById("font-sample") ?? document.createElement("p");
          sample.id = "font-sample";
          sample.textContent = words;
          document.body.append(sample);
          await document.fonts.load(`16px ${getComputedStyle(sample).fontFamily}`, words);
        },
        { language, words: wordsOf(language) },
      );
      const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
      const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#font-sample" });
      const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
      expect(fonts.some(({ isCustomFont }) => isCustomFont)).toBe(true);
      const system = fonts.filter(({ isCustomFont }) => !isCustomFont);
      if (system.length > 0) {
        mixed[language] = system.map(({ familyName, glyphCount }) => `${familyName}: ${glyphCount}`);
      }
    }
    expect(mixed).toEqual({});
  });
}

test("Farsi uses its own font in every theme and keeps the theme's font for other words", async ({ page }) => {
  await page.route("https://**/*", (route) => route.fulfill({ json: {} }));
  await page.route("http://127.0.0.1:47790/**", (route) => route.fulfill({ body: "{}" }));
  await page.addInitScript(() => {
    localStorage.setItem("aerotizen.settings.v1", JSON.stringify({ background: "black", language: "fa" }));
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "fa");
  const fonts = await page.evaluate(() =>
    ["classic", "glass", "gloss", "amethyst", "mint", "halo", "pop", "frost", "retro"].map((theme) => {
      document.body.dataset.theme = theme;
      const farsi = getComputedStyle(document.body).fontFamily;
      document.documentElement.lang = "en";
      const english = getComputedStyle(document.body).fontFamily;
      document.documentElement.lang = "fa";
      return { farsi, english };
    }),
  );
  for (const { farsi, english } of fonts) {
    expect(farsi).toBe(english.replace(/^none/, "Vazirmatn"));
  }
});
