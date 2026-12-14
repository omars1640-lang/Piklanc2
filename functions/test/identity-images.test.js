const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { runtime } = require("./support/workflow-runtime.cjs");

test("admin identity rollout has a versioned entry module so cached scripts cannot hide the fix", () => {
  const html = fs.readFileSync(path.resolve(__dirname, "../../dashboard.html"), "utf8");
  assert.match(html, /src="js\/admin-dashboard\.js\?v=[a-z0-9-]+"/);
  assert.equal((html.match(/src="js\/admin-dashboard\.js/g) || []).length, 1);
});

function fixture(extra = {}) {
  const r = runtime({ "users/seller123": { accountType: "freelancer", status: "pending", idFrontPath: "identity/seller123/front", idBackPath: "identity/seller123/back" }, ...extra });
  for (const side of ["front", "back"]) r.files.set(`identity/seller123/${side}`, { size: 16, contentType: "image/png", generation: "1" });
  return r;
}

test("identity delivery accepts verified full admins and verification staff, never ordinary users or unrelated staff", async () => {
  const r = fixture({
    "users/reviewer": { role: "admin", status: "active", adminRoleId: "review", adminAccessLevel: "staff" },
    "adminRoles/review": { active: true, permissions: ["verifications.view"] },
    "users/support": { role: "admin", status: "active", adminRoleId: "support", adminAccessLevel: "staff" },
    "adminRoles/support": { active: true, permissions: ["users.view", "finance.view"] }
  });
  const read = r.load("admin-data").getAdminIdentityImage;
  const args = { userId: "seller123", side: "front" };
  for (const uid of ["admin123", "reviewer"]) {
    const result = await read(r.request(uid, args));
    assert.match(result.dataUrl, /^data:image\/png;base64,/);
    assert.equal(Buffer.from(result.dataUrl.split(",")[1], "base64").length, 16);
    assert.equal(Object.keys(result).join(), "dataUrl");
  }
  for (const uid of ["buyer123", "seller123", "support"]) await assert.rejects(read(r.request(uid, args)), e => e.code === "permission-denied");
  await assert.rejects(read({ data: args }), e => e.code === "unauthenticated");
  const unverified = r.request("admin123", args); unverified.auth.token.email_verified = false;
  await assert.rejects(read(unverified), e => e.code === "failed-precondition");
  r.db.rows.get("users/admin123").status = "suspended";
  await assert.rejects(read(r.request("admin123", args)), e => e.code === "permission-denied");
});

test("identity reads cannot select another owner's path, arbitrary side, deleted account, or missing file", async () => {
  for (const [change, code] of [
    [{ idFrontPath: "identity/another/front" }, "failed-precondition"],
    [{ idFrontPath: "https://example.test/private" }, "failed-precondition"],
    [{ idFrontPath: "" }, "not-found"],
    [{ status: "deleting" }, "not-found"],
    [{ accountType: "buyer" }, "not-found"]
  ]) {
    const r = fixture(); Object.assign(r.db.rows.get("users/seller123"), change);
    await assert.rejects(r.load("admin-data").getAdminIdentityImage(r.request("admin123", { userId: "seller123", side: "front" })), e => e.code === code);
  }
  const r = fixture({ "accountDeletionJobs/seller123": { status: "running" } });
  const read = r.load("admin-data").getAdminIdentityImage;
  await assert.rejects(read(r.request("admin123", { userId: "seller123", side: "back" })), e => e.code === "not-found");
  for (const args of [{ userId: "../seller123", side: "front" }, { userId: "seller123", side: "../front" }, {}]) {
    await assert.rejects(read(r.request("admin123", args)), e => e.code === "invalid-argument");
  }
  const missing = fixture(); missing.files.delete("identity/seller123/front");
  await assert.rejects(missing.load("admin-data").getAdminIdentityImage(missing.request("admin123", { userId: "seller123", side: "front" })), e => e.code === "not-found");
});

test("identity delivery rejects unsafe MIME, oversized, truncated, and mismatched image bytes", async () => {
  for (const metadata of [
    { size: 16, contentType: "text/html" }, { size: 5 * 1024 * 1024 + 1, contentType: "image/png" },
    { size: 0, contentType: "image/png" }, { size: 32, contentType: "image/png" },
    { size: 16, contentType: "image/jpeg" }
  ]) {
    const r = fixture(); r.files.set("identity/seller123/front", { ...metadata, generation: "1" });
    await assert.rejects(r.load("admin-data").getAdminIdentityImage(r.request("admin123", { userId: "seller123", side: "front" })), e => e.code === "failed-precondition");
  }
});

test("JPEG and WebP delivery pins the object generation, bounds reads, and sanitizes Storage failures", async () => {
  const r = fixture();
  const source = fs.readFileSync(path.resolve(__dirname, "../lib/admin-data.js"), "utf8");
  for (const [contentType, bytes] of [
    ["image/jpeg", Buffer.from([255, 216, 255, 224, 0, 0, 0, 0])],
    ["image/webp", Buffer.from("RIFF0000WEBP0000")]
  ]) {
    const calls = [], warnings = [];
    let fail = false;
    const module = { exports: {} };
    vm.runInNewContext(source, {
      module, exports: module.exports, Buffer, process: { env: {} }, console: { warn: (...args) => warnings.push(args) },
      require: key => key === "firebase-functions/v2/https" ? { onCall: (_, fn) => fn } : {
        ...r.load("helpers"),
        storageBucket: () => ({ file: (name, options) => ({
          getMetadata: async () => [{ size: bytes.length, contentType, generation: "81" }],
          download: async bounds => {
            calls.push({ name, options, bounds });
            if (fail) throw Object.assign(new Error("PRIVATE_OBJECT_URL"), { code: 503 });
            return [bytes];
          }
        }) })
      }
    });
    const read = module.exports.getAdminIdentityImage;
    const result = await read(r.request("admin123", { userId: "seller123", side: "back" }));
    assert.equal(result.dataUrl, `data:${contentType};base64,${bytes.toString("base64")}`);
    assert.equal(calls[0].name, "identity/seller123/back");
    assert.equal(calls[0].options.generation, "81");
    assert.equal(calls[0].bounds.start, 0); assert.equal(calls[0].bounds.end, 5 * 1024 * 1024);
    fail = true;
    await assert.rejects(read(r.request("admin123", { userId: "seller123", side: "back" })), e => e.code === "unavailable" && !e.message.includes("PRIVATE_OBJECT_URL"));
    assert(!JSON.stringify(warnings).includes("PRIVATE_OBJECT_URL"));
  }
});

function ui(responses) {
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.events = {}; this.style = {}; this.attributes = {}; this._text = ""; }
    set textContent(value) { this._text = value; this.children = []; }
    get textContent() { return this._text; }
    setAttribute(k, v) { this.attributes[k] = v; }
    replaceChildren(...children) { this._text = ""; this.children = children; children.forEach(c => { c.parent = this; }); }
    appendChild(child) { this.children.push(child); child.parent = this; return child; }
    addEventListener(name, fn) { this.events[name] = fn; }
    remove() { this.parent.children = this.parent.children.filter(c => c !== this); }
  }
  const calls = [], logs = [];
  const context = vm.createContext({
    document: { createElement: tag => new Element(tag) }, functions: {},
    console: { warn: (...args) => logs.push(args) },
    httpsCallable: (_, name) => async args => { calls.push({ name, ...args }); const next = responses.shift(); if (next instanceof Error) throw next; return { data: next }; },
    button: (text, style, action) => { const e = new Element("button"); e.textContent = text; e.action = action; return e; }
  });
  const source = fs.readFileSync(path.resolve(__dirname, "../../js/admin-dashboard.js"), "utf8");
  vm.runInContext(source.slice(source.indexOf("function identityImage("), source.indexOf("function printableUserHtml(")), context);
  return { create: context.identityImage, calls, logs };
}
const flush = () => new Promise(resolve => setImmediate(resolve));
const sample = { id: "seller123", idFrontPath: "identity/seller123/front" };
const imageResponse = { dataUrl: "data:image/png;base64,iVBORw0KGgo=" };

test("identity UI uses the authenticated route, waits for decoding and supports retry without logging secrets", async () => {
  const error = Object.assign(new Error("PRIVATE_URL_AND_TOKEN"), { code: "functions/unavailable" });
  const u = ui([error, imageResponse]); const wrapper = u.create(sample, "front", "Front");
  assert.equal(wrapper.attributes["aria-busy"], "true"); await flush();
  assert.match(wrapper.textContent, /تعذر تحميل/);
  assert(!JSON.stringify(u.logs).includes("PRIVATE_URL_AND_TOKEN"));
  await wrapper.children[0].action();
  const img = wrapper.children.find(e => e.tag === "img");
  assert.equal(img.src, imageResponse.dataUrl); assert.equal(img.alt, "Front");
  img.events.load(); assert.equal(wrapper.attributes["aria-busy"], "false");
  assert.equal(wrapper.children.length, 1);
  assert.deepEqual(u.calls.map(c => ({ ...c })), [
    { name: "getAdminIdentityImage", userId: "seller123", side: "front" },
    { name: "getAdminIdentityImage", userId: "seller123", side: "front" }
  ]);
  img.events.error(new Error("decode failed")); assert.match(wrapper.textContent, /تعذر تحميل/);
});

test("identity UI distinguishes denied and missing files, rejects external image URLs, and skips absent attachments", async () => {
  for (const [code, message] of [["permission-denied", /صلاحية/], ["not-found", /غير متاحة/]]) {
    const u = ui([Object.assign(new Error("private"), { code: "functions/" + code })]);
    const wrapper = u.create(sample, "front", "Front"); await flush(); assert.match(wrapper.textContent, message);
  }
  const bad = ui([{ dataUrl: "https://example.test/image" }]); const wrapper = bad.create(sample, "front", "Front"); await flush();
  assert(!wrapper.children.some(e => e.tag === "img"));
  const absent = ui([]); assert.match(absent.create(sample, "back", "Back").textContent, /لم تُرفع/); assert.equal(absent.calls.length, 0);
});
