import { useLayoutEffect, useRef, useState } from "react";
import type { PreparedMail } from "../lib/mailHtml";

type LinkBox = { label: string; url: string; first: boolean; left: number; top: number; width: number; height: number };

// WebKit does not reliably deliver activation events inside a scriptless document.
// Keep the controls in the app, clipped to the frame and aligned with the rendered
// lines and pictures. Nothing from the email is inserted as markup in the app.
function linkBoxes(doc: Document, urls: string[]): LinkBox[] {
  const boxes: LinkBox[] = [];
  for (const anchor of doc.querySelectorAll<HTMLAnchorElement>("a[data-mail-link]")) {
    const url = urls[Number(anchor.dataset.mailLink)];
    if (!url || getComputedStyle(anchor).visibility !== "visible") continue;
    const images = Array.from(anchor.querySelectorAll("img"));
    const label = anchor.textContent?.trim() || images.find(image => image.alt)?.alt || url;
    let first = true;
    // Inline image links often report a text baseline instead of the image's bounds.
    const items = anchor.textContent?.trim() || !images.length ? [anchor, ...images] : images;
    for (const item of items) {
      for (const rect of item.getClientRects()) {
        const { left, top, width, height } = rect;
        if (width <= 0 || height <= 0) continue;
        boxes.push({ label, url, first, left, top, width, height });
        first = false;
      }
    }
  }
  return boxes;
}

export function MailFrame({ mail, title, onLink }: {
  mail: PreparedMail;
  title: string;
  onLink: (url: string) => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [links, setLinks] = useState<LinkBox[]>([]);
  useLayoutEffect(() => {
    const frame = ref.current!;
    let pending = 0;
    let attempts = 0;
    let disconnect: (() => void) | undefined;
    setLinks([]);
    function connect() {
      cancelAnimationFrame(pending);
      const doc = frame.contentDocument;
      if (!doc?.body || doc.URL !== "about:srcdoc" || doc.readyState === "loading") {
        if (++attempts < 120) pending = requestAnimationFrame(connect);
        return;
      }
      disconnect?.();
      const measure = () => {
        const height = Math.ceil(Math.max(doc.body.scrollHeight, doc.body.getBoundingClientRect().height));
        frame.style.height = Math.min(100000, Math.max(48, height)) + "px";
        setLinks(linkBoxes(doc, mail.links));
      };
      const resize = new ResizeObserver(measure);
      resize.observe(doc.body);
      doc.querySelectorAll("img").forEach(image => resize.observe(image));
      doc.addEventListener("scroll", measure);
      measure();
      disconnect = () => {
        resize.disconnect();
        doc.removeEventListener("scroll", measure);
      };
    }
    // Render text and controls even when an image server is slow.
    pending = requestAnimationFrame(connect);
    frame.addEventListener("load", connect);
    return () => {
      cancelAnimationFrame(pending);
      frame.removeEventListener("load", connect);
      disconnect?.();
    };
  }, [mail]);

  return (
    <div className="relative min-w-0 overflow-clip rounded-md border border-line bg-white">
      <iframe ref={ref} title={title} sandbox="allow-same-origin" referrerPolicy="no-referrer"
        srcDoc={mail.srcDoc} className="block h-12 w-full border-0" />
      {links.map(({ label, url, first, ...rect }, i) => (
        <button key={i} type="button" role="link" aria-label={label} title={url}
          tabIndex={first ? 0 : -1} aria-hidden={!first || undefined}
          className="absolute cursor-pointer bg-transparent focus-inset"
          style={rect} onClick={() => onLink(url)} />
      ))}
    </div>
  );
}
