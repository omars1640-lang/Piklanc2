// Shared by the marketplace filter and public category counters.
const aliases = {
  design: "design", code: "code", web: "code", programming: "code",
  write: "write", writing: "write", market: "market", marketing: "market",
  audio: "audio", video: "video",
  "تصميم": "design", "برمجة": "code", "برمجة وتطوير": "code",
  "كتابة": "write", "كتابة وترجمة": "write", "تسويق": "market",
  "تسويق رقمي": "market", "صوتيات": "audio", "فيديو": "video", "فيديو وأنيميشن": "video"
};

export function categoryFilterValue(value) {
  const raw = String(value || "").trim();
  const normalized = raw.toLowerCase();
  if (!raw) return "other";
  if (aliases[raw] || aliases[normalized]) return aliases[raw] || aliases[normalized];
  if (raw.includes("تصميم")) return "design";
  if (raw.includes("برمج") || raw.includes("تطوير")) return "code";
  if (raw.includes("كتاب") || raw.includes("ترجم")) return "write";
  if (raw.includes("تسويق")) return "market";
  if (raw.includes("صوت")) return "audio";
  if (raw.includes("فيديو") || raw.includes("أنيميشن") || raw.includes("مونتاج")) return "video";
  return normalized.replace(/[^a-z0-9\u0600-\u06ff]+/g, "-").replace(/^-|-$/g, "") || "other";
}

export function categoryOptions(categories = []) {
  const options = new Map([
    ["design", "تصميم"], ["code", "برمجة"], ["write", "كتابة"],
    ["market", "تسويق"], ["audio", "صوتيات"], ["video", "فيديو"]
  ]);
  categories.filter(item => item.active === true).forEach(item => {
    const label = String(item.name || item.label || "").trim();
    if (label) options.set(categoryFilterValue(item.slug || label), label);
  });
  return options;
}
