const test = require("node:test");
const assert = require("node:assert/strict");
const { _test } = require("../lib/articles");

test("slugify keeps Arabic and produces stable slugs", () => {
  assert.equal(_test.slugify("  دليل العمل الحر  "), "دليل-العمل-الحر");
  assert.equal(_test.slugify("PikLance Guide!"), "piklance-guide");
});

test("search tokens are normalized, unique and bounded", () => {
  const tokens = _test.searchTokens("العمل العمل", "PikLance GUIDE", "نصائح");
  assert.deepEqual(tokens, ["العمل", "piklance", "guide", "نصائح"]);
  assert.ok(_test.searchTokens(...Array.from({ length: 100 }, (_, index) => `word${index}`)).length <= 80);
});

test("optional SEO fields preserve legacy edits, allow clearing, and remain bounded", () => {
  const current = { seoTitle: "عنوان سابق", seoDescription: "وصف سابق", coverAlt: "صورة سابقة" };
  assert.deepEqual(_test.articleSeo({}, current), current);
  assert.deepEqual(_test.articleSeo({ seoTitle: "", seoDescription: " ", coverAlt: "" }, current), { seoTitle: "", seoDescription: "", coverAlt: "" });
  assert.equal(_test.articleSeo({ seoTitle: {}, coverAlt: null }, current).seoTitle, current.seoTitle);
  assert.equal(_test.articleSeo({ seoTitle: "x".repeat(200), seoDescription: "x".repeat(400), coverAlt: "x".repeat(300) }).seoDescription.length, 300);
  assert.deepEqual(_test.articleSeo({}), { seoTitle: "", seoDescription: "", coverAlt: "" });
});
