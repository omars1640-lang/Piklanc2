import { safeImageUrl } from "./safe-image-url.js";

export function articleCover(article, className, priority = false) {
  const cover = document.createElement("div");
  cover.className = className;
  const url = safeImageUrl(article.coverUrl);
  if (!url) return cover;
  const image = document.createElement("img");
  image.alt = article.coverAlt || article.title || "";
  image.width = 1600;
  image.height = 900;
  image.loading = priority ? "eager" : "lazy";
  image.decoding = "async";
  if (priority) image.fetchPriority = "high";
  image.addEventListener("error", () => { image.hidden = true; }, { once: true });
  image.src = url;
  cover.append(image);
  return cover;
}
