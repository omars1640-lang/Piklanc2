// Isolated function execution: no Firebase project, real Auth, Storage or SMTP access.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
class Timestamp {
  constructor(milliseconds) { this.milliseconds = milliseconds; }
  toMillis() { return this.milliseconds; }
  valueOf() { return this.milliseconds; }
  toDate() { return new Date(this.milliseconds); }
  static fromMillis(value) { return new Timestamp(value); }
  static now() { return new Timestamp(Date.now()); }
}
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
function copy(value) {
  if (value instanceof Timestamp) return new Timestamp(value.milliseconds);
  if (value instanceof Date) return new Date(value);
  if (Buffer.isBuffer(value)) return Buffer.from(value);
  if (Array.isArray(value)) return value.map(copy);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)]));
  return value;
}
const FieldValue = {
  serverTimestamp: () => Timestamp.now(), delete: () => ({ _delete: true }), increment: value => ({ _increment: value })
};
function valueAt(data, field) { return field.split(".").reduce((item, part) => item?.[part], data); }
function database(initial) {
  const rows = new Map(Object.entries(initial).map(([key, value]) => [key, copy(value)]));
  let serial = 0; let tail = Promise.resolve();
  const db = { rows, failIndex: false, writes: [], beforeTransaction: null };
  function write(kind, key, data, options) {
    db.writes.push({ kind, key });
    if (kind === "delete") { rows.delete(key); return; }
    if (kind === "create" && rows.has(key)) throw new Error(`Document exists: ${key}`);
    if (kind === "update" && !rows.has(key)) throw new Error(`Document missing: ${key}`);
    const result = kind === "update" || options?.merge ? copy(rows.get(key) || {}) : {};
    for (const [field, value] of Object.entries(data)) {
      const parts = field.split("."); let target = result;
      for (const part of parts.slice(0, -1)) target = target[part] ||= {};
      const last = parts.at(-1);
      if (value?._delete) delete target[last];
      else if (value?._increment !== undefined) target[last] = Number(target[last] || 0) + value._increment;
      else target[last] = copy(value);
    }
    rows.set(key, result);
  }
  const snapshot = key => ({ id: key.split("/").at(-1), ref: reference(key), exists: rows.has(key), data: () => copy(rows.get(key)) });
  function reference(key) { return {
    path: key, id: key.split("/").at(-1), get: async () => snapshot(key),
    set: async (data, options) => write("set", key, data, options),
    update: async data => write("update", key, data), delete: async () => write("delete", key),
    collection: name => collection(`${key}/${name}`)
  }; }
  function collection(key, filters = [], maximum = Infinity, group = false, after = null) {
    const query = {
      doc: id => reference(`${key}/${id || `mock${String(++serial).padStart(14, "0")}`}`),
      where: (field, op, value) => collection(key, [...filters, [field, op, value]], maximum, group, after),
      limit: count => collection(key, filters, count, group, after),
      startAfter: snapshot => collection(key, filters, maximum, group, snapshot.ref.path),
      orderBy: () => query,
      get: async () => {
        if (group && db.failIndex) throw Object.assign(new Error("Missing index"), { code: 9 });
        const names = [...rows.keys()].filter(name => group ? name.split("/").at(-2) === key : name.startsWith(`${key}/`) && name.split("/").length === key.split("/").length + 1)
          .filter(name => filters.every(([field, op, value]) => {
            const item = field === "__name__" ? name.split("/").at(-1) : valueAt(rows.get(name), field);
            if (op === "==") return item === value;
            if (op === "in") return value.includes(item);
            if (op === "array-contains") return item?.includes(value);
            if (op === ">=") return item >= value;
            if (op === "<=") return item <= value;
            if (op === "<") return item < value;
            throw new Error(`Unsupported test operator ${op}`);
          }));
        const docs = names.slice(after ? names.indexOf(after) + 1 : 0).slice(0, maximum).map(snapshot);
        return { docs, size: docs.length, empty: !docs.length };
      },
      count: () => ({ get: async () => { const result = await query.get(); return { data: () => ({ count: result.size }) }; } })
    };
    return query;
  }
  function writer(transaction = false) {
    const operations = []; let written = false;
    const object = {
      get: async item => { assert(!written, "Firestore transaction cannot read after writing"); return item.get(); },
      set: (ref, data, options) => { written = true; operations.push(["set", ref.path, data, options]); },
      create: (ref, data) => { written = true; operations.push(["create", ref.path, data]); },
      update: (ref, data) => { written = true; operations.push(["update", ref.path, data]); },
      delete: ref => { written = true; operations.push(["delete", ref.path]); },
      commit: async () => {
        for (const [kind, key] of operations) {
          if (kind === "create") assert(!rows.has(key), `Existing document: ${key}`);
          if (kind === "update") assert(rows.has(key), `Missing document: ${key}`);
        }
        operations.forEach(args => write(...args));
      }
    };
    if (!transaction) object.close = object.commit;
    return object;
  }
  Object.assign(db, {
    doc: reference, collection, collectionGroup: name => collection(name, [], Infinity, true),
    batch: () => writer(), bulkWriter: () => writer(),
    recursiveDelete: async ref => { for (const key of [...rows.keys()]) if (key === ref.path || key.startsWith(`${ref.path}/`)) write("delete", key); },
    runTransaction: callback => {
      const result = tail.then(async () => {
        if (db.beforeTransaction) { const before = db.beforeTransaction; db.beforeTransaction = null; await before(); }
        const transaction = writer(true); const response = await callback(transaction); await transaction.commit(); return response;
      });
      tail = result.catch(() => {}); return result;
    }
  });
  return db;
}
function runtime(initial = {}) {
  const db = database({
    "platformMigrations/SYP_NEW_2026": { status: "completed" },
    "users/buyer123": { name: "Buyer", email: "buyer@example.test", status: "active", accountType: "buyer" },
    "users/seller123": { name: "Seller", email: "seller@example.test", status: "active", accountType: "freelancer", approvedAt: Timestamp.now() },
    "users/admin123": { name: "Admin", email: "admin@example.test", status: "active", role: "admin", adminAccessLevel: "super_admin" },
    "users/admin456": { name: "Admin 2", email: "admin2@example.test", status: "active", role: "admin", adminAccessLevel: "super_admin" },
    "wallets/buyer123": { available: 100, held: 0 }, "wallets/seller123": { available: 50, pendingWithdrawal: 0 },
    "services/service123": { status: "published", ownerUid: "seller123", ownerName: "Seller", title: "Test service", price: 10, deliveryDays: 1 },
    ...initial
  });
  const files = new Map([["payout-qr/seller123/sham_cash/qr.png", { size: 100, contentType: "image/png", generation: "1" }]]);
  const storage = { copies: [], deletedPrefixes: [], failPrefix: "", failCopy: false };
  const bucket = {
    file: (name, options) => ({
      name, getMetadata: async () => { if (!files.has(name)) throw Object.assign(new Error("Missing file"), { code: 404 }); return [copy(files.get(name))]; },
      exists: async () => [files.has(name)],
      download: async () => [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])],
      copy: async target => {
        if (storage.failCopy) throw new Error("Storage unavailable");
        assert.equal(options.generation, "1", "Source generation must be pinned");
        storage.copies.push(target.name); files.set(target.name, copy(files.get(name)));
      },
      delete: async () => files.delete(name)
    }),
    deleteFiles: async ({ prefix }) => {
      if (prefix === storage.failPrefix) throw new Error("Temporary Storage failure");
      storage.deletedPrefixes.push(prefix); for (const name of [...files.keys()]) if (name.startsWith(prefix)) files.delete(name);
    }
  };
  const auth = { deleted: [], fail: false, deleteUser: async uid => { if (auth.fail) throw new Error("Auth unavailable"); auth.deleted.push(uid); }, revokeRefreshTokens: async () => {} };
  const smtp = { sent: [], error: null, sendMail: async mail => { if (smtp.error) throw smtp.error; smtp.sent.push(mail); return { messageId: mail.messageId }; } };
  const deps = {
    "nodemailer": { createTransport: () => smtp },
    "firebase-functions/params": { defineSecret: name => ({ value: () => name === "SMTP_USER" ? "info@piklance.com" : "test-only" }) },
    "firebase-functions/v2/firestore": { onDocumentCreated: (options, handler) => handler, onDocumentWritten: (options, handler) => handler },
    "firebase-admin/app": { getApps: () => [{}], initializeApp() {} },
    "firebase-admin/firestore": { getFirestore: () => db, FieldValue, Timestamp, FieldPath: { documentId: () => "__name__" } },
    "firebase-admin/storage": { getStorage: () => ({ bucket: () => bucket }) },
    "firebase-admin/auth": { getAuth: () => auth },
    "firebase-functions/v2/https": { HttpsError, onCall: (options, handler) => handler },
    "firebase-functions/v2/scheduler": { onSchedule: (options, handler) => handler }
  };
  const modules = new Map();
  function load(name) {
    if (modules.has(name)) return modules.get(name).exports;
    const module = { exports: {} }; modules.set(name, module);
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../lib", `${name}.js`), "utf8"), {
      module, exports: module.exports, console, Buffer, URL, process: { env: {} },
      require: key => key.startsWith("./") ? load(key.slice(2)) : deps[key] || require(key)
    }, { filename: `${name}.js` });
    return module.exports;
  }
  const request = (uid, data = {}) => ({ auth: { uid, token: { email_verified: true, email: db.rows.get(`users/${uid}`)?.email || "buyer@example.test", auth_time: Math.floor(Date.now() / 1000) } }, data });
  return { db, load, request, files, storage, auth, smtp, Timestamp };
}
module.exports = { runtime, Timestamp };
