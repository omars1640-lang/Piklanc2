const test = require("node:test");
const assert = require("node:assert/strict");
assert.match(process.env.FIRESTORE_EMULATOR_HOST || "", /^127\.0\.0\.1:\d+$/);
process.env.GCLOUD_PROJECT = "demo-piklance-critical";
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: "demo-piklance-critical" });
const helpers = require("../lib/helpers");
const orders = require("../lib/orders");
const deletion = require("../lib/account-deletion");
assert.equal(helpers.db.projectId, "demo-piklance-critical", "Never run against a production database");
const req = (uid, data) => ({ auth: { uid, token: { email_verified: true, email: `${uid}@example.test` } }, data });
const buyer = "realbuyer123", seller = "realseller123", admin = "realadmin123";
const operationId = "emulator-intent-123456789";
const evidence = new Map();
const originalStorage = helpers.storageBucket;
const originalAssertion = helpers.assertStorageObject;
let wallet;
try {
  // Only Storage is mocked; native-realm Firestore transactions run exactly as in production.
  helpers.assertStorageObject = async file => ({ path: file, contentType: "image/png", size: 8, generation: "1" });
  helpers.storageBucket = () => ({ file: name => ({
      name, copy: async target => evidence.set(target.name, true),
      getMetadata: async () => [{ size: 8, contentType: "image/png", generation: "1" }],
      delete: async () => evidence.delete(name)
  }) });
  wallet = require("../lib/wallet");
} finally {
  helpers.storageBucket = originalStorage;
  helpers.assertStorageObject = originalAssertion;
}

test("financial functions use real emulator transactions under contention", async t => {
  const cleared = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-piklance-critical/databases/(default)/documents`, { method: "DELETE" });
  assert.equal(cleared.status, 200);
  const rows = {
    [`users/${buyer}`]: { name: "Buyer", email: `${buyer}@example.test`, status: "active", accountType: "buyer" },
    [`users/${seller}`]: { name: "Seller", email: `${seller}@example.test`, status: "active", accountType: "freelancer" },
    [`users/${admin}`]: { name: "Admin", status: "active", role: "admin", adminAccessLevel: "super_admin" },
    [`wallets/${buyer}`]: { available: 100, held: 0 }, [`wallets/${seller}`]: { available: 50, pendingWithdrawal: 0 },
    "services/realservice123": { title: "Service", ownerUid: seller, ownerName: "Seller", status: "published", price: 10, deliveryDays: 1 },
    "platformMigrations/SYP_NEW_2026": { status: "completed" }
  };
  const writer = helpers.db.bulkWriter();
  Object.entries(rows).forEach(([name, data]) => writer.set(helpers.db.doc(name), data));
  await writer.close();
  let orderId;
  await t.test("concurrent legacy referral approvals award the fifth referral exactly once", async () => {
    const approve = require("../lib/admin-users").reviewFreelancerApplication;
    for (let index = 0; index < 3; index++) await helpers.db.doc(`referrals/prior_${index}`).set({ inviterUid: buyer, status: "approved" });
    for (let index = 0; index < 2; index++) await helpers.db.doc(`users/newapplicant${index}`).set({ name: "Applicant", accountType: "freelancer", status: "pending", referredByUid: buyer });
    await Promise.all([0, 1].map(index => approve.run(req(admin, { userId: `newapplicant${index}`, action: "approve" }))));
    assert.equal((await helpers.db.doc(`referralCounters/${buyer}`).get()).data().approvedCount, 5);
    assert.equal((await helpers.db.doc(`userBenefits/${buyer}_referral_1`).get()).data().referralMilestone, 5);
  });
  await t.test("safe admin summaries serialize timestamps and count actual completed orders", async () => {
    await helpers.db.doc(`users/${seller}`).update({ createdAt: helpers.Timestamp.now(), idNumber: "private-test-identity" });
    await helpers.db.doc("users/summarystaff").set({ role: "admin", status: "active", adminRoleId: "summaries", adminAccessLevel: "staff" });
    await helpers.db.doc("adminRoles/summaries").set({ active: true, permissions: ["users.view", "ranks.manage"] });
    const summary = await require("../lib/admin-data").getAdminUserSummaries.run(req("summarystaff", { userId: seller }));
    assert(!("idNumber" in summary.users[0]));
    assert.equal(typeof summary.users[0].createdAt, "string");
    assert.equal(summary.users[0].completedServicesCount, 0);
  });
  await t.test("concurrent same-intent purchases debit and create once", async () => {
    const requests = await Promise.all(Array.from({ length: 4 }, () => orders.createWalletOrder.run(req(buyer, { serviceId: "realservice123", operationId }))));
    assert.equal(new Set(requests.map(item => item.orderId)).size, 1); orderId = requests[0].orderId;
    assert.equal((await helpers.db.doc(`wallets/${buyer}`).get()).data().available, 90);
    assert.equal((await helpers.db.collection("orders").where("buyerUid", "==", buyer).get()).size, 1);
  });
  await t.test("opening and settling a dispute are atomic and settlement retries do not mint money", async () => {
    await orders.disputeWalletOrder.run(req(buyer, { orderId, reason: "Review required" }));
    assert((await helpers.db.doc(`supportTickets/dispute_${orderId}`).get()).exists);
    await Promise.all(Array.from({ length: 3 }, () => orders.resolveWalletDispute.run(req(admin, { orderId, decision: "refund", reason: "Evidence reviewed" }))));
    const balance = (await helpers.db.doc(`wallets/${buyer}`).get()).data();
    assert.equal(balance.available, 100); assert.equal(balance.held, 0);
  });
  await t.test("concurrent withdrawals reserve once and losing proof copies are cleaned", async () => {
    const input = { operationId, amount: 10, providerId: "sham_cash", holderName: "Test Full Name", walletNumber: "123456789", qrPath: `payout-qr/${seller}/sham_cash/qr.png` };
    const requests = await Promise.all(Array.from({ length: 4 }, () => wallet.requestWithdrawal.run(req(seller, input))));
    assert.equal(new Set(requests.map(item => item.requestId)).size, 1);
    const balance = (await helpers.db.doc(`wallets/${seller}`).get()).data();
    assert.equal(balance.available, 40); assert.equal(balance.pendingWithdrawal, 10); assert.equal(evidence.size, 1);
  });
  await t.test("a deletion transaction makes subsequent financial transactions fail closed", async () => {
    await helpers.db.doc(`wallets/${buyer}`).set({ available: 0, held: 0 });
    await deletion._test.acquireDeletion(buyer, `${buyer}@example.test`, null, "emulator-delete-run");
    await assert.rejects(orders.createWalletOrder.run(req(buyer, { serviceId: "realservice123", operationId: `${operationId}-new` })), error => error.code === "permission-denied");
    assert.equal((await helpers.db.doc(`wallets/${buyer}`).get()).data().available, 0);
  });
});
