const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { runtime } = require("./support/workflow-runtime.cjs");
const read = name => fs.readFileSync(path.resolve(__dirname, "../../js", name), "utf8");

test("concurrent referral approvals cross the reward milestone once, including legacy referrals", async () => {
  const initial = {};
  for (let i = 0; i < 3; i++) initial[`referrals/old${i}`] = { inviterUid: "buyer123", status: "approved" };
  initial["referrals/unrelated"] = { inviterUid: "someone_else", status: "approved" };
  for (let i = 0; i < 2; i++) initial[`users/applicant${i}`] = { name: "Applicant", accountType: "freelancer", status: "pending", referredByUid: "buyer123" };
  const r = runtime(initial);
  const review = r.load("admin-users").reviewFreelancerApplication;
  await Promise.all([0, 1].map(i => review(r.request("admin123", { userId: `applicant${i}`, action: "approve" }))));
  assert.equal(r.db.rows.get("referralCounters/buyer123").approvedCount, 5);
  assert.equal(r.db.rows.get("userBenefits/buyer123_referral_1").referralMilestone, 5);
  await assert.rejects(review(r.request("admin123", { userId: "applicant1", action: "approve" })));
  assert.equal(r.db.rows.get("referralCounters/buyer123").approvedCount, 5);
});

test("article deltas commute even when deletion arrives before creation and events repeat", async () => {
  const r = runtime({ "articles/article123": { likesCount: 0, commentsCount: 0 } });
  const counters = r.load("article-counters");
  const snapshot = exists => ({ exists, data: () => ({ status: "published" }) });
  for (const [handler, field] of [[counters.syncArticleLikesCount, "likesCount"], [counters.syncArticleCommentsCount, "commentsCount"]]) {
    const event = (id, before, after) => ({ id: `${field}_${id}`, params: { articleId: "article123" }, data: { before: snapshot(before), after: snapshot(after) } });
    await handler(event("delete", true, false));
    await handler(event("create", false, true));
    await handler(event("create", false, true));
    assert.equal(r.db.rows.get("articles/article123")[field], 0);
    await handler(event("another_create", false, true));
    assert.equal(r.db.rows.get("articles/article123")[field], 1);
  }
});

test("mail retries read the current record and concurrent delivery sends only once", async () => {
  const r = runtime({ "mailQueue/message123": { to: "user@example.test", status: "queued", subject: "Test" } });
  const stale = await r.db.doc("mailQueue/message123").get();
  const send = r.load("email").sendQueuedEmail;
  await Promise.allSettled([send({ data: stale }), send({ data: stale })]);
  await send({ data: stale });
  assert.equal(r.smtp.sent.length, 1);
  assert.equal(r.db.rows.get("mailQueue/message123").status, "sent");
  assert.match(r.smtp.sent[0].messageId, /@piklance.com>$/);
});

test("ambiguous SMTP errors and expired send leases require review instead of duplicate delivery", async () => {
  const r = runtime({ "mailQueue/message123": { to: "user@example.test", status: "queued" } });
  const event = { data: await r.db.doc("mailQueue/message123").get() };
  r.smtp.error = Object.assign(new Error("Connection lost during DATA"), { code: "ETIMEDOUT" });
  const send = r.load("email").sendQueuedEmail;
  await send(event);
  assert.equal(r.db.rows.get("mailQueue/message123").status, "delivery_unknown");
  r.smtp.error = null;
  await send(event);
  assert.equal(r.smtp.sent.length, 0);
  await r.db.doc("mailQueue/message123").update({ status: "sending", leaseUntil: 1 });
  await send(event);
  assert.equal(r.db.rows.get("mailQueue/message123").status, "delivery_unknown");
});

test("definite SMTP rejection remains retryable", async () => {
  const r = runtime({ "mailQueue/message123": { to: "user@example.test", status: "queued" } });
  const event = { data: await r.db.doc("mailQueue/message123").get() };
  r.smtp.error = Object.assign(new Error("Try later"), { responseCode: 451 });
  const send = r.load("email").sendQueuedEmail;
  await assert.rejects(send(event));
  assert.equal(r.db.rows.get("mailQueue/message123").status, "failed");
  r.smtp.error = null;
  await send(event);
  assert.equal(r.smtp.sent.length, 1);
});

test("user management sees paginated safe summaries but not verification data or money", async () => {
  const initial = {
    "users/staff123": { role: "admin", status: "active", adminRoleId: "users", adminAccessLevel: "staff" },
    "adminRoles/users": { active: true, permissions: ["users.view"] }
  };
  for (let i = 0; i < 40; i++) initial[`users/person${i}`] = { name: `Person ${i}`, accountType: "buyer", idNumber: "SECRET", idFrontPath: "identity/front", wallet: { available: 123 } };
  const r = runtime(initial);
  const summaries = r.load("admin-data").getAdminUserSummaries;
  const first = await summaries(r.request("staff123"));
  assert.equal(first.users.length, 30);
  assert.equal(first.hasMore, true);
  const second = await summaries(r.request("staff123", { cursor: first.cursor }));
  assert.equal(second.hasMore, false);
  assert.equal(new Set([...first.users, ...second.users].map(item => item.id)).size, 45);
  for (const user of [...first.users, ...second.users]) {
    assert(!("idNumber" in user)); assert(!("idFrontPath" in user)); assert(!("wallet" in user));
  }
  const verified = await summaries(r.request("admin123", { userId: "person1" }));
  assert.equal(verified.users[0].idNumber, "SECRET");
  await assert.rejects(summaries(r.request("buyer123")), error => error.code === "permission-denied");
});

test("rank summaries count all completed orders, not a latest-100 dashboard sample", async () => {
  const initial = {};
  for (let i = 0; i < 110; i++) initial[`orders/completed${i}`] = { freelancerUid: "seller123", status: "completed" };
  initial["orders/unfinished"] = { freelancerUid: "seller123", status: "active" };
  const r = runtime(initial);
  const result = await r.load("admin-data").getAdminUserSummaries(r.request("admin123", { userId: "seller123" }));
  assert.equal(result.users[0].completedServicesCount, 110);
});

test("record pager bounds reads, appends the next page, and preserves its cursor on failure", async () => {
  const source = read("record-pager.js").replace(/^import .*;\r?\n/gm, "").replace("export function", "function");
  const rows = Array.from({ length: 8 }, (_, i) => ({ id: String(i), data: () => ({ value: i }) }));
  const requests = [];
  const seen = [];
  let fail = false;
  let errors = 0;
  const context = vm.createContext({ console, ensureLoadMoreButton: () => ({}), updateLoadMoreButton() {},
    query: (source, ...constraints) => constraints, limit: maximum => ({ maximum }), startAfter: after => ({ after }),
    getDocs: async constraints => {
      requests.push(constraints);
      if (fail) throw new Error("offline");
      const after = constraints.find(item => item.after)?.after;
      const maximum = constraints.find(item => item.maximum).maximum;
      return { docs: rows.slice(after ? Number(after.id) + 1 : 0).slice(0, maximum) };
    } });
  vm.runInContext(`${source}; this.load = recordPager({ source: () => ({}), anchor: () => ({}), id: "test", pageSize: 3, onPage: (items, reset) => record(items, reset), onError: () => failed() });`,
    Object.assign(context, { record: (items, reset) => seen.push({ ids: items.map(item => item.id), reset }), failed: () => errors++ }));
  await context.load(true);
  fail = true; await context.load(false);
  fail = false; await context.load(false); await context.load(false);
  assert.deepEqual(seen.map(item => [...item.ids]), [["0", "1", "2"], ["3", "4", "5"], ["6", "7"]]);
  assert.equal(errors, 1);
  assert(requests.every(constraints => constraints.at(-1).maximum === 4));
  const calls = requests.length;
  await context.load(false);
  assert.equal(requests.length, calls);
});

test("history pagination does not reset payout fields and review checks are scoped to loaded orders", () => {
  assert.match(read("withdrawals.js"), /onPage:[\s\S]*?render\(false\)/);
  for (const file of ["client-dashboard.js", "freelancer-dashboard.js"]) {
    assert.match(read(file), /where\("orderId", "in", ids\)/);
    assert.doesNotMatch(read(file), /getDocs\(query\(collection\(db, "reviews"\), where\("reviewerUid", "==", uid\)\)\)/);
  }
});

test("deletion aggregates fail closed on legacy missing-status records", async () => {
  const r = runtime({ "wallets/buyer123": { available: 0 }, "depositRequests/malformed": { userUid: "buyer123" } });
  await assert.rejects(r.load("account-deletion")._test.acquireDeletion("buyer123", "buyer@example.test", null, "test-run"), error => error.code === "failed-precondition");
  assert(!r.db.rows.has("accountDeletionJobs/buyer123"));
  assert.equal(r.db.rows.get("users/buyer123").status, "active");
});

test("large closed payment histories are preserved and anonymized across cleanup pages", async () => {
  const initial = { "wallets/buyer123": { available: 0 } };
  for (let i = 0; i < 430; i++) initial[`depositRequests/payment${i}`] = { userUid: "buyer123", status: "approved", userEmail: "buyer@example.test", amount: 10 };
  const r = runtime(initial);
  await r.load("account-deletion")._test.deleteAccount("buyer123", "buyer@example.test");
  const payments = [...r.db.rows.entries()].filter(([name]) => name.startsWith("depositRequests/"));
  assert.equal(payments.length, 430);
  for (const [, payment] of payments) {
    assert.match(payment.userUid, /^deleted-/);
    assert.equal(payment.userName, "Buyer");
    assert(!("userEmail" in payment));
  }
});
test("marketplace empty pages never move the cursor to page zero", () => {
  for (const file of ["services-marketplace.js", "freelancers-marketplace.js"]) {
    const source = read(file);
    const assignment = source.match(/state\.currentPage = Math\.min\(Math\.max\(1, state\.currentPage\), Math\.max\(1, pageCount\)\);/)[0];
    const context = { state: { currentPage: 1 }, pageCount: 0 };
    vm.runInNewContext(assignment, context);
    assert.equal(context.state.currentPage, 1);
  }
});
test("public freelancer enrichment queries only published services", () => {
  assert.match(read("freelancers-marketplace.js"), /where\("ownerUid", "in", profileIds\), where\("status", "==", "published"\)/);
});
test("support reply has only the backend-trigger email producer", () => {
  const source = read("admin-operations.js");
  const save = source.slice(source.indexOf("async function saveTicket"), source.indexOf("function contentItem"));
  assert(!save.includes("sendOfficialEmail("));
  assert(save.includes("await batch.commit()"));
});
test("related service reads are limited before downloading documents", () => {
  assert.match(read("service-details.js"), /where\("category", "==", service.category \|\| ""\), limit\(4\)/);
});
test("a filter changed during loading is rerun and cannot render stale blog results", async () => {
  const source = read("blog-content.js");
  const code = source.slice(source.indexOf("let pendingPage"), source.indexOf("let searchTimer"));
  const pending = [];
  const rendered = [];
  const state = { loading: false, search: "old", category: "الكل", cursors: [null], articles: [] };
  const context = vm.createContext({ state, PAGE_SIZE: 9, grid: { dataset: { serverRendered: "true" } },
    query: (...args) => args, collection: () => ({}), db: {}, queryParts: () => [],
    getDocs: () => new Promise(resolve => pending.push(resolve)),
    getCountFromServer: async () => ({ data: () => ({ count: 1 }) }),
    render: () => rendered.push(state.articles[0]?.id), console, URL,
    location: { href: "https://piklance.com/blog.html", origin: "https://piklance.com" },
    history: { replaceState() {} }, document: { querySelector: () => null } });
  vm.runInContext(code, context);
  const first = context.loadPage(1);
  state.search = "new";
  await context.loadPage(1);
  pending.shift()({ docs: [{ id: "old", data: () => ({}) }] });
  await first;
  pending.shift()({ docs: [{ id: "new", data: () => ({}) }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(rendered, ["new"]);
});

test("client blog canonical stays on the production domain and filters reset numbered URLs", () => {
  const source = read("blog-content.js");
  const code = source.slice(source.indexOf("function syncPageUrl"), source.indexOf("async function loadPage"));
  const canonical = {};
  const urls = [];
  const state = { search: "", category: "الكل" };
  const context = vm.createContext({ state, URL,
    location: { href: "https://preview.example/blog.html?page=2", origin: "https://preview.example" },
    history: { replaceState: (_state, _title, url) => urls.push(String(url)) },
    document: { querySelector: () => canonical } });
  vm.runInContext(code, context);
  context.syncPageUrl(2);
  assert.equal(canonical.href, "https://piklance.com/blog.html?page=2");
  state.search = "تصميم";
  context.syncPageUrl(1);
  assert.equal(canonical.href, "https://piklance.com/blog.html");
  assert.equal(urls.at(-1), "https://preview.example/blog.html");
});

test("deep-linked server blog pages are not replaced with page one during client startup", async () => {
  const source = read("blog-content.js");
  const code = source.slice(source.indexOf("const serverPage ="));
  const calls = [];
  const state = {};
  const evaluate = new (Object.getPrototypeOf(async function () {}).constructor)("state", "grid", "loadPage", "PAGE_SIZE", code);
  const run = (state, grid, loadPage) => evaluate(state, grid, loadPage, 9);
  await run(state, { dataset: { serverRendered: "true", page: "2", total: "15" } }, page => calls.push(page));
  assert.equal(state.page, 2);
  assert.equal(state.total, 15);
  assert.equal(state.hasMore, false);
  assert.deepEqual(calls, []);
  await run({}, { dataset: {} }, page => calls.push(page));
  assert.deepEqual(calls, [1]);
});

test("blog client pagination keeps native links and filtered cursor buttons", () => {
  const source = read("blog-content.js");
  const code = source.slice(source.indexOf("function renderPagination()"), source.indexOf("function render()"));
  const make = tag => ({ tagName: tag.toUpperCase(), listeners: {}, addEventListener(type, handler) { this.listeners[type] = handler; } });
  const nodes = [];
  const state = { total: 15, page: 1, search: "", category: "الكل", loading: false, hasMore: true, cursors: [null] };
  const loaded = [];
  const context = vm.createContext({ state, PAGE_SIZE: 9, document: { createElement: make }, pagination: { replaceChildren: (...children) => nodes.splice(0, nodes.length, ...children) }, loadPage: page => loaded.push(page) });
  vm.runInContext(code, context);
  context.renderPagination();
  assert.equal(nodes[2].tagName, "A");
  assert.equal(nodes[2].href, "blog.html?page=2");
  let prevented = false;
  const event = { button: 0, preventDefault() { prevented = true; } };
  nodes[2].listeners.click(event);
  assert.equal(prevented, false, "Without a cursor, retain native navigation");
  state.cursors[1] = { id: "cursor" };
  nodes[2].listeners.click(event);
  assert.equal(prevented, true);
  assert.deepEqual(loaded, [2]);
  state.search = "تصميم";
  context.renderPagination();
  assert.equal(nodes[2].tagName, "BUTTON");
});
