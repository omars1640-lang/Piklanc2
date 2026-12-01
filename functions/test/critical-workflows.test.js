const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { runtime, Timestamp } = require("./support/workflow-runtime.cjs");
const operationId = "retry-intent-123456789";
const withdrawal = { amount: 10, providerId: "sham_cash", holderName: "Test Full Name", walletNumber: "123456789", qrPath: "payout-qr/seller123/sham_cash/qr.png", operationId };
const deposit = { userUid: "buyer123", userName: "Buyer", userEmail: "buyer@example.test", amount: 10, status: "pending", reference: "DEP-TEST" };
const disputed = { buyerUid: "buyer123", freelancerUid: "seller123", total: 10, platformFeeAmount: 2, freelancerAmount: 8, payment: { method: "wallet" }, status: "disputed", escrow: { status: "disputed" }, dispute: { status: "open" }, reference: "ORD-TEST" };

test("purchase retries, including concurrent calls, fund exactly one order", async () => {
  const r = runtime(); const orders = r.load("orders"); const req = r.request("buyer123", { serviceId: "service123", operationId });
  const [first, second] = await Promise.all([orders.createWalletOrder(req), orders.createWalletOrder(req)]);
  assert.equal(first.orderId, second.orderId); assert.equal(r.db.rows.get("wallets/buyer123").available, 90);
  assert.equal([...r.db.rows.keys()].filter(key => key.startsWith("orders/")).length, 1);
  await r.db.doc("services/service123").update({ status: "paused" });
  assert.equal((await orders.createWalletOrder(req)).orderId, first.orderId, "A committed retry survives later service unpublication");
  const other = r.request("buyer123", { serviceId: "service456", operationId });
  await assert.rejects(orders.createWalletOrder(other), error => error.code === "already-exists");
});

test("a separate purchase intent still creates a legitimate second order", async () => {
  const r = runtime(); const orders = r.load("orders");
  for (const id of [operationId, `${operationId}-new`]) await orders.createWalletOrder(r.request("buyer123", { serviceId: "service123", operationId: id }));
  assert.equal(r.db.rows.get("wallets/buyer123").available, 80);
});

test("withdrawal pins QR evidence and concurrent retries reserve only once", async () => {
  const r = runtime(); const wallet = r.load("wallet");
  const [first, second] = await Promise.all([wallet.requestWithdrawal(r.request("seller123", withdrawal)), wallet.requestWithdrawal(r.request("seller123", withdrawal))]);
  assert.equal(first.requestId, second.requestId);
  assert.equal(r.db.rows.get("wallets/seller123").available, 40);
  assert.equal(r.db.rows.get("wallets/seller123").pendingWithdrawal, 10);
  const record = r.db.rows.get(`withdrawalRequests/${first.requestId}`);
  assert(r.files.has(record.payout.qrPath));
  assert.equal([...r.files.keys()].filter(name => name.startsWith("payout-evidence/")).length, 1, "Losing copies are cleaned without deleting winning proof");
  await assert.rejects(wallet.requestWithdrawal(r.request("seller123", { ...withdrawal, amount: 11 })), error => error.code === "already-exists");
});

test("failed withdrawal leaves neither a reservation nor orphan evidence", async () => {
  const r = runtime({ "wallets/seller123": { available: 0 } });
  await assert.rejects(r.load("wallet").requestWithdrawal(r.request("seller123", withdrawal)));
  assert.equal(r.db.rows.get("wallets/seller123").available, 0);
  assert.equal([...r.files.keys()].filter(name => name.startsWith("payout-evidence/")).length, 0);
  assert.equal([...r.db.rows.keys()].filter(name => name.startsWith("withdrawalRequests/")).length, 0);
});

test("Storage failure cannot reserve withdrawal money", async () => {
  const r = runtime(); r.storage.failCopy = true;
  await assert.rejects(r.load("wallet").requestWithdrawal(r.request("seller123", withdrawal)));
  assert.equal(r.db.rows.get("wallets/seller123").available, 50);
});

test("withdrawal claim belongs to one admin and completion needs real transfer reference", async () => {
  const r = runtime(); const wallet = r.load("wallet"); const { requestId } = await wallet.requestWithdrawal(r.request("seller123", withdrawal));
  const review = (uid, action, extra = {}) => wallet.reviewWithdrawalRequest(r.request(uid, { requestId, action, ...extra }));
  await assert.rejects(review("admin123", "paid", { transferReference: "CASH1234" }));
  await review("admin123", "processing"); await review("admin123", "processing");
  await assert.rejects(review("admin456", "processing"));
  await assert.rejects(review("admin456", "paid", { transferReference: "CASH1234" }));
  await assert.rejects(review("admin456", "reject", { reason: "Test reject", confirmedNotTransferred: true }));
  await assert.rejects(review("admin123", "paid"));
  await review("admin123", "paid", { transferReference: "CASH1234" });
  await assert.rejects(review("admin123", "paid", { transferReference: "CASH1234" }));
  assert.equal(r.db.rows.get("wallets/seller123").pendingWithdrawal, 0);
  assert.equal(r.db.rows.get("wallets/seller123").lifetimeWithdrawals, 10);
});

test("rejecting a processing withdrawal requires explicit non-transfer confirmation and refunds once", async () => {
  const r = runtime(); const wallet = r.load("wallet"); const { requestId } = await wallet.requestWithdrawal(r.request("seller123", withdrawal));
  await wallet.reviewWithdrawalRequest(r.request("admin123", { requestId, action: "processing" }));
  const req = { requestId, action: "reject", reason: "Wallet mismatch" };
  await assert.rejects(wallet.reviewWithdrawalRequest(r.request("admin123", req)));
  await wallet.reviewWithdrawalRequest(r.request("admin123", { ...req, confirmedNotTransferred: true }));
  assert.equal(r.db.rows.get("wallets/seller123").available, 50);
  await assert.rejects(wallet.reviewWithdrawalRequest(r.request("admin123", { ...req, confirmedNotTransferred: true })));
});

test("dispute and its support ticket are created atomically and repeated opening is harmless", async () => {
  const r = runtime({ "orders/order123": { ...disputed, status: "delivered", escrow: { status: "review_hold" } } });
  const req = r.request("buyer123", { orderId: "order123", reason: "Delivery differs" });
  await r.load("orders").disputeWalletOrder(req); await r.load("orders").disputeWalletOrder(req);
  assert.equal(r.db.rows.get("orders/order123").status, "disputed");
  assert.equal(r.db.rows.get("supportTickets/dispute_order123").orderId, "order123");
  assert.equal([...r.db.rows.keys()].filter(key => key.startsWith("supportTickets/")).length, 1);
});

for (const decision of ["refund", "release"]) test(`dispute ${decision} conserves money and cannot settle twice`, async () => {
  const r = runtime({ "orders/order123": disputed, "wallets/buyer123": { available: 90, held: 10 }, "wallets/seller123": { available: 0 } });
  const orders = r.load("orders"); const req = r.request("admin123", { orderId: "order123", decision, reason: "Reviewed delivery evidence" });
  await orders.resolveWalletDispute(req); await orders.resolveWalletDispute(req);
  assert.equal(r.db.rows.get("wallets/buyer123").held, 0);
  assert.equal(r.db.rows.get("wallets/buyer123").available, decision === "refund" ? 100 : 90);
  assert.equal(r.db.rows.get("wallets/seller123").available, decision === "release" ? 8 : 0);
  const ledger = [...r.db.rows].filter(([key]) => key.startsWith("walletLedger/"));
  assert.equal(ledger.length, decision === "release" ? 2 : 1);
  await assert.rejects(orders.resolveWalletDispute(r.request("admin123", { ...req.data, decision: decision === "refund" ? "release" : "refund" })));
});

test("ordinary and support-only users cannot settle disputes", async () => {
  const r = runtime({ "orders/order123": disputed, "users/staff123": { role: "admin", status: "active", adminRoleId: "support", adminAccessLevel: "staff" }, "adminRoles/support": { permissions: ["support.reply"] } });
  for (const uid of ["buyer123", "seller123", "staff123"]) await assert.rejects(r.load("orders").resolveWalletDispute(r.request(uid, { orderId: "order123", decision: "refund", reason: "Test reason" })), error => error.code === "permission-denied");
});

test("activation cannot approve pending or rejected freelancers", async () => {
  for (const status of ["pending", "rejected"]) {
    const r = runtime({ "users/seller123": { status, accountType: "freelancer" } });
    await assert.rejects(r.load("admin-users").setUserStatus(r.request("admin123", { userId: "seller123", status: "active" })));
    assert.equal(r.db.rows.get("users/seller123").status, status);
  }
});

test("verified and previously active legacy freelancers can be suspended then reactivated", async () => {
  const r = runtime(); const admin = r.load("admin-users");
  await r.db.doc("users/seller123").update({ approvedAt: { _delete: true } });
  await admin.setUserStatus(r.request("admin123", { userId: "seller123", status: "suspended", reason: "Test suspension" }));
  await admin.setUserStatus(r.request("admin123", { userId: "seller123", status: "active" }));
  assert.equal(r.db.rows.get("users/seller123").status, "active");
});

test("missing deletion indexes fail before any data or account state is changed", async () => {
  const r = runtime({ "wallets/buyer123": { available: 0 } }); r.db.failIndex = true;
  await assert.rejects(r.load("account-deletion")._test.deleteAccount("buyer123", "buyer@example.test"), error => error.code === "failed-precondition");
  assert.equal(r.db.writes.length, 0); assert.equal(r.auth.deleted.length, 0);
});

test("deletion refuses live financial balances before locking an account", async () => {
  const r = runtime();
  await assert.rejects(r.load("account-deletion")._test.deleteAccount("buyer123", "buyer@example.test"));
  assert(!r.db.rows.has("accountDeletionJobs/buyer123"));
});

test("deletion lock fences financial mutations from already-open sessions", async () => {
  const r = runtime({ "wallets/buyer123": { available: 0 }, "wallets/seller123": { available: 0 }, "depositRequests/deposit123": { ...deposit, status: "approved" } });
  const deletion = r.load("account-deletion");
  await deletion._test.acquireDeletion("buyer123", "buyer@example.test", null, "run-1");
  const orders = r.load("orders"); const wallet = r.load("wallet");
  await assert.rejects(orders.createWalletOrder(r.request("buyer123", { serviceId: "service123", operationId })));
  await r.db.doc("depositRequests/deposit123").update({ status: "pending" });
  await assert.rejects(wallet.reviewDepositRequest(r.request("admin123", { requestId: "deposit123", decision: "approve" })));
  assert.equal(r.db.rows.get("wallets/buyer123").available, 0);
  await assert.rejects(deletion._test.acquireDeletion("buyer123", "buyer@example.test", null, "run-2"));
});

test("transaction-level account guard catches a deletion that starts after outer profile validation", async () => {
  const r = runtime(); r.db.beforeTransaction = async () => r.db.doc("accountDeletionJobs/buyer123").set({ status: "running" });
  await assert.rejects(r.load("orders").createWalletOrder(r.request("buyer123", { serviceId: "service123", operationId })));
  assert.equal(r.db.rows.get("wallets/buyer123").available, 100);
});

test("failed cleanup resumes with the same anonymous financial identity and retains owner names", async () => {
  const r = runtime({ "wallets/buyer123": { available: 0 }, "orders/order123": { ...disputed, status: "completed", buyerName: "Buyer", buyerEmail: "buyer@example.test" }, "depositRequests/deposit123": { ...deposit, status: "approved" }, "users/buyer123": { status: "active", accountType: "buyer", name: "Buyer", email: "buyer@example.test" } });
  const deletion = r.load("account-deletion"); r.storage.failPrefix = "identity/buyer123/";
  await assert.rejects(deletion._test.deleteAccount("buyer123", "buyer@example.test", { id: "admin123", reason: "Requested removal" }));
  const job = r.db.rows.get("accountDeletionJobs/buyer123");
  assert.equal(job.stage, "storage"); assert.equal(r.db.rows.get("users/buyer123").status, "deleting");
  assert.equal(r.db.rows.get("orders/order123").buyerUid, job.deletedUid);
  r.storage.failPrefix = "";
  await deletion._test.deleteAccount("buyer123", "buyer@example.test");
  assert(!r.db.rows.has("users/buyer123")); assert.equal(r.db.rows.get("accountDeletionJobs/buyer123").status, "completed");
  assert.equal(r.db.rows.get("orders/order123").buyerName, "Buyer");
  assert.equal(r.db.rows.get("depositRequests/deposit123").userName, "Buyer");
  assert(!r.db.rows.get("depositRequests/deposit123").userEmail);
  assert(!r.db.rows.get("accountDeletionJobs/buyer123").email);
  assert.equal(r.db.rows.get("orders/order123").buyerUid, job.deletedUid);
  assert.equal([...r.db.rows.keys()].filter(key => key.startsWith("adminAuditLogs/delete_user_")).length, 1);
});

test("Auth failure is recoverable without a remaining wallet or repeated financial mutation", async () => {
  const r = runtime({ "wallets/buyer123": { available: 0 } }); r.auth.fail = true;
  const deletion = r.load("account-deletion");
  await assert.rejects(deletion._test.deleteAccount("buyer123", "buyer@example.test"));
  assert.equal(r.db.rows.get("accountDeletionJobs/buyer123").stage, "auth");
  r.auth.fail = false; await deletion._test.deleteAccount("buyer123", "buyer@example.test");
  assert.equal(r.db.rows.get("accountDeletionJobs/buyer123").status, "completed");
});

test("deleted-user tokens are fenced in both rule sets and required cleanup indexes are versioned", () => {
  const root = path.resolve(__dirname, "../..");
  for (const file of ["firestore.rules", "storage.rules"]) assert.match(fs.readFileSync(path.join(root, file), "utf8"), /function signedIn\(\)[\s\S]*?accountDeletionJobs/);
  const indexes = JSON.parse(fs.readFileSync(path.join(root, "firestore.indexes.json"), "utf8"));
  for (const [collectionGroup, fieldPath] of [["likes", "userUid"], ["comments", "authorUid"], ["services", "sellerUid"]]) {
    assert(indexes.fieldOverrides.some(item => item.collectionGroup === collectionGroup && item.fieldPath === fieldPath && item.indexes.some(index => index.queryScope === "COLLECTION_GROUP")));
  }
});
