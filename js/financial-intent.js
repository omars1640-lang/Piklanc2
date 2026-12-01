const memory = new Map();

export function financialIntent(key, payload) {
  const storageKey = `piklance-financial-intent:${key}`;
  const signature = JSON.stringify(payload);
  let saved = memory.get(storageKey);
  try { saved ||= JSON.parse(sessionStorage.getItem(storageKey) || "null"); } catch { /* Session storage is optional. */ }
  if (!saved || saved.signature !== signature) {
    saved = { signature, operationId: crypto.randomUUID() };
    try { sessionStorage.setItem(storageKey, JSON.stringify(saved)); } catch { /* Retain the in-memory retry key. */ }
  }
  memory.set(storageKey, saved);
  return saved.operationId;
}

export function completeFinancialIntent(key) {
  const storageKey = `piklance-financial-intent:${key}`;
  memory.delete(storageKey);
  try { sessionStorage.removeItem(storageKey); } catch { /* Session storage is optional. */ }
}
