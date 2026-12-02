const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = name => fs.readFileSync(path.resolve(__dirname, "../../js", name), "utf8");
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
    render: () => rendered.push(state.articles[0]?.id), console });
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
