const { onCall } = require("firebase-functions/v2/https");
const { REGION, HttpsError, cleanText, db, requireAdmin, storageBucket } = require("./helpers");

exports.getAdminIdentityImage = onCall({ region: REGION, enforceAppCheck: process.env.ENFORCE_APP_CHECK === "true" }, async request => {
  await requireAdmin(request, "verifications.view");
  const userId = cleanText(request.data?.userId, 128);
  const side = request.data?.side;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(userId) || !["front", "back"].includes(side)) {
    throw new HttpsError("invalid-argument", "بيانات مرفق الهوية غير صالحة.");
  }
  const [snapshot, deletion] = await Promise.all([
    db.doc(`users/${userId}`).get(), db.doc(`accountDeletionJobs/${userId}`).get()
  ]);
  const user = snapshot.data();
  if (!snapshot.exists || deletion.exists || user.status === "deleting" || user.accountType !== "freelancer") {
    throw new HttpsError("not-found", "مرفق الهوية غير متاح.");
  }
  const path = user[side === "front" ? "idFrontPath" : "idBackPath"];
  if (!path) throw new HttpsError("not-found", "لم تُرفع صورة الهوية أو أزيلت من الطلب.");
  if (path !== `identity/${userId}/${side}`) {
    throw new HttpsError("failed-precondition", "مسار مرفق الهوية لا يطابق الحساب.");
  }
  try {
    const [metadata] = await storageBucket().file(path).getMetadata();
    const maximum = 5 * 1024 * 1024;
    const size = Number(metadata.size);
    const contentType = metadata.contentType;
    if (!Number.isSafeInteger(size) || size < 1 || size > maximum || !["image/jpeg", "image/png", "image/webp"].includes(contentType)) {
      throw new HttpsError("failed-precondition", "نوع مرفق الهوية أو حجمه غير مدعوم.");
    }
    // Authenticated, bounded delivery; no public URL or new download token is created.
    const [bytes] = await storageBucket().file(path, { generation: metadata.generation }).download({ start: 0, end: maximum });
    if (bytes.length !== size || bytes.length > maximum) throw new HttpsError("failed-precondition", "تعذر قراءة مرفق الهوية كاملاً.");
    const valid = contentType === "image/jpeg" ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      : contentType === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP";
    if (!valid) throw new HttpsError("failed-precondition", "محتوى مرفق الهوية لا يطابق نوع الصورة.");
    return { dataUrl: `data:${contentType};base64,${bytes.toString("base64")}` };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    if (Number(error.code) === 404) throw new HttpsError("not-found", "ملف الهوية غير موجود في التخزين.");
    console.warn("Identity image read failed", { code: String(error.code || "unknown").slice(0, 40) });
    throw new HttpsError("unavailable", "تعذر تحميل مرفق الهوية حالياً. أعد المحاولة.");
  }
});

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
