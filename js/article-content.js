import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, onSnapshot,
  limit, orderBy, query, serverTimestamp, setDoc, where
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { httpsCallable } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-functions.js";
import { auth, db, functions } from "./firebase.js";
import "./article-format.js";
import { articleCover } from "./article-media.js";
import { safeImageUrl } from "./safe-image-url.js";
const { linkParts, relatedArticles } = window.PikLanceArticleFormat;

const articleId = new URLSearchParams(location.search).get("id");
const state = { article: null, user: null, profile: null, liked: false, likeIds: [], comments: [], pendingConfirmAction: null };
const $ = id => document.getElementById(id);

function toast(message) {
  $("articleToast").textContent = message;
  $("articleToast").classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $("articleToast").classList.remove("show"), 2600);
}

function openArticleConfirm({ title, message, actionLabel = "تأكيد", onConfirm }) {
  state.pendingConfirmAction = onConfirm;
  $("articleConfirmTitle").textContent = title;
  $("articleConfirmMessage").textContent = message;
  $("articleConfirmAction").textContent = actionLabel;
  $("articleConfirmModal").classList.add("open");
  $("articleConfirmModal").setAttribute("aria-hidden", "false");
}

function closeArticleConfirm() {
  state.pendingConfirmAction = null;
  $("articleConfirmModal").classList.remove("open");
  $("articleConfirmModal").setAttribute("aria-hidden", "true");
}

async function runArticleConfirmAction() {
  const action = state.pendingConfirmAction;
  if (!action) return;
  const button = $("articleConfirmAction");
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = "جاري التنفيذ...";
  try {
    await action();
    closeArticleConfirm();
  } catch (error) {
    console.error("Article confirmed action failed", error);
    toast("تعذر تنفيذ الإجراء حالياً.");
  } finally {
    button.disabled = false;
    button.textContent = originalText;
  }
}

function toDate(value) {
  return value?.toDate?.() || (value ? new Date(value) : null);
}

function formatDate(value) {
  return toDate(value)?.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) || "حديثاً";
}

function readTime(body) {
  return Math.max(2, Math.ceil(String(body || "").trim().split(/\s+/).filter(Boolean).length / 180));
}

function renderBody(text) {
  const fragment = document.createDocumentFragment();
  let list = null;
  const flushList = () => {
    if (list) fragment.appendChild(list);
    list = null;
  };
  const inline = (element, value) => {
    element.replaceChildren(...linkParts(value).map(part => {
      if (!part.href) return document.createTextNode(part.text);
      const link = document.createElement("a");
      link.href = part.href;
      link.textContent = part.text;
      link.rel = "noopener";
      return link;
    }));
  };
  String(text || "").split(/\r?\n/).forEach(raw => {
    const line = raw.trim();
    if (!line) {
      flushList();
      return;
    }
    if (line.startsWith("### ")) {
      flushList();
      const heading = document.createElement("h3");
      inline(heading, line.slice(4));
      fragment.appendChild(heading);
    } else if (line.startsWith("## ")) {
      flushList();
      const heading = document.createElement("h2");
      inline(heading, line.slice(3));
      fragment.appendChild(heading);
    } else if (line.startsWith("- ")) {
      if (!list) list = document.createElement("ul");
      const item = document.createElement("li");
      inline(item, line.slice(2));
      list.appendChild(item);
    } else {
      flushList();
      const paragraph = document.createElement("p");
      inline(paragraph, line);
      fragment.appendChild(paragraph);
    }
  });
  flushList();
  $("articleBody").replaceChildren(fragment);
}

function renderArticle(article) {
  document.title = article.seoTitle || `${article.title} | PikLance`;
  document.querySelector('meta[name="description"]').content = article.seoDescription || article.excerpt || "";
  $("articleCategory").textContent = article.category || "عام";
  $("articleTitle").textContent = article.title;
  $("articleExcerpt").textContent = article.excerpt || "";
  const author = document.createElement("span");
  author.textContent = article.authorName || "فريق PikLance";
  const date = document.createElement("span");
  date.textContent = formatDate(article.publishedAt || article.createdAt);
  const reading = document.createElement("span");
  reading.textContent = `◷ ${article.readingMinutes || readTime(article.body)} دقائق قراءة`;
  const views = document.createElement("span");
  views.id = "articleViews";
  views.textContent = `${Number(article.views || 0).toLocaleString("en-US")} مشاهدة`;
  $("articleMeta").replaceChildren(author, date, reading, views);
  const coverUrl = safeImageUrl(article.coverUrl);
  const image = $("articleCoverImage");
  image.alt = article.coverAlt || article.title || "";
  image.addEventListener("error", () => { image.hidden = true; }, { once: true });
  if (coverUrl && image.getAttribute("src") !== coverUrl) image.src = coverUrl;
  $("articleCover").hidden = !coverUrl;
  renderBody(article.body);
  $("articleTags").replaceChildren(...(article.tags || []).map(tag => {
    const element = document.createElement("span");
    element.textContent = `#${tag}`;
    return element;
  }));
  $("articleState").hidden = true;
  $("articlePage").hidden = false;
}

async function loadRelatedArticles(article) {
  if ($("relatedArticles").dataset.serverRendered === "true") return;
  try {
    const snapshot = await getDocs(query(collection(db, "articles"), where("status", "==", "published"), orderBy("publishedAt", "desc"), limit(12)));
    const related = relatedArticles(snapshot.docs.map(item => ({ id: item.id, ...item.data() })), article);
    $("relatedArticlesGrid").replaceChildren(...related.map(item => {
      const link = document.createElement("a");
      link.className = "article-related-card";
      link.href = `article.html?id=${encodeURIComponent(item.id)}`;
      const title = document.createElement("h3");
      title.textContent = item.title;
      link.append(articleCover(item, "article-related-cover"), title);
      return link;
    }));
    $("relatedArticles").hidden = !related.length;
  } catch (error) { console.warn("Unable to load related articles", error); }
}

function showArticleUnavailable(message) {
  $("articlePage").hidden = true;
  $("articleState").hidden = false;
  $("articleState").textContent = message;
  let robots = document.querySelector('meta[name="robots"]');
  if (!robots) { robots = document.createElement("meta"); robots.name = "robots"; document.head.append(robots); }
  robots.content = "noindex, follow";
}

function setLikeState(liked) {
  state.liked = liked;
  ["likeArticle", "likeArticleMobile"].forEach(id => {
    $(id).classList.toggle("active", liked);
    $(id).setAttribute("aria-pressed", String(liked));
  });
  $("likeArticle").querySelector("span").textContent = liked ? "♥" : "♡";
  $("likeArticleMobile").firstChild.textContent = liked ? "♥ إعجاب " : "♡ إعجاب ";
}

async function toggleLike() {
  if (!state.user || state.profile?.status !== "active") {
    toast("سجل الدخول أولاً لإضافة إعجاب.");
    return;
  }
  const likeRef = doc(db, "articles", articleId, "likes", state.user.uid);
  try {
    if (state.liked) await deleteDoc(likeRef);
    else await setDoc(likeRef, { userUid: state.user.uid, createdAt: serverTimestamp() });
  } catch (error) {
    console.error("Unable to update like", error);
    toast("تعذر تحديث الإعجاب حالياً.");
  }
}

async function shareArticle() {
  const data = { title: state.article?.title || "مقال PikLance", text: state.article?.excerpt || "", url: location.href };
  try {
    if (navigator.share) await navigator.share(data);
    else {
      await navigator.clipboard.writeText(location.href);
      toast("تم نسخ رابط المقال.");
    }
  } catch (error) {
    if (error.name !== "AbortError") toast("تعذرت المشاركة، حاول نسخ الرابط يدوياً.");
  }
}

function renderComments(snapshot = null) {
  if (snapshot) state.comments = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
  const comments = [...state.comments];
  comments.sort((a, b) => (toDate(b.createdAt)?.getTime() || 0) - (toDate(a.createdAt)?.getTime() || 0));
  $("commentsCount").textContent = Math.max(comments.length, Number(state.article?.commentsCount || 0)).toLocaleString("en-US");
  if (!comments.length) {
    $("commentsList").innerHTML = '<div class="comment-empty">كن أول من يشارك رأيه في هذا المقال.</div>';
    return;
  }
  $("commentsList").replaceChildren(...comments.map(comment => {
    const item = document.createElement("article");
    item.className = "comment-item";
    const user = document.createElement("div");
    user.className = "comment-user";
    const avatar = document.createElement("span");
    avatar.className = "comment-avatar";
    avatar.textContent = (comment.authorName || "م").charAt(0);
    const copy = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = comment.authorName || "مستخدم PikLance";
    const date = document.createElement("small");
    date.textContent = formatDate(comment.createdAt);
    copy.append(name, date);
    user.append(avatar, copy);
    if (state.user && (comment.authorUid === state.user.uid || state.profile?.role === "admin")) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "comment-delete";
      remove.textContent = "حذف";
      remove.addEventListener("click", () => {
        openArticleConfirm({
          title: "حذف التعليق؟",
          message: "سيتم حذف هذا التعليق نهائياً من المقال.",
          actionLabel: "حذف التعليق",
          onConfirm: async () => {
            await deleteDoc(doc(db, "articles", articleId, "comments", comment.id));
            state.comments = state.comments.filter(item => item.id !== comment.id);
            renderComments();
            toast("تم حذف التعليق.");
          }
        });
      });
      user.append(remove);
    }
    const text = document.createElement("p");
    text.textContent = comment.text;
    item.append(user, text);
    return item;
  }));
}

async function registerView() {
  if (!state.article || !state.user || state.profile?.status !== "active") return;
  const viewedKey = `piklance_article_viewed_${articleId}`;
  if (localStorage.getItem(viewedKey)) return;
  try {
    const result = await httpsCallable(functions, "registerArticleView")({ articleId });
    if (result.data?.counted === false) return;
    localStorage.setItem(viewedKey, "1");
    state.article.views = Number(state.article.views || 0) + 1;
    $("articleViews").textContent = `${state.article.views.toLocaleString("en-US")} مشاهدة`;
  } catch (error) {
    console.warn("Unable to register article view", error);
  }
}

$("commentForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!state.user || state.profile?.status !== "active") {
    toast("يجب تسجيل الدخول لإضافة تعليق.");
    return;
  }
  const text = $("commentText").value.trim();
  if (!text) return;
  const button = event.currentTarget.querySelector("button");
  button.disabled = true;
  try {
    await addDoc(collection(db, "articles", articleId, "comments"), {
      authorUid: state.user.uid,
      authorName: state.profile.name || state.user.email || "مستخدم PikLance",
      text,
      status: "published",
      createdAt: serverTimestamp()
    });
    event.currentTarget.reset();
    toast("تم نشر تعليقك.");
  } catch (error) {
    console.error("Unable to publish comment", error);
    toast("تعذر نشر التعليق حالياً.");
  } finally {
    button.disabled = false;
  }
});

["likeArticle", "likeArticleMobile"].forEach(id => $(id).addEventListener("click", toggleLike));
["shareArticle", "shareArticleMobile"].forEach(id => $(id).addEventListener("click", shareArticle));
$("articleConfirmAction").addEventListener("click", runArticleConfirmAction);
document.querySelectorAll("[data-close-article-confirm]").forEach(control => control.addEventListener("click", closeArticleConfirm));
$("articleConfirmModal").addEventListener("click", event => { if (event.target === $("articleConfirmModal")) closeArticleConfirm(); });
document.addEventListener("keydown", event => { if (event.key === "Escape") closeArticleConfirm(); });

if (!articleId) {
  showArticleUnavailable("المقال غير موجود.");
} else {
  try {
    const snapshot = await getDoc(doc(db, "articles", articleId));
    if (!snapshot.exists() || snapshot.data().status !== "published") {
      showArticleUnavailable("المقال غير موجود أو لم يعد منشوراً.");
    } else {
      const bodySnapshot = await getDoc(doc(db, "articleBodies", articleId)).catch(error => {
        if (!snapshot.data().body) throw error;
        return null;
      });
      state.article = { id: snapshot.id, ...snapshot.data(), body: bodySnapshot?.exists() ? bodySnapshot.data().body : (snapshot.data().body || "") };
      renderArticle(state.article);
      loadRelatedArticles(state.article);
      const count = Number(state.article.likesCount || 0).toLocaleString("en-US");
      $("likesCount").textContent = count;
      $("likesCountMobile").textContent = count;
      onSnapshot(doc(db, "articles", articleId), current => {
        if (!current.exists()) return;
        const data = current.data();
        state.article = { ...state.article, ...data };
        const likesCount = Number(data.likesCount || 0).toLocaleString("en-US");
        $("likesCount").textContent = likesCount;
        $("likesCountMobile").textContent = likesCount;
        $("commentsCount").textContent = Number(data.commentsCount || state.comments.length || 0).toLocaleString("en-US");
        $("articleViews").textContent = `${Number(data.views || 0).toLocaleString("en-US")} مشاهدة`;
      });
      onSnapshot(query(collection(db, "articles", articleId, "comments"), where("status", "==", "published"), orderBy("createdAt", "desc"), limit(30)), renderComments);
      registerView();
    }
  } catch (error) {
    console.error("Unable to load article", error);
    if ($("articlePage").hidden) $("articleState").textContent = "تعذر تحميل المقال حالياً. يرجى إعادة المحاولة.";
    else toast("تعذر تحديث المقال حالياً. يمكنك متابعة القراءة.");
  }
}

onAuthStateChanged(auth, async user => {
  state.user = user;
  state.profile = null;
  if (user) {
    const profile = await getDoc(doc(db, "users", user.uid));
    if (profile.exists()) state.profile = profile.data();
    if (articleId) onSnapshot(doc(db, "articles", articleId, "likes", user.uid), like => {
      state.likeIds = like.exists() ? [user.uid] : [];
      setLikeState(like.exists());
    });
  }
  $("commentHint").textContent = user && state.profile?.status === "active"
    ? `سيظهر تعليقك باسم ${state.profile.name || user.email}.`
    : "يجب تسجيل الدخول بحساب نشط لإضافة تعليق.";
  setLikeState(Boolean(user && state.likeIds.includes(user.uid)));
  renderComments();
  registerView();
});
