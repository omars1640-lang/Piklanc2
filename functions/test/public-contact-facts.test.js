const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "../..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");

test("category counters use the filter catalogue, deduplicate aliases and include new active categories", () => {
  const context = vm.createContext({});
  vm.runInContext(read("js/category-catalog.js").replaceAll("export function", "function"), context);
  const result = vm.runInContext(`categoryOptions([
    {active:true, name:'تصميم', slug:'design'},
    {active:true, name:'استشارات', slug:'consulting'},
    {active:true, name:'تدريب', slug:'training'},
    {active:true, name:'محاسبة', slug:'accounting'},
    {active:false, name:'مخفي', slug:'hidden'},
    {active:true, name:''}
  ])`, context);
  assert.equal(result.size, 9);
  assert.equal(result.has("hidden"), false);
  for (const file of ["js/services-marketplace.js", "js/public-platform-info.js"]) {
    assert.match(read(file), /categoryOptions/);
  }
  assert.match(read("js/public-platform-info.js"), /where\("active", "==", true\)/);
  assert.doesNotMatch(read("index.html"), /ست فئات رئيسية/);
});

function contactHarness(callable) {
  const fields = {
    name: { value: "اسم العميل" }, email: { value: "client@example.com" }, phone: { value: "123" },
    subject: { value: "technical", selectedOptions: [{ textContent: "دعم فني" }] },
    message: { value: "رسالة اختبار للدعم" }, contactStatus: { textContent: "" },
    contactSubmit: { disabled: false, textContent: "إرسال الرسالة" }
  };
  let submit, resets = 0;
  fields.contactForm = { addEventListener(_, handler) { submit = handler; }, reportValidity: () => true, reset() { resets++; } };
  const auth = { currentUser: null, authStateReady: async () => {} };
  const context = vm.createContext({ document: { getElementById: id => fields[id] }, auth, functions: {},
    httpsCallable: (_, name) => { assert.equal(name, "createSupportTicket"); return callable; } });
  vm.runInContext(read("js/contact-form.js").replace(/^import .*;\r?\n/gm, ""), context);
  return { fields, submit: () => submit({ preventDefault() {} }), resets: () => resets };
}

test("contact submits to existing support workflow and only confirms a stored ticket", async () => {
  let payload;
  const h = contactHarness(async data => { payload = data; return { data: { ok: true, ticketId: "ticket123" } }; });
  await h.submit();
  assert.equal(payload.category, "technical");
  assert.equal(payload.requesterEmail, "client@example.com");
  assert.match(h.fields.contactStatus.textContent, /ticket123/);
  assert.equal(h.resets(), 1);
  assert.equal(h.fields.contactSubmit.disabled, false);
});

test("contact preserves input and never shows success when the request fails", async () => {
  for (const response of [async () => { throw { code: "functions/resource-exhausted" }; }, async () => ({ data: {} })]) {
    const h = contactHarness(response);
    await h.submit();
    assert.equal(h.resets(), 0);
    assert.doesNotMatch(h.fields.contactStatus.textContent, /تم استلام/);
    assert.equal(h.fields.contactSubmit.disabled, false);
  }
});

test("contact prevents double submission while pending", async () => {
  let release, calls = 0;
  const h = contactHarness(() => { calls++; return new Promise(resolve => { release = resolve; }); });
  const first = h.submit();
  await Promise.resolve();
  await h.submit();
  assert.equal(calls, 1);
  release({ data: { ok: true, ticketId: "ticket1" } });
  await first;
});

test("contact has a prominent direct WhatsApp fallback and no placeholder submission", () => {
  const html = read("contact.html");
  assert.match(html, /page-header[\s\S]*?https:\/\/wa.link\/07lhno[\s\S]*?<\/section>/);
  assert.match(html, /js\/contact-form.js\?v=20261216/);
  assert.doesNotMatch(html, /نموذج الدعم غير مربوط|handleSubmit\(\)/);
});
