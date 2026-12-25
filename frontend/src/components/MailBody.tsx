import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { keys } from "../api/queries";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../api/client";
import { useCompose } from "../app/compose";
import { mailLink, prepareMailHtml } from "../lib/mailHtml";
import type { MailMessage } from "../api/types";
import { MailFrame } from "./MailFrame";
import { Banner, Button, Dialog } from "./ui";

// The HTML of one received message, cleaned and shown in a locked frame. Pictures from the web stay blocked unless the
// settings allow them, the sender is on the list of senders whose pictures load, or the reader loads them for this message.
export function MailBody({
  message,
  loadPictures,
  onAlwaysLoad,
}: {
  message: MailMessage;
  loadPictures: boolean;
  onAlwaysLoad?: () => void;
}) {
  const [link, setLink] = useState<string | null>(null);
  const client = useQueryClient();
  const [retrieval, setRetrieval] = useState<"idle" | "loading" | "failed">("idle");
  const restore = async () => {
    setRetrieval("loading");
    try {
      const body_html = await invoke<string>("restore_inline_images", { id: message.id });
      client.setQueryData<MailMessage>(keys.message(message.id), current => current && { ...current, body_html });
      setRetrieval("idle");
    } catch {
      setRetrieval("failed");
    }
  };
  const [showPictures, setShowPictures] = useState(false);
  const allow = loadPictures || showPictures;
  const prepared = useMemo(() => prepareMailHtml(message.body_html, { allowRemoteImages: allow }), [message.body_html, allow]);

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      {prepared.blockedImages > 0 && !allow ? (
        <Banner
          tone="info"
          action={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => setShowPictures(true)}>
                Load pictures
              </Button>
              {onAlwaysLoad ? (
                <Button size="sm" variant="ghost" onClick={onAlwaysLoad}>
                  Always load from this sender
                </Button>
              ) : null}
            </div>
          }
        >
          Some pictures were blocked. They can tell the sender that you opened this message.
        </Banner>
      ) : null}
      {prepared.missingImages > 0 && isTauri() ? (
        <Banner action={
          <Button size="sm" variant="secondary" disabled={retrieval === "loading"} onClick={() => void restore()}>
            {retrieval === "loading" ? "Retrieving…" : "Retrieve embedded pictures"}
          </Button>
        }>
          {retrieval === "failed"
            ? "Couldn’t retrieve these pictures. They may be missing, unsupported or too large."
            : "This copy is missing embedded pictures. Retrieve them from your mail server."}
        </Banner>
      ) : null}
      <LinkDialog url={link} onClose={() => setLink(null)} />
      <MailFrame mail={prepared} onLink={setLink} title={`Message: ${message.subject || "no subject"}`} />
    </div>
  );
}

function LinkDialog({ url, onClose }: { url: string | null; onClose: () => void }) {
  const { openCompose } = useCompose();
  const [error, setError] = useState(false);
  if (!url) return null;
  const recipient = url.startsWith("mailto:") ? url.slice(7) : null;
  const close = () => { setError(false); onClose(); };
  const open = async () => {
    if (recipient) openCompose({ to: [recipient], kind: "new" });
    else if (isTauri()) {
      try {
        const browser = (window as Window & { aliasMailBrowser?: {
          postMessage: (address: string) => void;
          onmessage: ((event: MessageEvent) => void) | null;
        } }).aliasMailBrowser;
        if (browser) {
          await new Promise<void>((resolve, reject) => {
            const timer = window.setTimeout(() => { browser.onmessage = null; reject(); }, 5000);
            browser.onmessage = (event) => {
              window.clearTimeout(timer);
              browser.onmessage = null;
              if (event.data === "opened") resolve();
              else reject();
            };
            browser.postMessage(url);
          });
        } else {
          await invoke("open_mail_link", { url });
        }
      } catch {
        setError(true);
        return;
      }
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
    close();
  };
  return (
    <Dialog open title={recipient ? "Write an email?" : "Open this link?"} size="sm" onClose={close}
      footer={<>
        <Button variant="primary" onClick={() => void open()}>{recipient ? "New message" : "Open in browser"}</Button>
        <Button variant="ghost" onClick={close}>Cancel</Button>
      </>}>
      {!recipient ? <p className="mb-2 font-semibold text-fg">{new URL(url).host}</p> : null}
      <p dir="ltr" className="select-text text-fg-muted [overflow-wrap:anywhere]">{recipient ?? url}</p>
      {error ? <p className="mt-3 text-danger" role="alert">Couldn’t open the browser. Copy the address above instead.</p> : null}
    </Dialog>
  );
}

export function PlainMail({ text }: { text: string }) {
  const [link, setLink] = useState<string | null>(null);
  return (
    <pre className="min-w-0 max-w-[72ch] font-sans text-reading whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">
      {text.split(/(https?:\/\/[^\s<>"']+)/gi).map((part, i) => {
        if (i % 2 === 0) return part;
        const label = part.replace(/[.,;!?]+$/, "").replace(/\)$/, end => part.includes("(") ? end : "");
        const href = mailLink(label);
        if (!href) return part;
        return <span key={i}><a role="link" tabIndex={0} className="cursor-pointer text-accent-text underline"
          onClick={() => setLink(href)} onKeyDown={e => { if (e.key === "Enter") setLink(href); }}>{label}</a>{part.slice(label.length)}</span>;
      })}
      <LinkDialog url={link} onClose={() => setLink(null)} />
    </pre>
  );
}
