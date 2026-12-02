const { onCall } = require("firebase-functions/v2/https");
const { REGION, HttpsError, cleanText, db, requireAdmin } = require("./helpers");

const SUMMARY_FIELDS = [
  "name", "email", "accountType", "status", "specialty", "rank", "manualRank",
  "createdAt", "referralCode", "earlyAccess", "phone", "role", "avatarUrl", "avatarPath", "approvedAt", "rejectionReason"
];

exports.getAdminUserSummaries = onCall({ region: REGION, enforceAppCheck: process.env.ENFORCE_APP_CHECK === "true" }, async request => {
  const admin = await requireAdmin(request, ["overview.view", "users.view", "verifications.view", "ranks.manage", "promotions.manage", "services.moderate"]);
  const full = admin.adminAccessLevel === "super_admin" || !admin.adminRoleId;
  const role = full ? null : await db.doc(`adminRoles/${admin.adminRoleId}`).get();
  const permissions = role?.data()?.permissions || [];
  const may = permission => full || permissions.includes(permission);
  const userId = cleanText(request.data?.userId, 128);
  const cursor = cleanText(request.data?.cursor, 128);
  if ([userId, cursor].some(value => value && !/^[A-Za-z0-9_-]{1,128}$/.test(value))) {
    throw new HttpsError("invalid-argument", "معرف المستخدم أو مؤشر الصفحة غير صالح.");
  }
  if (!userId && !["overview.view", "users.view", "verifications.view", "ranks.manage", "promotions.manage"].some(may)) {
    throw new HttpsError("permission-denied", "لا تملك صلاحية عرض قائمة المستخدمين.");
  }
  const fields = [...SUMMARY_FIELDS, ...(may("verifications.view") ? ["idNumber", "idName", "idFrontPath", "idBackPath"] : [])];
  let source = db.collection("users").orderBy("createdAt", "desc");
  if (cursor && !userId) {
    const previous = await db.doc(`users/${cursor}`).get();
    if (!previous.exists) throw new HttpsError("failed-precondition", "حدّث قائمة المستخدمين ثم حاول مجدداً.");
    source = source.startAfter(previous);
  }
  const snapshot = userId ? { docs: [await db.doc(`users/${userId}`).get()].filter(item => item.exists) } : await source.limit(31).get();
  const documents = snapshot.docs.slice(0, 30);
  return {
    hasMore: !userId && snapshot.docs.length > 30,
    cursor: documents.at(-1)?.id || null,
    users: await Promise.all(documents.map(async document => {
      const source = document.data();
      const summary = { id: document.id };
      fields.forEach(field => {
        if (source[field] !== undefined) summary[field] = source[field]?.toDate ? source[field].toDate().toISOString() : source[field];
      });
      if (may("ranks.manage") && summary.accountType === "freelancer") {
        const completed = await db.collection("orders").where("freelancerUid", "==", document.id)
          .where("status", "in", ["completed", "released"]).count().get();
        summary.completedServicesCount = completed.data().count;
      }
      return summary;
    }))
  };
});

exports.getAdminDashboardMetrics = onCall({ region: REGION, enforceAppCheck: process.env.ENFORCE_APP_CHECK === "true" }, async request => {
  await requireAdmin(request, "overview.view");
  const users = db.collection("users");
  const chats = db.collection("chats");
  const sources = {
    totalUsers: users, activeFreelancers: users.where("accountType", "==", "freelancer").where("status", "==", "active"),
    pendingUsers: users.where("status", "==", "pending"), activeUsers: users.where("status", "==", "active"),
    buyers: users.where("accountType", "==", "buyer"), freelancers: users.where("accountType", "==", "freelancer"),
    totalChats: chats, activeChatsWeek: chats.where("lastUpdated", ">=", new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)),
    serviceChats: chats.where("context.serviceId", ">", "")
  };
  const metrics = Object.fromEntries(await Promise.all(Object.entries(sources).map(async ([key, source]) => [key, (await source.count().get()).data().count])));
  metrics.inactiveUsers = metrics.totalUsers - metrics.activeUsers;
  return metrics;
});
