const nodemailer = require("nodemailer");
const crypto = require("node:crypto");
const { defineSecret } = require("firebase-functions/params");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { onCall } = require("firebase-functions/v2/https");
const { FieldValue, HttpsError, REGION, cleanText, db, requireAdmin } = require("./helpers");

const SMTP_USER = defineSecret("SMTP_USER");
const SMTP_PASS = defineSecret("SMTP_PASS");

function validRecipient(value) {
  const email = String(value || "").trim();
  return email.length <= 160 && /^[^\s@<>()\[\],;:"\\]+@[^\s@<>()\[\],;:"\\]+\.[^\s@<>()\[\],;:"\\]+$/.test(email);
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  })[character]);
}

function emailShell(title, body) {
  return `<div dir="rtl" style="background:#f7f6fc;padding:28px 14px;font-family:Arial,sans-serif;color:#252238"><div style="max-width:620px;margin:auto;background:#fff;border:1px solid #e8e5f4;border-radius:22px;overflow:hidden"><div style="padding:22px 28px;background:linear-gradient(135deg,#6c5ce7,#8b7cf6);color:#fff"><strong style="font-size:22px">PikLance</strong><div style="opacity:.86;font-size:13px">منصة الخدمات الرقمية السورية</div></div><div style="padding:28px;line-height:1.9"><h2 style="margin-top:0;color:#302a58">${escapeHtml(title)}</h2>${body}<p style="margin:28px 0 0;color:#777">فريق PikLance</p></div></div></div>`;
}

async function queueMailOnce(id, mail) {
  const reference = db.doc(`mailQueue/${id}`);
  return db.runTransaction(async transaction => {
    const snapshot = await transaction.get(reference);
    if (snapshot.exists) return false;
    transaction.set(reference, {
      from: "PikLance <info@piklance.com>",
      replyTo: "info@piklance.com",
      status: "queued",
      attempts: 0,
      createdAt: FieldValue.serverTimestamp(),
      ...mail
    });
    return true;
  });
}

exports.sendAdminOfficialEmail = onCall({ region: REGION, enforceAppCheck: process.env.ENFORCE_APP_CHECK === "true" }, async request => {
  const admin = await requireAdmin(request, ["support.reply", "verifications.manage", "services.moderate"]);
  const to = String(request.data?.to || "").trim().toLowerCase();
  const subject = String(request.data?.subject || "").trim().slice(0, 180);
  const message = String(request.data?.message || "").trim().slice(0, 5000);
  const actionUrl = String(request.data?.actionUrl || "").trim().slice(0, 500);
  const actionLabel = String(request.data?.actionLabel || "فتح PikLance").trim().slice(0, 80);
  const purpose = cleanText(request.data?.purpose, 80) || "admin_message";
  const reference = cleanText(request.data?.reference, 160);
  if (!validRecipient(to) || !subject || !message) {
    throw new HttpsError("invalid-argument", "بيانات البريد غير مكتملة أو غير صالحة.");
  }
  const recipient = await db.collection("users").where("email", "==", to).limit(1).get();
  if (recipient.empty) throw new HttpsError("permission-denied", "يمكن إرسال البريد الإداري إلى حساب مسجل فقط.");
  if (actionUrl) {
    try {
      const parsed = new URL(actionUrl);
      if (parsed.protocol !== "https:" || !["piklance.com", "www.piklance.com"].includes(parsed.hostname)) throw new Error("untrusted_host");
    } catch {
      throw new HttpsError("invalid-argument", "رابط الإجراء يجب أن يكون رابطاً آمناً ضمن PikLance.");
    }
  }
  const safeMessage = escapeHtml(message).replace(/\n/g, "<br>");
  const safeAction = /^https:\/\//i.test(actionUrl)
    ? `<p style="margin-top:24px"><a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:11px 18px;border-radius:11px;background:#6c5ce7;color:#fff;text-decoration:none">${escapeHtml(actionLabel)}</a></p>`
    : "";
  const mailRef = db.collection("mailQueue").doc();
  const logRef = db.collection("mailLogs").doc();
  const day = new Date().toISOString().slice(0, 10);
  const rateRef = db.doc(`securityRateLimits/admin_mail_${admin.id}_${day}`);
  await db.runTransaction(async transaction => {
    const rate = await transaction.get(rateRef);
    const count = Number(rate.data()?.count || 0);
    if (count >= 100) throw new HttpsError("resource-exhausted", "تم بلوغ الحد اليومي للبريد الإداري.");
    transaction.set(rateRef, {
      scope: "admin_mail", count: count + 1, updatedAt: FieldValue.serverTimestamp(),
      expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000)
    }, { merge: true });
    transaction.set(mailRef, {
      from: "PikLance <info@piklance.com>", replyTo: admin.email || "info@piklance.com",
      to, subject, text: message, html: emailShell(subject, `<p>${safeMessage}</p>${safeAction}`),
      template: purpose, reference,
      status: "queued", attempts: 0, createdAt: FieldValue.serverTimestamp()
    });
    transaction.set(logRef, {
      to, subject, purpose, sentBy: admin.id,
      queueId: mailRef.id, createdAt: FieldValue.serverTimestamp()
    });
  });
  return { ok: true, queueId: mailRef.id };
});

exports.sendQueuedEmail = onDocumentCreated({
  document: "mailQueue/{mailId}",
  region: REGION,
  secrets: [SMTP_USER, SMTP_PASS],
  retry: true
}, async event => {
  const snapshot = event.data;
  if (!snapshot) return;
  const user = SMTP_USER.value();
  const pass = SMTP_PASS.value();
  const claimId = crypto.randomUUID();
  const mail = await db.runTransaction(async transaction => {
    const current = await transaction.get(snapshot.ref);
    if (!current.exists) return null;
    const mail = current.data();
    if (["sent", "invalid_recipient", "delivery_unknown"].includes(mail.status)) return null;
    if (mail.status === "sending") {
      if (Number(mail.leaseUntil || 0) > Date.now()) throw new Error("Email is already being sent; retry later");
      // SMTP cannot guarantee exactly-once delivery after a crash; require review, not a duplicate.
      transaction.update(snapshot.ref, { status: "delivery_unknown", updatedAt: FieldValue.serverTimestamp() });
      console.error("Email delivery requires manual verification", snapshot.id);
      return null;
    }
    if (!validRecipient(mail.to)) {
      transaction.update(snapshot.ref, { status: "invalid_recipient", updatedAt: FieldValue.serverTimestamp() });
      return null;
    }
    if (!user || !pass) throw new Error("SMTP secrets are not configured");
    transaction.update(snapshot.ref, {
      status: "sending", claimId, leaseUntil: Date.now() + 10 * 60 * 1000,
      attempts: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp()
    });
    return mail;
  });
  if (!mail) return;
  const transport = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 30000, greetingTimeout: 30000, socketTimeout: 60000,
    auth: { user, pass }
  });
  let result;
  try {
    result = await transport.sendMail({
      messageId: `<${crypto.createHash("sha256").update(snapshot.ref.path).digest("hex")}@piklance.com>`,
      from: mail.from || "PikLance <info@piklance.com>",
      replyTo: mail.replyTo || "info@piklance.com",
      to: { address: String(mail.to).trim(), name: "" },
      subject: mail.subject,
      text: mail.text,
      html: mail.html || undefined
    });
  } catch (error) {
    const retrySafe = ["ECONNECTION", "EDNS", "EAUTH", "EENVELOPE"].includes(error.code)
      || (Number(error.responseCode) >= 400 && Number(error.responseCode) <= 599);
    await snapshot.ref.update({
      status: retrySafe ? "failed" : "delivery_unknown",
      lastError: String(error.message || error).slice(0, 500),
      updatedAt: FieldValue.serverTimestamp()
    });
    if (retrySafe) throw error;
    console.error("Email delivery requires manual verification", snapshot.id);
    return;
  }
  // A database failure after SMTP acceptance must never reset this message to failed.
  await snapshot.ref.update({
    status: "sent", providerMessageId: result.messageId || "",
    sentAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
  });
});

exports._test = { validRecipient, escapeHtml };

exports.sendOfficialEmail = onDocumentCreated({
  document: "supportTickets/{ticketId}/replies/{replyId}",
  region: REGION,
  retry: true
}, async event => {
  const replySnapshot = event.data;
  if (!replySnapshot) return;
  const reply = replySnapshot.data();
  if (reply.authorRole !== "admin") return;
  const { ticketId, replyId } = event.params;
  const ticketSnapshot = await db.doc(`supportTickets/${ticketId}`).get();
  if (!ticketSnapshot.exists) return;
  const ticket = ticketSnapshot.data();
  const recipient = String(ticket.requesterEmail || "").trim().toLowerCase();
  if (!validRecipient(recipient)) {
    console.warn("Support reply email skipped: invalid recipient", ticketId);
    return;
  }
  const subject = `رد جديد من دعم PikLance - ${ticket.subject || `التذكرة ${ticketId.slice(0, 8)}`}`;
  const replyText = String(reply.text || "").trim();
  const ticketTitle = escapeHtml(ticket.subject || "تذكرة الدعم");
  const replyHtml = escapeHtml(replyText).replace(/\n/g, "<br>");
  await queueMailOnce(`support_${ticketId}_${replyId}`, {
    to: recipient,
    subject,
    text: `مرحباً ${ticket.requesterName || ""}،\n\nوصلك رد جديد من فريق دعم PikLance على تذكرتك: ${ticket.subject || ticketId}\n\n${replyText}\n\nيمكنك متابعة التذكرة والرد من هنا: https://piklance.com/support.html\n\nفريق PikLance`,
    html: emailShell("رد جديد من فريق الدعم", `<p>مرحباً ${escapeHtml(ticket.requesterName || "")}</p><p>وصلك رد جديد على تذكرة <strong>${ticketTitle}</strong>:</p><div style="padding:18px;border-radius:14px;background:#f5f3ff;border-right:4px solid #6c5ce7">${replyHtml}</div><p style="margin-top:24px"><a href="https://piklance.com/support.html" style="display:inline-block;padding:11px 18px;border-radius:11px;background:#6c5ce7;color:#fff;text-decoration:none">فتح مركز الدعم</a></p>`),
    template: "support_admin_reply",
    reference: ticketId,
    relatedTicketId: ticketId,
    relatedReplyId: replyId
  });
});

exports.sendLaunchSubscriberWelcome = onDocumentCreated({
  document: "launchSubscribers/{subscriberId}",
  region: REGION,
  retry: true
}, async event => {
  const subscriberSnapshot = event.data;
  if (!subscriberSnapshot) return;
  const subscriber = subscriberSnapshot.data();
  const recipient = String(subscriber.email || "").trim().toLowerCase();
  if (!validRecipient(recipient)) {
    console.warn("Launch welcome email skipped: invalid recipient", event.params.subscriberId);
    return;
  }
  await queueMailOnce(`launch_${event.params.subscriberId}`, {
    to: recipient,
    subject: "أهلاً بك في قائمة إطلاق PikLance",
    text: "أهلاً بك،\n\nتم تسجيل بريدك بنجاح ضمن قائمة إطلاق PikLance. ستكون من أوائل من تصله أخبار الإطلاق الرسمي بتاريخ 15/08/2026.\n\nفريق PikLance",
    html: emailShell("أهلاً بك في PikLance", "<p>تم تسجيل بريدك بنجاح ضمن قائمة الإطلاق.</p><p>ستكون من أوائل من تصله أخبار المنصة وموعد الإطلاق الرسمي بتاريخ <strong dir=\"ltr\">15/08/2026</strong>.</p><p style=\"padding:16px;border-radius:14px;background:#f5f3ff;color:#4f43a7\">شكراً لأنك جزء من بداية PikLance.</p>"),
    template: "launch_subscriber_welcome",
    reference: event.params.subscriberId,
    relatedSubscriberId: event.params.subscriberId
  });
});
