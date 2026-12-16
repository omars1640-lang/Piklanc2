import "./image-loading.js";
import "./latin-digits.js";

const footerCopy = "© 2026 PikLance. جميع الحقوق محفوظة.";

function ensureFooterCopy() {
  if (document.body?.dataset.noGlobalFooter === "true") return;
  const existing = document.querySelectorAll("footer small, .footer-bottom, .piklance-global-footer");
  if (existing.length) {
    existing.forEach(element => {
      element.textContent = footerCopy;
    });
    return;
  }

  const style = document.createElement("style");
  style.textContent = `
    .piklance-global-footer {
      width: 100%;
      padding: 18px 14px;
      color: var(--piklance-footer-muted, #5f687b);
      background: var(--piklance-footer-bg, #f7f8ff);
      border-top: 1px solid var(--piklance-footer-border, #e4e6f3);
      text-align: center;
      font: 600 12px/1.9 "Cairo", sans-serif;
    }
  `;
  const footer = document.createElement("footer");
  footer.className = "piklance-global-footer";
  footer.textContent = footerCopy;
  document.head.appendChild(style);
  document.body.appendChild(footer);
}

ensureFooterCopy();

function ensureFooterSocials() {
  if (document.querySelector(".piklance-footer-socials")) return;
  // Never select modal or form-action footers in the dashboards.
  let footer = document.querySelector("body > footer.footer, body > footer.blog-footer, body > footer.legal-footer, body > footer.piklance-global-footer");
  if (!footer) {
    footer = document.createElement("footer");
    footer.className = "piklance-social-footer";
    document.body.appendChild(footer);
  }
  const nav = document.createElement("nav");
  nav.className = "piklance-footer-socials";
  nav.setAttribute("aria-label", "حسابات PikLance على وسائل التواصل");
  const links = [
    ["facebook", "فيسبوك", "https://www.facebook.com/piklance/"],
    ["instagram", "إنستاغرام", "https://www.instagram.com/piklance"],
    ["whatsapp", "واتساب", "https://wa.link/07lhno"]
  ];
  links.forEach(([icon, label, href]) => {
    const link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", label);
    link.title = label;
    const image = document.createElement("img");
    image.src = new URL(`../assets/icons/light/social-${icon}.svg`, import.meta.url).href;
    image.alt = "";
    image.width = 24;
    image.height = 24;
    image.setAttribute("aria-hidden", "true");
    link.appendChild(image);
    nav.appendChild(link);
  });
  const copyright = footer.querySelector(".footer-bottom, small");
  if (copyright) copyright.before(nav);
  else footer.appendChild(nav);
}

ensureFooterSocials();
