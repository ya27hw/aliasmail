// Keep untrusted markup inert during parsing, then render only in the scriptless reader frame.
const REMOVE = "script,iframe,frame,frameset,object,embed,applet,form,input,button,select,textarea,meta,link,base,svg,math,noscript,template,audio,video,track,area,portal";
const DROP = new Set([
  "href", "xlink:href", "srcset", "background", "poster", "action", "formaction", "ping", "srcdoc",
  "dynsrc", "lowsrc", "target", "download", "autofocus", "contenteditable", "tabindex", "data-mail-link",
  "referrerpolicy", "attributionsrc", "usemap", "ismap", "crossorigin",
]);
const SAFE_IMAGE = /^data:image\/(png|gif|jpe?g|webp|avif);/i;
const FRAME_STYLE = `
  html { background: white; }
  body { margin: 0; padding: 16px; color: #14171c; background: white; font: 15px/1.5 system-ui, sans-serif; overflow-wrap: anywhere; }
  html,body { height: auto !important; min-height: 0 !important; }
  img,table,div,pre { max-width: 100% !important; box-sizing: border-box; }
  img { height: auto !important; }
  pre { white-space: pre-wrap; }
  a[data-mail-link] { color: #2346b0; cursor: pointer; text-decoration: underline; }
  a[data-mail-link]:focus-visible { outline: 2px solid #2346b0; outline-offset: 2px; }
`;

export type PreparedMail = { srcDoc: string; blockedImages: number; missingImages: number; links: string[] };

export function mailLink(raw: string): string | null {
  const value = raw.trim();
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return null;
  try {
    if (/^mailto:/i.test(value)) {
      // Only the recipient is transferred into a new draft. Never trust headers in a mailto URL.
      const address = decodeURIComponent(new URL(value).pathname);
      return /^[^\s@,;<>?]+@[^\s@,;<>?]+$/.test(address) ? "mailto:" + address : null;
    }
    if (!/^(https?:)?\/\//i.test(value)) return null;
    const url = new URL(value.startsWith("//") ? "https:" + value : value);
    return url.hostname && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function imageUrl(value: string): string | null {
  const src = value.trim();
  if (SAFE_IMAGE.test(src)) return src;
  return /^(https?:)?\/\//i.test(src) ? mailLink(src) : null;
}

function policy(allow: boolean) {
  return [
    "default-src 'none'", `img-src data:${allow ? " https: http:" : ""}`,
    "style-src 'unsafe-inline'", "font-src data:", "script-src 'none'", "base-uri 'none'", "form-action 'none'",
  ].join("; ");
}

export function prepareMailHtml(html: string, { allowRemoteImages }: { allowRemoteImages: boolean }): PreparedMail {
  const template = document.createElement("template");
  template.innerHTML = html;
  const doc = template.content;
  doc.querySelectorAll(REMOVE).forEach(el => el.remove());
  for (const picture of doc.querySelectorAll("picture")) {
    const image = picture.querySelector("img");
    const set = picture.querySelector("source[srcset]")?.getAttribute("srcset");
    if (image && set && !image.hasAttribute("srcset")) image.setAttribute("srcset", set);
  }
  doc.querySelectorAll("source").forEach(el => el.remove());
  const links: string[] = [];
  let blockedImages = 0;
  let missingImages = 0;
  for (const el of doc.querySelectorAll("*")) {
    const link = el.localName === "a" ? mailLink(el.getAttribute("href") ?? "") : null;
    const src = el.getAttribute("src") ?? "";
    const srcset = el.getAttribute("srcset") ?? "";
    const background = el.getAttribute("background");
    for (const { name, value } of Array.from(el.attributes)) {
      if (name.startsWith("on") || DROP.has(name) || name === "src" || /^(java|vb)script:/i.test(value.replace(/\s/g, ""))) {
        el.removeAttribute(name);
      }
    }
    if (link) {
      el.setAttribute("data-mail-link", String(links.push(link) - 1));
      el.removeAttribute("role");
    }
    if (el.localName === "img") {
      // For responsive and lazy-loaded mail choose one source, never pass a raw srcset through.
      const candidates = [el.getAttribute("data-src") ?? "", src, ...srcset.split(",").map(s => s.trim().split(/\s/)[0])];
      const image = candidates.map(imageUrl).find(Boolean);
      if (image && (SAFE_IMAGE.test(image) || allowRemoteImages)) {
        el.setAttribute("src", image);
        el.setAttribute("referrerpolicy", "no-referrer");
        el.removeAttribute("loading");
      } else {
        if (image) blockedImages++;
        else if (/^cid:/i.test(src.trim())) missingImages++;
        const alt = el.getAttribute("alt")?.trim();
        const label = alt || (el.closest("a[data-mail-link]") ? "Linked picture" : "");
        el.replaceWith(document.createTextNode(label));
      }
    }
    if (background) {
      const url = imageUrl(background);
      if (url && (SAFE_IMAGE.test(url) || allowRemoteImages)) el.setAttribute("background", url);
      else if (url) blockedImages++;
    }
  }
  // Background-only messages also need the Load pictures action. The frame policy
  // blocks CSS loads, including escaped URLs that are hard to recognize as text.
  if (!allowRemoteImages && Array.from(doc.querySelectorAll("style,[style]")).some(el =>
    /url\s*\(\s*['"]?(?:https?:)?\/\//i.test(el.localName === "style" ? el.textContent ?? "" : el.getAttribute("style") ?? "")
  )) blockedImages++;

  const styles = Array.from(doc.querySelectorAll("style"), el => {
    el.remove();
    return el.outerHTML;
  }).join("");
  const srcDoc = [
    '<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">',
    `<meta http-equiv="Content-Security-Policy" content="${policy(allowRemoteImages)}">`,
    `<style>${FRAME_STYLE}</style>${styles}`,
    `</head><body>${template.innerHTML}</body></html>`,
  ].join("");
  return { srcDoc, blockedImages, missingImages, links };
}
