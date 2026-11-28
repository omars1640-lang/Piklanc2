// This small pure formatter is also bundled for the server by prepare-public-pages.cjs.
(function (root) {
  function linkParts(value) {
    const source = String(value || "");
    const parts = [];
    const pattern = /\[([^\]\n]{1,300})\]\((https?:\/\/[^\s<>]+)\)|https?:\/\/[^\s<>"']+/g;
    let end = 0;
    for (const match of source.matchAll(pattern)) {
      let rawUrl = match[2] || match[0];
      let suffix = "";
      if (!match[2]) {
        let extraClosings = (rawUrl.match(/\)/g) || []).length - (rawUrl.match(/\(/g) || []).length;
        while (/[.,،؛!?؟]$/.test(rawUrl) || (rawUrl.endsWith(")") && extraClosings > 0)) {
          if (rawUrl.endsWith(")")) extraClosings -= 1;
          suffix = rawUrl.slice(-1) + suffix;
          rawUrl = rawUrl.slice(0, -1);
        }
      }
      parts.push({ text: source.slice(end, match.index) });
      try {
        if (rawUrl.length > 4096) throw new Error("Link too long");
        const url = new URL(rawUrl);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Invalid link");
        parts.push({ text: match[1] || rawUrl, href: url.href });
        if (suffix) parts.push({ text: suffix });
      } catch { parts.push({ text: match[0] }); }
      end = match.index + match[0].length;
    }
    parts.push({ text: source.slice(end) });
    return parts;
  }

  function relatedArticles(articles, current) {
    const tags = new Set(Array.isArray(current.tags) ? current.tags : []);
    const score = article => (article.category === current.category ? 10 : 0)
      + (Array.isArray(article.tags) ? article.tags.filter(tag => tags.has(tag)).length : 0);
    return articles.filter(article => article.id !== current.id && article.status === "published")
      .sort((a, b) => score(b) - score(a)).slice(0, 3);
  }

  const api = { linkParts, relatedArticles };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PikLanceArticleFormat = api;
})(typeof window === "undefined" ? {} : window);
