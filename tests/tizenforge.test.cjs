const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");
const { hasTizenForgeMarker, isTizenForgeCandidate } = loadTypeScript("launcher/src/shared/apps/tizenForge.ts");

const MARKER = "http://tizenforge.github.io/metadata/apk.package";
const app = { id: "org.example.player", packageId: "org.example.player", name: "Player", show: true };

test("only visible apps whose app ID is their package ID can be TizenForge wrappers", () => {
  assert.equal(isTizenForgeCandidate(app), true);
  assert.equal(isTizenForgeCandidate({ ...app, show: undefined }), true, "older TVs can omit visibility");
  assert.equal(isTizenForgeCandidate({ ...app, show: false }), false);
  assert.equal(isTizenForgeCandidate({ ...app, packageId: "org.example" }), false);
  assert.equal(isTizenForgeCandidate({ ...app, packageId: undefined }), false);
});

test("the marker must name the app's own package", () => {
  const other = { key: "http://example.org/metadata", value: app.packageId };
  assert.equal(hasTizenForgeMarker(app, [other, { key: MARKER, value: app.packageId }]), true);
  assert.equal(hasTizenForgeMarker(app, [{ key: MARKER, value: "org.example.other" }]), false);
  assert.equal(hasTizenForgeMarker(app, [other]), false);
  assert.equal(hasTizenForgeMarker(app, []), false);
});
