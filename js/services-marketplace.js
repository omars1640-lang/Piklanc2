import {
  collection, documentId, getDocs, limit, orderBy, query, startAfter, where
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { getDownloadURL, ref } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-storage.js";
import { db, storage } from "./firebase.js";
import { resolveProfileAvatar } from "./avatar-utils.js";
import { appendUnique } from "./pagination-ui.js";

const categoryAliases = {
  design: "design", code: "code", web: "code", programming: "code",
  write: "write", writing: "write", market: "market", marketing: "market",
  audio: "audio", video: "video",
  "تصميم": "design", "برمجة": "code", "برمجة وتطوير": "code",
  "كتابة": "write", "كتابة وترجمة": "write",
  "تسويق": "market", "تسويق رقمي": "market",
  "صوتيات": "audio", "فيديو": "video", "فيديو وأنيميشن": "video"
};

const categoryLabels = {
  design: "تصميم", code: "برمجة", write: "كتابة",
  market: "تسويق", audio: "صوتيات", video: "فيديو", other: "أخرى"
};

const PAGE_SIZE = 9;
const FETCH_SIZE = 27;
const requestedPage = Math.max(1, Number.parseInt(new URLSearchParams(location.search).get("page") || "1", 10) || 1);
const state = {
  services: [], categories: [], currentPage: requestedPage, filtered: [],
  cursor: null, hasMore: false, loading: false
};
const $ = id => document.getElementById(id);

function categoryFilterValue(value) {
  const raw = String(value || "").trim();
  const normalized = raw.toLowerCase();
  if (!raw) return "other";
  if (categoryAliases[raw]) return categoryAliases[raw];
  if (categoryAliases[normalized]) return categoryAliases[normalized];
  if (raw.includes("تصميم")) return "design";
  if (raw.includes("برمج") || raw.includes("تطوير")) return "code";
  if (raw.includes("كتاب") || raw.includes("ترجم")) return "write";
  if (raw.includes("تسويق")) return "market";
  if (raw.includes("صوت")) return "audio";
  if (raw.includes("فيديو") || raw.includes("أنيميشن") || raw.includes("مونتاج")) return "video";
  return normalized.replace(/[^a-z0-9\u0600-\u06ff]+/g, "-").replace(/^-|-$/g, "") || "other";
}

function normalizedCategory(value) {
  return categoryLabels[categoryFilterValue(value)] || String(value || "").trim() || "أخرى";
}

function initial(name) {
  return (name || "م").trim().charAt(0).toUpperCase();
}

function serviceCard(service) {
  const link = document.createElement("a");
  link.className = "service-card";
  link.href = `service-details.html?id=${encodeURIComponent(service.id)}`;

  const media = document.createElement("div");
  media.className = "service-img";
  if (service.imageUrl) media.style.backgroundImage = `url("${service.imageUrl.replaceAll('"', "%22")}")`;
  else media.textContent = initial(service.category);

  const body = document.createElement("div");
  body.className = "service-body";
  const category = document.createElement("span");
  category.className = "service-category";
  category.textContent = normalizedCategory(service.category);
  const title = document.createElement("h3");
  title.className = "service-title";
  title.textContent = service.title || "خدمة بدون عنوان";

  const seller = document.createElement("div");
  seller.className = "service-seller";
  const avatar = document.createElement("div");
  avatar.className = "seller-avatar";
  if (service.ownerAvatar) avatar.style.backgroundImage = `url("${service.ownerAvatar.replaceAll('"', "%22")}")`;
  else avatar.textContent = initial(service.ownerName);
  const sellerName = document.createElement("span");
  sellerName.className = "seller-name";
  sellerName.textContent = service.ownerName || "مستقل PikLance";
  seller.append(avatar, sellerName);

  const footer = document.createElement("div");
  footer.className = "service-footer";
  const price = document.createElement("span");
  price.className = "service-price";
  price.textContent = `${Number(service.price || 0).toLocaleString("en-US")} ل.س`;
  const delivery = document.createElement("span");
  delivery.className = "service-rating";
  delivery.textContent = `${Number(service.deliveryDays || 1)} يوم`;
  footer.append(price, delivery);
  body.append(category, title, seller, footer);
  link.append(media, body);
  return link;
}

function pageButton(label, page, options = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "page-link";
  button.textContent = label;
  button.disabled = options.disabled === true;
  button.classList.toggle("active", options.active === true);
  if (options.active) button.setAttribute("aria-current", "page");
  button.setAttribute("aria-label", options.label || `الصفحة ${label}`);
  button.addEventListener("click", () => goToPage(page));
  return button;
}

function renderPagination(totalItems) {
  const pagination = $("servicesPagination");
  const pageCount = Math.ceil(totalItems / PAGE_SIZE);
  pagination.hidden = pageCount <= 1 && !state.hasMore;
  if (pageCount <= 1 && !state.hasMore) {
    pagination.replaceChildren();
    return;
  }
  state.currentPage = Math.min(Math.max(1, state.currentPage), Math.max(1, pageCount));
  const buttons = [pageButton("‹", state.currentPage - 1, { disabled: state.currentPage === 1, label: "الصفحة السابقة" })];
  for (let page = 1; page <= pageCount; page += 1) {
    buttons.push(pageButton(String(page), page, { active: page === state.currentPage }));
  }
  buttons.push(pageButton("›", state.currentPage + 1, { disabled: state.currentPage === pageCount && !state.hasMore, label: "الصفحة التالية" }));
  if (state.hasMore) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "page-link";
    more.textContent = state.loading ? "..." : "المزيد";
    more.disabled = state.loading;
    more.setAttribute("aria-label", "تحميل خدمات إضافية");
    more.addEventListener("click", () => loadServices(false));
    buttons.push(more);
  }
  pagination.replaceChildren(...buttons);
}

function render(items) {
  const container = $("servicesContainer");
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "marketplace-empty";
    empty.innerHTML = "<strong>لا توجد خدمات منشورة حالياً</strong><p>ستظهر هنا الخدمات فور موافقة الإدارة عليها.</p>";
    container.replaceChildren(empty);
    renderPagination(0);
    return;
  }
  state.currentPage = Math.max(1, Math.min(state.currentPage, Math.ceil(items.length / PAGE_SIZE)));
  const start = (state.currentPage - 1) * PAGE_SIZE;
  container.replaceChildren(...items.slice(start, start + PAGE_SIZE).map(serviceCard));
  renderPagination(items.length);
}

async function goToPage(page) {
  let pageCount = Math.max(1, Math.ceil(state.filtered.length / PAGE_SIZE));
  if (page > pageCount && state.hasMore) {
    await loadServices(false);
    pageCount = Math.max(1, Math.ceil(state.filtered.length / PAGE_SIZE));
  }
  const nextPage = Math.min(Math.max(1, page), pageCount);
  if (nextPage === state.currentPage) return;
  state.currentPage = nextPage;
  const url = new URL(location.href);
  if (nextPage === 1) url.searchParams.delete("page");
  else url.searchParams.set("page", String(nextPage));
  history.replaceState({}, "", url);
  render(state.filtered);
  $("servicesContainer").scrollIntoView({ behavior: "smooth", block: "start" });
}

function applyFilters({ resetPage = false } = {}) {
  if (resetPage) state.currentPage = 1;
  const term = $("searchInput").value.trim().toLowerCase();
  const category = $("categoryFilter").value;
  const price = $("priceFilter").value;
  const sort = $("sortFilter").value;
  const filtered = state.services.filter(service => {
    const keywords = Array.isArray(service.keywords) ? service.keywords.join(" ") : String(service.keywords || "");
    const haystack = `${service.title || ""} ${service.description || ""} ${service.ownerName || ""} ${normalizedCategory(service.category)} ${keywords}`.toLowerCase();
    const amount = Number(service.price || 0);
    if (term && !haystack.includes(term)) return false;
    if (category !== "all" && categoryFilterValue(service.category) !== category) return false;
    if (price === "under100" && amount >= 100) return false;
    if (price === "100-500" && (amount < 100 || amount > 500)) return false;
    if (price === "over500" && amount <= 500) return false;
    return true;
  });
  if (sort === "price-low") filtered.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
  else if (sort === "price-high") filtered.sort((a, b) => Number(b.price || 0) - Number(a.price || 0));
  else if (sort === "popular") filtered.sort((a, b) => Number(b.completedOrders || 0) - Number(a.completedOrders || 0));
  else filtered.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  state.filtered = filtered;
  render(filtered);
}

async function loadProfiles(profileIds) {
  const profiles = new Map();
  for (let index = 0; index < profileIds.length; index += 30) {
    const ids = profileIds.slice(index, index + 30);
    if (!ids.length) continue;
    const snapshot = await getDocs(query(collection(db, "publicProfiles"), where(documentId(), "in", ids)));
    await Promise.all(snapshot.docs.map(async item => {
      const profile = item.data();
      profiles.set(item.id, { ...profile, avatar: await resolveProfileAvatar(item.id, profile) });
    }));
  }
  return profiles;
}

async function loadServices(reset = true) {
  if (state.loading || (!reset && !state.hasMore)) return;
  state.loading = true;
  renderPagination(state.filtered.length);
  try {
    const constraints = [where("status", "==", "published"), orderBy("createdAt", "desc")];
    if (!reset && state.cursor) constraints.push(startAfter(state.cursor));
    constraints.push(limit(FETCH_SIZE + 1));
    const requests = [getDocs(query(collection(db, "services"), ...constraints))];
    if (reset) requests.push(getDocs(query(collection(db, "serviceCategories"), where("active", "==", true))));
    const [snapshot, categoriesSnapshot] = await Promise.all(requests);
    if (categoriesSnapshot) {
      state.categories = categoriesSnapshot.docs.map(item => ({ id: item.id, ...item.data() }));
      const categorySelect = $("categoryFilter");
      const options = new Map([...categorySelect.options].slice(1).map(option => [option.value, option.textContent]));
      state.categories.forEach(item => {
        const label = String(item.name || item.label || "").trim();
        if (label) options.set(categoryFilterValue(item.slug || label), label);
      });
      categorySelect.replaceChildren(new Option("كل الفئات", "all"), ...[...options].map(([value, label]) => new Option(label, value)));
    }
    const visibleDocs = snapshot.docs.slice(0, FETCH_SIZE);
    const services = await Promise.all(visibleDocs.map(async item => {
      const service = { id: item.id, ...item.data() };
      if (!service.imageUrl && service.imagePath) {
        service.imageUrl = await getDownloadURL(ref(storage, service.imagePath)).catch(() => "");
      }
      return service;
    }));
    const profileIds = [...new Set(services.map(item => item.ownerUid).filter(Boolean))];
    const profiles = await loadProfiles(profileIds);
    const additions = services.map(service => ({
      ...service,
      ownerName: profiles.get(service.ownerUid)?.name || service.ownerName,
      ownerAvatar: profiles.get(service.ownerUid)?.avatar || ""
    }));
    state.services = reset ? additions : appendUnique(state.services, additions);
    state.cursor = visibleDocs.at(-1) || null;
    state.hasMore = snapshot.docs.length > FETCH_SIZE;
    applyFilters();
  } catch (error) {
    console.error("Unable to load marketplace services", error);
    $("servicesContainer").innerHTML = '<div class="marketplace-empty"><strong>تعذر تحميل الخدمات</strong><p>تحقق من الاتصال وحاول تحديث الصفحة.</p></div>';
  } finally {
    state.loading = false;
    renderPagination(state.filtered.length);
  }
}

[$("searchInput"), $("categoryFilter"), $("priceFilter"), $("sortFilter")].forEach(control => {
  control.addEventListener(control.tagName === "INPUT" ? "input" : "change", () => applyFilters({ resetPage: true }));
});
$("serviceSearchButton").addEventListener("click", () => applyFilters({ resetPage: true }));

const searchParams = new URLSearchParams(location.search);
const requestedCategory = (searchParams.get("cat") || searchParams.get("category") || "").trim().toLowerCase();
const requestedSearch = new URLSearchParams(location.search).get("q");
if (requestedSearch) $("searchInput").value = requestedSearch.slice(0, 100);

async function initializeMarketplace() {
  await loadServices(true);
  let batches = 1;
  while (state.hasMore && Math.ceil(state.services.length / PAGE_SIZE) < requestedPage && batches < 10) {
    await loadServices(false);
    batches += 1;
  }
  const linkedCategory = categoryFilterValue(requestedCategory);
  if (linkedCategory && [...$("categoryFilter").options].some(option => option.value === linkedCategory)) {
    $("categoryFilter").value = linkedCategory;
  }
  state.currentPage = requestedPage;
  applyFilters();
}

initializeMarketplace();
