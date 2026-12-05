const test = require("node:test");
const revisions = require("../../scripts/article-seo-revisions.cjs");
const assert = require("node:assert/strict");
const { _test } = require("../lib/articles");

test("SEO revision plan is restricted to reviewed articles and never changes publication identity or counters", () => {
  assert.equal(Object.keys(revisions.pairs).length, 15);
  assert.throws(() => revisions.revise("unreviewed", { title: "Title" }, "Body"));
  const metadata = { title: "عنوان قديم", publishedAt: "2026-06-15", authorName: "كاتب", views: 21, likesCount: 5, slug: "existing" };
  const original = structuredClone(metadata);
  for (const id of Object.keys(revisions.pairs)) {
    const result = revisions.revise(id, metadata, "فقرة مفيدة محفوظة.");
    assert(Object.keys(result).every(key => ["title", "excerpt", "body"].includes(key)));
    assert(result.body.includes("https://piklance.com/article.html?id="));
    assert(!result.body.includes(`article.html?id=${id}`), "No self-links");
  }
  assert.deepEqual(metadata, original);
});

test("legacy formatting and internal links are repeatable without duplicated headings or CTAs", () => {
  for (const [id, body] of [
    ["6Wu5fa9jVNNdGAfRPElv", "هل حلمت يوماً بتحقيق أول 1000 دولار؟\n\nالخطوة الأولى: اكتشف مهارتك\nفقرة مفيدة."],
    ["8gihgExXTOl1Vc1K71zg", "عنوان قديم\n\nالعمل الحر والخدمات المعرفية المتخصصة\nفقرة مفيدة.\nالهندسة البرمجية وتطوير النظم الرقمية\nشرح."],
    ["Uxst4wOn5uUnnY7em2bI", "عنوان قديم\n\nأولاً: المهارات\n1. نقطة تطبيقية\nشرح."],
    ["uTkuyC1qzjlReChHcKiU", "أقل عمولة في السوق وهدايا عينية فاخرة وضمان مئة بالمئة"]
  ]) {
    const metadata = { title: "عنوان قديم" };
    const first = revisions.revise(id, metadata, body);
    const second = revisions.revise(id, { ...metadata, ...first }, first.body);
    assert.equal(second.body, first.body, id);
    assert.match(first.body, /^## /m);
    assert.doesNotMatch(first.body, /هدايا عينية فاخرة|أول 1000 دولار|أقل عمولة في السوق/);
  }
});

test("revision content fingerprint detects edits but ignores unrelated view-count changes", () => {
  const source = { metadata: { title: "Title", excerpt: "Excerpt", contentVersion: 2, views: 3 }, body: "Body" };
  const before = revisions.expected(source);
  assert.equal(revisions.expected({ ...source, metadata: { ...source.metadata, views: 4 } }), before);
  assert.notEqual(revisions.expected({ ...source, body: "Edited" }), before);
  assert.notEqual(revisions.expected({ ...source, metadata: { ...source.metadata, contentVersion: 3 } }), before);
});

test("local article previews and backups cannot be included in Hosting uploads", () => {
  const config = require("../../firebase.json");
  assert(config.hosting.ignore.includes(".article-seo-preview/**"));
});

test("article revision commit sends writes as the top-level API payload", async () => {
  const source = require("node:fs").readFileSync(require.resolve("../../scripts/article-seo-revisions.cjs"), "utf8");
  const call = source.match(/await client\.post\([^;]+;/)?.[0];
  assert(call);
  const writes = [{ update: { name: "test" } }];
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  let sent = false;
  await new AsyncFunction("client", "ROOT", "writes", call)({ post: async (url, payload) => {
    assert.equal(url, "projects/test/databases/(default)/documents:commit");
    assert.deepEqual(payload, { writes });
    sent = true;
  } }, "projects/test/databases/(default)/documents", writes);
  assert(sent);
});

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
