import { httpsCallable } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-functions.js";
import { auth, functions } from "./firebase.js";

const form = document.getElementById("contactForm");
const button = document.getElementById("contactSubmit");
const status = document.getElementById("contactStatus");
const createTicket = httpsCallable(functions, "createSupportTicket");
let sending = false;

// The support endpoint uses the signed-in account's verified email.
void auth.authStateReady().then(() => {
  if (!auth.currentUser) return;
  const email = document.getElementById("email");
  email.value = auth.currentUser.email || "";
  email.readOnly = true;
  const name = document.getElementById("name");
  if (!name.value) name.value = auth.currentUser.displayName || "";
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (sending || !form.reportValidity()) return;
  sending = true;
  button.disabled = true;
  button.textContent = "جارٍ الإرسال…";
  status.textContent = "";
  try {
    await auth.authStateReady();
    const subject = document.getElementById("subject");
    const result = await createTicket({
      requesterName: document.getElementById("name").value.trim(),
      requesterEmail: document.getElementById("email").value.trim(),
      requesterPhone: document.getElementById("phone").value.trim(),
      subject: subject.selectedOptions[0].textContent,
      category: subject.value,
      message: document.getElementById("message").value.trim()
    });
    if (!result.data?.ok || !result.data?.ticketId) throw new Error("unconfirmed");
    status.textContent = `تم استلام رسالتك. رقم التذكرة: ${result.data.ticketId}. سنرد على بريدك الإلكتروني.`;
    form.reset();
  } catch (error) {
    const messages = {
      "functions/resource-exhausted": "وصلت للحد المسموح من المحاولات. حاول لاحقاً أو تواصل معنا عبر واتساب.",
      "functions/failed-precondition": "يرجى تفعيل بريد حسابك أولاً، أو تواصل معنا مباشرة عبر واتساب.",
      "functions/permission-denied": "تعذر الإرسال من حسابك الحالي. تواصل معنا عبر واتساب.",
      "functions/invalid-argument": "تحقق من الاسم والبريد والرسالة ثم حاول مجدداً."
    };
    status.textContent = messages[error.code] || "تعذر تأكيد إرسال الرسالة. لم يتم مسح بياناتك؛ يمكنك إعادة المحاولة أو التواصل عبر واتساب.";
  } finally {
    sending = false;
    button.disabled = false;
    button.textContent = "إرسال الرسالة";
  }
});
