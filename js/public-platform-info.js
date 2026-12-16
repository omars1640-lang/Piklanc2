import { collection, doc, getDoc, getDocs, query, where } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { db } from "./firebase.js";
import { categoryOptions } from "./category-catalog.js";

let feeRequest;
export function loadPublicFee() {
  return feeRequest ||= getDoc(doc(db, "platformSettings", "general")).then(snapshot => {
    const value = Number(snapshot.exists() ? snapshot.data().platformFeePercent ?? 20 : 20);
    if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error("Invalid platform fee");
    return value;
  });
}

export function commissionAnswer(fee) {
  return `عمولة المنصة الأساسية ${fee.toLocaleString("en-US")}%. قد تنخفض بحسب الخصومات أو الأكواد المطبقة على حسابك، وتظهر العمولة الفعلية ضمن تفاصيل العملية.`;
}

function setValue(id, value) {
  const element = document.getElementById(id);
  if (!element) return;
  element.classList.remove("stat-loading");
  element.removeAttribute("aria-label");
  element.textContent = value;
}

export async function renderPublicFee() {
  try {
    const fee = await loadPublicFee();
    ["homePlatformFee", "aboutPlatformFee", "aboutStoryPlatformFee"].forEach(id => setValue(id, `${fee.toLocaleString("en-US")}%`));
    document.querySelectorAll("[data-platform-commission]").forEach(element => { element.textContent = commissionAnswer(fee); });
  } catch (error) {
    // Keep server-rendered values; never show a guessed percentage on failure.
    console.warn("Unable to refresh public commission", error.code || "unavailable");
  }
}

export async function renderPublicCategoryCount() {
  try {
    const snapshot = await getDocs(query(collection(db, "serviceCategories"), where("active", "==", true)));
    const count = categoryOptions(snapshot.docs.map(item => item.data())).size.toLocaleString("en-US");
    ["homeCategoriesCount", "aboutCategoryCount"].forEach(id => setValue(id, count));
  } catch (error) {
    ["homeCategoriesCount", "aboutCategoryCount"].forEach(id => setValue(id, "—"));
    console.warn("Unable to load public categories", error.code || "unavailable");
  }
}
