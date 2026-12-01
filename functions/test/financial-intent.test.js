const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { runtime } = require("./support/workflow-runtime.cjs");
function browser(storage = new Map(), unavailable = false) {
  let counter = 0;
  const context = vm.createContext({
    crypto: { randomUUID: () => `mock-${Math.random()}-${++counter}` },
    sessionStorage: {
      getItem: key => { if (unavailable) throw new Error("No storage"); return storage.get(key); },
      setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key)
    }
  });
  const code = fs.readFileSync(path.resolve(__dirname, "../../js/financial-intent.js"), "utf8").replaceAll("export function", "function");
  vm.runInContext(`${code}\nglobalThis.api = { financialIntent, completeFinancialIntent };`, context);
  return context.api;
}
test("browser retains a payment intent across failures and refresh until acknowledged", () => {
  const storage = new Map(); const first = browser(storage);
  const id = first.financialIntent("buyer:service", { serviceId: "service123" });
  assert.equal(first.financialIntent("buyer:service", { serviceId: "service123" }), id);
  const refreshed = browser(storage);
  assert.equal(refreshed.financialIntent("buyer:service", { serviceId: "service123" }), id);
  refreshed.completeFinancialIntent("buyer:service");
  assert.notEqual(refreshed.financialIntent("buyer:service", { serviceId: "service123" }), id);
});
test("changed withdrawal input gets a new intent and restricted storage retains in-memory retries", () => {
  const api = browser(new Map(), true);
  const id = api.financialIntent("seller:withdraw", { amount: 10 });
  assert.equal(api.financialIntent("seller:withdraw", { amount: 10 }), id);
  assert.notEqual(api.financialIntent("seller:withdraw", { amount: 11 }), id);
});
test("server intent IDs are scoped to operation kind and user, and reject missing IDs", () => {
  const { financialRequestId } = runtime().load("helpers");
  const id = "test-intent-123456789";
  assert.equal(financialRequestId("order", "buyer123", id), financialRequestId("order", "buyer123", id));
  assert.notEqual(financialRequestId("order", "buyer123", id), financialRequestId("order", "other123", id));
  assert.notEqual(financialRequestId("order", "buyer123", id), financialRequestId("withdraw", "buyer123", id));
  assert.throws(() => financialRequestId("order", "buyer123", ""));
});
