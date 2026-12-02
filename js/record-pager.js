import { getDocs, limit, query, startAfter } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { ensureLoadMoreButton, updateLoadMoreButton } from "./pagination-ui.js";

export function recordPager({ source, anchor, id, onPage, onError, label = "تحميل المزيد", pageSize = 25 }) {
  let cursor = null;
  let hasMore = true;
  let loading = false;
  async function load(reset = true) {
    if (loading || (!reset && !hasMore)) return;
    loading = true;
    const button = ensureLoadMoreButton({ anchor: anchor(), id, label, onClick: () => load(false) });
    updateLoadMoreButton(button, { hasMore: true, loading, label });
    try {
      const constraints = !reset && cursor ? [startAfter(cursor)] : [];
      const snapshot = await getDocs(query(source(), ...constraints, limit(pageSize + 1)));
      const documents = snapshot.docs.slice(0, pageSize);
      await onPage(documents.map(item => ({ id: item.id, ...item.data() })), reset);
      cursor = documents.at(-1) || null;
      hasMore = snapshot.docs.length > pageSize;
    } catch (error) {
      console.error("Unable to load records", id, error);
      hasMore = true;
      onError(error);
    } finally {
      loading = false;
      updateLoadMoreButton(button, { hasMore, loading, label });
    }
  }
  return load;
}
