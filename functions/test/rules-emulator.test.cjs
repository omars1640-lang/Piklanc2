// This file deliberately runs separately from unit tests and refuses non-local endpoints.
const test = require("node:test");
const assert = require("node:assert/strict");
const project = "demo-piklance-critical";
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
const storageHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
assert.match(firestoreHost || "", /^127\.0\.0\.1:\d+$/, "Start the demo Firestore emulator first");
assert.match(storageHost || "", /^127\.0\.0\.1:\d+$/, "Start the demo Storage emulator first");
const root = `projects/${project}/databases/(default)/documents`;
function token(uid) {
  const now = Math.floor(Date.now() / 1000);
  return `${Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url")}.${Buffer.from(JSON.stringify({
    iss: `https://securetoken.google.com/${project}`, aud: project, sub: uid, user_id: uid,
    iat: now, exp: now + 3600, auth_time: now, email: `${uid}@example.test`, email_verified: true,
    firebase: { sign_in_provider: "password", identities: { email: [`${uid}@example.test`] } }
  })).toString("base64url")}.`;
}
function encode(value) {
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") return { integerValue: String(value) };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  return { mapValue: { fields: fields(value) } };
}
const fields = value => Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)]));
async function api(route, { uid, method = "GET", body, owner = false } = {}) {
  const response = await fetch(`http://${firestoreHost}/v1/${route}`, {
    method, headers: { "content-type": "application/json", ...(owner || uid ? { authorization: `Bearer ${owner ? "owner" : token(uid)}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
async function seed(name, value) { assert.equal((await api(`${root}/${name}`, { method: "PATCH", owner: true, body: { fields: fields(value) } })).status, 200); }
async function commit(uid, name, data, timestamps = [], mask = null) {
  const update = { update: { name: `${root}/${name}`, fields: fields(data) } };
  if (timestamps.length) update.updateTransforms = timestamps.map(fieldPath => ({ fieldPath, setToServerValue: "REQUEST_TIME" }));
  if (mask) update.updateMask = { fieldPaths: mask };
  return api(`${root}:commit`, { uid, method: "POST", body: { writes: [update] } });
}
async function storedImage(uid, name, owner = false) {
  const boundary = "piklance-rules-test-boundary";
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${JSON.stringify({ name, contentType: "image/png" })}\r\n--${boundary}\r\nContent-Type: image/png\r\n\r\n`),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);
  const response = await fetch(`http://${storageHost}/v0/b/${project}.appspot.com/o?name=${encodeURIComponent(name)}&uploadType=media`, {
    method: "POST", headers: { authorization: `Bearer ${owner ? "owner" : token(uid)}`, "content-type": `multipart/related; boundary=${boundary}`, "x-goog-upload-protocol": "multipart" }, body
  });
  return { status: response.status, body: await response.text() };
}
const allowed = result => assert.equal(result.status, 200, JSON.stringify(result.body));
const denied = result => assert.equal(result.status, 403, JSON.stringify(result.body));

test("Firestore and Storage enforce deletion fences without breaking ordinary flows", async t => {
  const cleared = await fetch(`http://${firestoreHost}/emulator/v1/projects/${project}/databases/(default)/documents`, { method: "DELETE" });
  assert.equal(cleared.status, 200, "Only the hardcoded local demo database is reset");
  await seed("users/buyer123", { name: "Buyer", status: "active", accountType: "buyer", email: "buyer123@example.test" });
  await seed("users/seller123", { name: "Seller", status: "active", accountType: "freelancer", email: "seller123@example.test" });
  await seed("users/admin123", { name: "Admin", status: "active", role: "admin", adminAccessLevel: "super_admin" });
  await seed("users/staff123", { name: "Support", status: "active", role: "admin", adminAccessLevel: "staff", adminRoleId: "support" });
  await seed("adminRoles/support", { active: true, permissions: ["support.view", "support.reply"] });
  await seed("users/locked123", { name: "Locked", status: "active", accountType: "freelancer", email: "locked123@example.test" });
  await seed("accountDeletionJobs/locked123", { status: "running" });
  await seed("accountDeletionJobs/removed123", { status: "completed" });
  await seed("services/service123", { status: "published", ownerUid: "seller123", title: "Public service" });
  await seed("wallets/buyer123", { available: 100 });

  await t.test("public services and private account reads retain their intended access", async () => {
    allowed(await api(`${root}/services/service123`));
    allowed(await api(`${root}/users/buyer123`, { uid: "buyer123" }));
    denied(await api(`${root}/users/buyer123`));
    denied(await api(`${root}/users/seller123`, { uid: "buyer123" }));
  });
  await t.test("clients cannot write money or grant themselves admin privileges", async () => {
    denied(await commit("buyer123", "wallets/buyer123", { available: 999 }, [], ["available"]));
    denied(await commit("buyer123", "users/buyer123", { role: "admin" }, [], ["role"]));
    denied(await commit("buyer123", "orders/order123", { status: "completed" }));
    denied(await api(`${root}/wallets/buyer123`, { uid: "staff123" }));
  });
  await t.test("users.view staff cannot download identity-bearing user documents", async () => {
    await seed("users/userviewer", { role: "admin", status: "active", adminRoleId: "user_viewer", adminAccessLevel: "staff" });
    await seed("adminRoles/user_viewer", { active: true, permissions: ["users.view"] });
    denied(await api(`${root}/users/seller123`, { uid: "userviewer" }));
    allowed(await api(`${root}/users/seller123`, { uid: "admin123" }));
  });
  await t.test("registration settings cannot be bypassed through direct Firestore writes", async () => {
    await seed("platformSettings/general", { registrationsEnabled: false, freelancerApplicationsEnabled: true });
    const buyer = { name: "New Buyer", email: "newbuyer123@example.test", accountType: "buyer", status: "active" };
    denied(await commit("newbuyer123", "users/newbuyer123", buyer, ["createdAt"]));
    await seed("platformSettings/general", { registrationsEnabled: true, freelancerApplicationsEnabled: false });
    denied(await commit("newfreelancer123", "users/newfreelancer123", { name: "New Freelancer", email: "newfreelancer123@example.test", accountType: "freelancer", status: "pending" }, ["createdAt"]));
    allowed(await commit("newbuyer123", "users/newbuyer123", buyer, ["createdAt"]));
    await seed("platformSettings/general", { registrationsEnabled: true, freelancerApplicationsEnabled: true });
  });
  await t.test("active users can update their own ordinary profile", async () => {
    allowed(await commit("buyer123", "users/buyer123", { name: "Buyer Updated" }, [], ["name"]));
    await seed("users/buyer123", { name: "Buyer", status: "active", accountType: "buyer", email: "buyer123@example.test" });
  });
  await t.test("normal chat creation and messaging remain below rule lookup limits", async () => {
    allowed(await commit("buyer123", "chats/chat123", {
      participantUids: ["buyer123", "seller123"], participantNames: { buyer123: "Buyer", seller123: "Seller" },
      participantTypes: { buyer123: "buyer", seller123: "freelancer" }, unreadCounts: { buyer123: 0, seller123: 0 },
      lastMessage: "", lastMessageType: "text", lastSenderUid: "", currencyVersion: "SYP_NEW_2026"
    }, ["createdAt", "lastUpdated"]));
    allowed(await commit("buyer123", "chats/chat123/messages/message123", { senderUid: "buyer123", text: "Test message", type: "text", readBy: ["buyer123"] }, ["timestamp"]));
  });
  await t.test("locked users cannot update profiles or recreate account files with unexpired tokens", async () => {
    denied(await commit("locked123", "users/locked123", { name: "Changed" }, [], ["name"]));
    denied(await commit("removed123", "users/removed123", { name: "Removed", email: "removed123@example.test", status: "active", accountType: "buyer" }, ["createdAt"]));
    denied(await api(`${root}/accountDeletionJobs/locked123`, { uid: "locked123" }));
  });
  await t.test("administrative badges, benefits and notifications cannot recreate deleting-account data", async () => {
    const notification = { title: "Test", body: "Test notification", link: "profile.html", type: "support_update", read: false };
    allowed(await commit("admin123", "notifications/buyer123/items/notice123", notification, ["createdAt"]));
    denied(await commit("admin123", "notifications/locked123/items/notice123", notification, ["createdAt"]));
    allowed(await commit("admin123", "userBadges/buyer_badge", { uid: "buyer123", badgeId: "friends" }));
    denied(await commit("admin123", "userBadges/locked_badge", { uid: "locked123", badgeId: "friends" }));
    denied(await commit("admin123", "accountBenefits/locked123", { active: true, commissionDiscountPercent: 50 }));
  });
  await t.test("normal QR uploads still work, while locked and removed users cannot upload", async () => {
    allowed(await storedImage("seller123", "payout-qr/seller123/sham_cash/qr.png"));
    denied(await storedImage("locked123", "payout-qr/locked123/sham_cash/qr.png"));
    denied(await storedImage("removed123", "identity/removed123/front"));
  });
});
