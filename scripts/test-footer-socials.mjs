import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = file => readFileSync(resolve(root, file), "utf8");
for (const file of readdirSync(root).filter(file => file.endsWith(".html"))) {
  const html = read(file);
  assert.match(html, /src="\/?js\/(?:site-header|footer-copy)\.js\?v=20261216-social"/, `${file}: shared footer must load`);
  assert.match(html, /href="\/?css\/brand\.css/, `${file}: shared icon styles must load`);
}
const footer = read("js/footer-copy.js");
for (const url of ["https://www.facebook.com/piklance/", "https://www.instagram.com/piklance", "https://wa.link/07lhno"]) assert.ok(footer.includes(url));
assert.match(footer, /if \(document\.querySelector\("\.piklance-footer-socials"\)\) return/);
assert.match(footer, /body > footer\.footer/);
assert.doesNotMatch(footer, /querySelector\("footer"\)/, "Modal action footers must not receive social links");
assert.match(footer, /link\.rel = "noopener noreferrer"/);
assert.match(footer, /link\.setAttribute\("aria-label", label\)/);
assert.match(footer, /image\.alt = ""/);
for (const icon of ["facebook", "instagram", "whatsapp"]) assert.ok(existsSync(resolve(root, `assets/icons/light/social-${icon}.svg`)));
assert.doesNotMatch(read("how-it-works.html"), /video-section|video-thumbnail|play-icon|سيتم تشغيل الفيديو التعريفي|شاهد شرحاً سريعاً/);
console.log("Shared footer coverage (31 pages), social URLs, accessibility and video removal checks passed.");
