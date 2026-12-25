import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, CheckCircle, FileLock2, Smartphone } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useAndroidBack } from "../app/useAndroidBack";
import { Banner, Button, Dialog, Field, Input } from "./ui";

const failure = (error: unknown) => typeof error === "string" ? error : "Transfer failed. Check the file and try again.";

export function ExportAccounts() {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (busy) return;
    setCode(""); setSaved(""); setError(""); setOpen(false);
  };
  const save = async () => {
    setBusy(true); setError("");
    try {
      setSaved(await invoke<string>("export_transfer", { code }));
      setCode("");
    } catch (e) { setError(failure(e)); }
    finally { setBusy(false); }
  };
  return <>
    <Button icon={Smartphone} onClick={() => setOpen(true)}>Transfer to phone</Button>
    <Dialog title="Transfer to phone" open={open} onClose={close}
      footer={<>
        {!saved && <Button variant="primary" disabled={busy || !code.trim()} onClick={() => void save()}>Save encrypted file</Button>}
        <Button disabled={busy} onClick={close}>{saved ? "Done" : "Cancel"}</Button>
      </>}>
      {saved ? <div className="grid gap-3">
        <p role="status" className="break-all">Saved <strong>{saved}</strong> in Downloads.</p>
        <p>Move just this file to your phone. Select it in AliasMail before the code expires, then delete both copies.</p>
      </div> : <div className="grid gap-4">
        <p>On your phone, choose <strong>Import from desktop</strong> during setup. Only use a code displayed on your own phone.</p>
        <Field label="One-time phone code" hint="Enter all nine groups. Spaces are optional.">
          <Input type="password" autoComplete="off" spellCheck={false} maxLength={64} value={code} onChange={e => setCode(e.target.value)} />
        </Field>
        <p className="text-small text-fg-muted">Includes your SimpleLogin key and server, mailbox settings, passwords and selected folders. Mail, drafts and history stay on this computer.</p>
        {error && <Banner tone="error">{error}</Banner>}
      </div>}
    </Dialog>
  </>;
}

export function ImportAccounts({ onCancel }: { onCancel: () => void }) {
  const [code, setCode] = useState("");
  const [file, setFile] = useState<File>();
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const cancel = () => { if (!busy && !count) onCancel(); };
  useAndroidBack("dialog", count === 0, cancel);
  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    const clear = () => { void invoke("cancel_transfer").catch(() => undefined); };
    void invoke<string>("begin_transfer").then(value => {
      if (disposed) return;
      setCode(value);
      timer = window.setTimeout(() => {
        clear(); setCode(""); setFile(undefined); setError("Code expired. Go back and start a new transfer.");
      }, 900_000);
    }).catch(e => { if (!disposed) setError(failure(e)); });
    return () => { disposed = true; window.clearTimeout(timer); clear(); };
  }, []);
  const receive = async () => {
    if (!file || busy) return;
    setBusy(true); setError("");
    try {
      if (!file.size || file.size > 1024 * 1024) throw "Select an AliasMail file up to 1 MiB.";
      const text = await file.text();
      if (!text.startsWith("AliasMail-Setup-v1.")) throw "Choose the encrypted .aliasmail file from your computer.";
      const imported = await invoke<number>("import_transfer", { file: text });
      setCode(""); setFile(undefined); setCount(imported);
    } catch (e) { setError(failure(e)); }
    finally { setBusy(false); }
  };
  return <main className="min-h-dvh bg-canvas px-3 py-5">
    <section className="mx-auto grid max-w-[520px] grid-cols-1 gap-4 rounded-3xl bg-surface p-5 text-sm text-fg shadow-e2">
      {count ? <>
        <CheckCircle size={32} className="text-success" aria-hidden="true" />
        <h1 className="text-xl font-semibold">Transfer complete</h1>
        <p role="status">SimpleLogin and {count} {count === 1 ? "mailbox" : "mailboxes"} saved and verified on this device.</p>
        <p>Delete the transfer file from both devices. Opening the inbox will refresh aliases and can check for mail.</p>
        <Button variant="primary" onClick={() => { window.location.hash = "#/inbox"; window.location.reload(); }}>Open inbox</Button>
      </> : <>
        <FileLock2 size={28} className="text-accent" aria-hidden="true" />
        <h1 className="text-xl font-semibold">Import from desktop</h1>
        {code && <>
          <p>In AliasMail on your computer, go to <strong>Settings → Data → Transfer to phone</strong>. Enter this private code within 15 minutes.</p>
          <div className="rounded-2xl bg-accent-subtle p-3 text-center font-mono text-lg font-semibold tracking-widest text-accent-text">
            {code.match(/.{12}/g)?.map((line, i) => <div key={i}>{line.match(/.{4}/g)?.join(" ")}</div>)}
          </div>
          <p>Keep this screen open. Move the encrypted file to your phone, then select it below. Never share the code.</p>
          <input type="file" hidden ref={picker} onChange={event => {
            setFile(event.target.files?.[0]); event.target.value = ""; setError("");
          }} />
          <Button icon={ArrowDownToLine} disabled={busy} onClick={() => picker.current?.click()}>Choose transfer file</Button>
          {file && <>
            <p className="break-all text-small text-fg-muted">{file.name}</p>
            <p>Import the SimpleLogin key, mailboxes, passwords and folder choices from your own desktop file?</p>
            <Button variant="primary" disabled={busy} onClick={() => void receive()}>{busy ? "Verifying…" : "Import accounts"}</Button>
          </>}
        </>}
        {error && <Banner tone="error">{error}</Banner>}
        <Button variant="ghost" disabled={busy} onClick={cancel}>Back to setup</Button>
      </>}
    </section>
  </main>;
}
