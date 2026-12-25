import { useAndroidBack } from "../app/useAndroidBack";
import { useQueryClient } from "@tanstack/react-query";
import type { Editor } from "@tiptap/react";
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2, Minus, SquarePen, Save, Send, Trash2, X } from "lucide-react";
import { ApiError, isTauri } from "../api/client";
import { api } from "../api/endpoints";
import { keys, useAccountsQuery, useAliasesQuery, useAliasSuggestionsQuery, useSendsQuery } from "../api/queries";
import type { Account, Draft, SendResult } from "../api/types";
import { useCompose, type ComposePrefill } from "../app/compose";
import { usePreferences } from "../app/usePreferences";
import { queueSend, type Draft as Queued } from "../lib/outbox";
import { docToText, hasFormatting, positionAfterBlocks, replaceRun, textToDoc, type RichDoc } from "../lib/richText";
import { blockedChips, parseEntry, type Chip } from "../lib/recipients";
import { defaultAliasId } from "../lib/sendAs";
import { quoteBlock } from "../lib/quote";
import { signatureBlock, signatureFor, signatureWanted } from "../lib/signatures";
import { RecipientField } from "./RecipientField";
import { Banner, Button, Dialog, IconButton, Input, Listbox, LoadingRows, useToast } from "./ui";

// The editor is its own module, so the rest of the app does not load it until a message is written.
const RichEditor = lazy(() => import("./RichEditor"));

type FieldName = "to" | "cc" | "bcc";
type Chips = Record<FieldName, Chip[]>;

const FIELDS: FieldName[] = ["to", "cc", "bcc"];
// The words that say a file is attached. This app cannot attach files, so such a message would go out without one.
const ATTACHMENT = /\battach(?:ed|es|ing|ment|ments)?\b/i;
const NO_SUBJECT = "The subject is empty.";

// The editor keeps an empty line after a quote that ends the message, so the cursor can sit below it. The text has no such
// line, so it is left out when the text of a signature is joined to the body.
function withoutEditorLine(content: RichDoc[]): RichDoc[] {
  const last = content[content.length - 1];
  const before = content[content.length - 2];
  const empty = last?.type === "paragraph" && (last.content ?? []).length === 0;
  return empty && before?.type === "blockquote" ? content.slice(0, -1) : content;
}

export function methodLabel(account: Account): string {
  if (account.smtp.tls === "none") return "Plain SMTP";
  return account.smtp.tls === "ssl" ? "SSL/TLS" : "STARTTLS";
}

export function ComposeWindow({ prefill, onClose }: { prefill: ComposePrefill; onClose: () => void }) {
  const accounts = useAccountsQuery();
  const aliases = useAliasesQuery();
  const sends = useSendsQuery();
  const queryClient = useQueryClient();
  const { toast, setNoticeHost } = useToast();
  const { openCompose, setActiveDraftId } = useCompose();
  const { preferences, settings } = usePreferences();
  const enabledAliases = useMemo(() => (aliases.data ?? []).filter((alias) => alias.enabled), [aliases.data]);
  const desktop = isTauri();

  const [accountId, setAccountId] = useState<number | undefined>(prefill.accountId);
  const [aliasId, setAliasId] = useState<number | undefined>(prefill.aliasId);
  const [chips, setChips] = useState<Chips>({ to: [], cc: [], bcc: [] });
  // Cc and Bcc are hidden until they are asked for, or until they hold a recipient.
  const [showCc, setShowCc] = useState(() => (prefill.cc ?? []).length > 0);
  const [showBcc, setShowBcc] = useState(() => (prefill.bcc ?? []).length > 0);
  const [subject, setSubject] = useState(prefill.subject ?? "");
  // The body as the editor holds it. It starts with the quote of a reply or forward, or with the text of a restored or
  // saved message. The signature is added once the account and the settings are known.
  const [initialBody] = useState<string | RichDoc>(() => {
    if (prefill.bodyHtml) return prefill.bodyHtml;
    if (prefill.body !== undefined) return textToDoc(prefill.body);
    return textToDoc(quoteBlock(prefill.quote));
  });
  const [ready, setReady] = useState(false);
  const [minimised, setMinimised] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // The checks to confirm before the message goes out, or null while the dialog is closed.
  const [checks, setChecks] = useState<string[] | null>(null);
  // Whether the leave dialog is open. It asks what to do with a message that has words in it.
  const [leaving, setLeaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  // The saved draft this window edits, and what the last save said.
  const [draftNote, setDraftNote] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const revision = useRef(0);
  const markChanged = () => { revision.current += 1; setDraftNote(""); };
  // The alias form: null while it is closed, otherwise the note typed so far.
  const [aliasNote, setAliasNote] = useState<string | null>(null);
  const [creatingAlias, setCreatingAlias] = useState(false);
  const aliasRef = useRef<number | undefined>(undefined);
  const nextChipId = useRef(0);
  const seeded = useRef(false);
  const draftIdRef = useRef<number | undefined>(prefill.draftId);
  // The editor, once it is ready, and a body that arrived before it was.
  const editorRef = useRef<Editor | null>(null);
  const pendingDoc = useRef<RichDoc | null>(null);
  const initialDoc = useRef<RichDoc>(typeof initialBody === "string" ? textToDoc("") : initialBody);
  // The signature blocks last added to the message, so that choosing another From account can take them out again.
  const appliedBlock = useRef<RichDoc[]>([]);
  // A message taken back from its undo window, or a saved draft, already has its signature, so none is added again.
  const signatureSeeded = useRef(prefill.restored === true || prefill.body !== undefined || prefill.bodyHtml !== undefined);
  const placed = useRef(false);
  const confirmSendRef = useRef<HTMLButtonElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const subjectId = useId();

  useEffect(() => {
    aliasRef.current = aliasId;
  }, [aliasId]);

  // Android resizes the WebView for the keyboard and when changing displays.
  // Reveal the active field without stealing focus or resetting the selection.
  useEffect(() => {
    const reveal = () => {
      const active = document.activeElement;
      if (!active || !sectionRef.current?.contains(active)) return;
      if (active.matches("input, textarea, [contenteditable=true]")) {
        active.scrollIntoView({ block: "nearest" });
        if (editorRef.current?.isFocused) editorRef.current.commands.scrollIntoView();
      }
    };
    window.addEventListener("resize", reveal);
    return () => window.removeEventListener("resize", reveal);
  }, []);

  // On open, the To field takes focus when there is no recipient yet. Otherwise the message does, once the editor is ready.
  useEffect(() => {
    if (!prefill.to || prefill.to.length === 0) document.getElementById("recipients-to")?.focus();
  }, []);

  useEffect(() => {
    if (accountId === undefined && accounts.data && accounts.data.length > 0) {
      setAccountId((accounts.data.find((account) => account.is_default) ?? accounts.data[0]).id);
    }
  }, [accountId, accounts.data]);

  // The body as it stands. Before the editor is ready, it is the body the window opened with.
  const currentDoc = (): RichDoc => editorRef.current?.getJSON() ?? pendingDoc.current ?? initialDoc.current;

  // Replaces the body. Before the editor is ready, the new body waits for it.
  const applyDoc = (next: RichDoc) => {
    const editor = editorRef.current;
    if (editor) editor.commands.setContent(next, { emitUpdate: true });
    else pendingDoc.current = next;
  };

  // The signature of a message as blocks, or none when none is wanted. Below the body, its first line is left out: the
  // text joins that empty line to the body's last line. Above the quote it stays, because the quote's first line joins it.
  const blocksFor = (accountFor: number | undefined, kind: "new" | "reply" | "forward", above: boolean): RichDoc[] => {
    const text = signatureFor(preferences, accountFor);
    if (!text || !signatureWanted(preferences, kind)) return [];
    const full = textToDoc(signatureBlock(text, preferences.signature_separator)).content ?? [];
    return above ? full : full.slice(1);
  };

  // Whether a signature goes above the quote of a reply or forward, under the settings.
  const aboveQuoteFor = (kind: "new" | "reply" | "forward"): boolean =>
    preferences.signature_above_quote && kind !== "new" && Boolean(prefill.quote);

  // The body with a block joined to it, the way the text joins: an empty first line merges into the line it touches.
  const joinBlock = (base: RichDoc, block: RichDoc[], above: boolean): RichDoc => {
    const body = base.content ?? [];
    if (block.length === 0) return base;
    const startsEmpty = body[0]?.type === "paragraph" && (body[0].content ?? []).length === 0;
    if (above) return { ...base, content: [...block, ...body.slice(startsEmpty ? 1 : 0)] };
    return { ...base, content: [...withoutEditorLine(body), ...block] };
  };

  // Once the account, the settings and the editor are known, the signature goes in and the cursor is placed. A reply or
  // forward starts with the cursor above its quote, or below it when the settings say so.
  useEffect(() => {
    if (placed.current || !ready || settings.isPending || accounts.isPending) return;
    if (accountId === undefined && (accounts.data ?? []).length > 0) return;
    placed.current = true;
    const kind = prefill.kind ?? "new";
    const editor = editorRef.current;
    if (!editor) return;
    if (signatureSeeded.current) return;
    signatureSeeded.current = true;
    const above = aboveQuoteFor(kind);
    const block = blocksFor(accountId, kind, above);
    appliedBlock.current = block;
    const bodyLength = withoutEditorLine(currentDoc().content ?? []).length;
    if (block.length > 0) editor.commands.setContent(joinBlock(currentDoc(), block, above), { emitUpdate: true });
    if (!prefill.quote || prefill.restored) return;
    // The cursor goes above the quote, or after it when the settings say so and the signature is not above the quote.
    const quoteEnd = positionAfterBlocks(editor.getJSON(), bodyLength);
    const place = preferences.reply_cursor === "below" && !preferences.signature_above_quote ? quoteEnd : 1;
    editor.commands.focus(place);
  }, [ready, accountId, accounts.isPending, settings.isPending, preferences, prefill.kind, prefill.quote]);

  // Send as starts on the alias of the last send. It waits until the sends are current, so a stale list cannot pick the wrong alias.
  useEffect(() => {
    if (aliasId !== undefined || sends.isPending || sends.isFetching) return;
    const preferred = defaultAliasId(aliases.data ?? [], sends.data ?? []);
    if (preferred !== undefined) setAliasId(preferred);
  }, [aliasId, aliases.data, sends.data, sends.isPending, sends.isFetching]);

  // Choosing another From account swaps its signature in for the one that was added. Without one added, the new
  // account's signature is added at the foot of the message.
  const changeAccount = (next: number) => {
    markChanged();
    const kind = prefill.kind ?? "new";
    const above = aboveQuoteFor(kind);
    const block = blocksFor(next, kind, above);
    const previous = appliedBlock.current;
    appliedBlock.current = block;
    setAccountId(next);
    const base = currentDoc();
    if (previous.length > 0) {
      const swapped = replaceRun(base, previous, block);
      if (swapped) applyDoc(swapped);
    } else if (block.length > 0) {
      applyDoc(joinBlock(base, block, above));
    }
  };

  const update = (field: FieldName, id: string, patch: Partial<Chip>) => {
    setChips((current) => ({
      ...current,
      [field]: current[field].map((chip) => (chip.id === id ? { ...chip, ...patch } : chip)),
    }));
  };

  const resolveChip = async (field: FieldName, chip: Chip, alias: number) => {
    try {
      const result = await api.resolve(alias, chip.text);
      if (aliasRef.current !== alias) return;
      update(field, chip.id, {
        state: result.reused ? "reused" : "ready",
        reverse: result.reverse_alias_address,
        reason: undefined,
      });
    } catch (caught) {
      if (aliasRef.current !== alias) return;
      const message = caught instanceof Error ? caught.message : "SimpleLogin did not answer.";
      if (caught instanceof ApiError && caught.status === 422) {
        update(field, chip.id, { state: "invalid", reason: message });
      } else {
        update(field, chip.id, { state: "refused", reason: message });
      }
    }
  };

  const addChip = (field: FieldName, text: string) => {
    nextChipId.current += 1;
    const id = `chip-${nextChipId.current}`;
    const parsed = parseEntry(text);
    if (!parsed) {
      setChips((current) => ({
        ...current,
        [field]: [...current[field], { id, text, name: "", address: text, state: "invalid" }],
      }));
      return;
    }
    const chip: Chip = { id, text: text.trim(), name: parsed.name, address: parsed.address, state: "creating" };
    setChips((current) => ({ ...current, [field]: [...current[field], chip] }));
  };

  const [automatic, setAutomatic] = useState(!prefill.restored && prefill.accountId == null && prefill.aliasId == null);
  const [typedTo, setTypedTo] = useState("");
  const [preview, setPreview] = useState("");
  // Only consult local history while typing. A partial address must never trigger contact creation.
  useEffect(() => {
    const address = parseEntry(typedTo)?.address;
    if (!automatic || !address || !address.split("@")[1]?.includes(".") || chips.to.length || chips.cc.length || chips.bcc.length) {
      setPreview("");
      return;
    }
    const timer = window.setTimeout(() => setPreview(address), 200);
    return () => window.clearTimeout(timer);
  }, [typedTo, automatic, chips]);
  const firstTo = chips.to.find((chip) => chip.state !== "invalid")?.address.trim().toLowerCase()
    ?? (typedTo && !chips.cc.length && !chips.bcc.length ? preview : "");
  const suggestions = useAliasSuggestionsQuery(desktop ? firstTo : "");
  const suggested = suggestions.data?.find((item) => item.reason === "to_recipient" && item.enabled);
  const suggestionShown = !automatic && !prefill.restored && suggested !== undefined && suggested.sl_alias_id !== aliasId;
  const [matchedFor, setMatchedFor] = useState<string | null>(null);
  const [matched, setMatched] = useState(false);
  const choosing = automatic && matchedFor !== firstTo;
  const manual = () => { setAutomatic(false); setMatchedFor(null); };

  // Every chip still "creating" is looked up once for the alias in use. This covers chips typed before
  // the aliases loaded, and chips whose alias has just changed.
  const aliasAvailable = enabledAliases.some((alias) => alias.sl_alias_id === aliasId);
  const requested = useRef(new Set<string>());
  useEffect(() => {
    if (aliasId === undefined || !aliasAvailable || choosing) return;
    FIELDS.forEach((field) =>
      chips[field].forEach((chip) => {
        const key = `${aliasId}:${chip.id}`;
        if (chip.state !== "creating" || requested.current.has(key)) return;
        requested.current.add(key);
        void resolveChip(field, chip, aliasId);
      }),
    );
  }, [aliasId, aliasAvailable, chips, choosing]);

  // The prefilled recipients are added once, after the alias is known, so each one resolves.
  useEffect(() => {
    if (seeded.current || aliasId === undefined) return;
    seeded.current = true;
    FIELDS.forEach((field) => (prefill[field] ?? []).forEach((text) => addChip(field, text)));
  }, [aliasId]);

  const removeChip = (field: FieldName, id: string) => {
    markChanged();
    setChips((current) => ({ ...current, [field]: current[field].filter((chip) => chip.id !== id) }));
  };

  const changeAlias = (next: number) => {
    if (next === aliasId) return;
    requested.current.clear();
    markChanged();
    aliasRef.current = next;
    setAliasId(next);
    FIELDS.forEach((field) => {
      chips[field].forEach((chip) => {
        if (chip.state === "invalid") return;
        update(field, chip.id, { state: "creating", reason: undefined, reverse: undefined });
      });
    });
  };

  // Do not create a reverse address under a fallback alias while history is loading.
  // Apply once per first recipient so background refreshes cannot change a message mid-edit.
  useEffect(() => {
    if (!choosing || accounts.isPending || aliases.isPending || sends.isPending || sends.isFetching ||
        (desktop && firstTo && (suggestions.isPending || suggestions.isFetching))) return;
    const available = accounts.data ?? [];
    const recent = desktop ? undefined : sends.data?.find((send) =>
      send.status === "sent" && send.recipients?.some((r) => r.kind === "to" && !r.error && r.email.trim().toLowerCase() === firstTo) &&
      available.some((account) => account.id === send.account_id && account.email.toLowerCase() === send.from_address?.toLowerCase()) &&
      enabledAliases.some((alias) => alias.sl_alias_id === send.sl_alias_id));
    const prior = suggestions.data?.find((item) => item.enabled && item.last_account_id != null);
    const from = prior?.last_account_id ?? recent?.account_id;
    const as = prior?.sl_alias_id ?? recent?.sl_alias_id;
    const found = !!firstTo && available.some((a) => a.id === from) && enabledAliases.some((a) => a.sl_alias_id === as);
    const nextAccount = found ? from : (available.find((a) => a.is_default) ?? available[0])?.id;
    const nextAlias = found ? as : defaultAliasId(enabledAliases, sends.data ?? []);
    if (nextAccount != null && nextAccount !== accountId) {
      if (accountId == null) setAccountId(nextAccount);
      else changeAccount(nextAccount);
    }
    if (nextAlias != null && nextAlias !== aliasId) changeAlias(nextAlias);
    setMatched(found);
    setMatchedFor(firstTo);
  });

  const allChips = [...chips.to, ...chips.cc, ...chips.bcc];
  const blocked = blockedChips(allChips);
  const selectedAccount = accounts.data?.find((account) => account.id === accountId);
  const plain = selectedAccount?.smtp.tls === "none";
  const canSend =
    ready && !choosing && !sending && !saving && chips.to.length > 0 && blocked.length === 0 && !!selectedAccount && aliasAvailable;

  // What the message says now: its plain text, and its HTML when it has formatting. Read from the editor, so the two match.
  const snapshot = () => {
    const json = currentDoc();
    const editor = editorRef.current;
    return {
      json,
      text: docToText(json),
      html: editor && hasFormatting(json) ? editor.getHTML() : "",
    };
  };

  const hasWords = () => subject.trim() !== "" || snapshot().text.trim() !== "" || allChips.length > 0 || FIELDS.some((field) => Boolean((document.getElementById(`recipients-${field}`) as HTMLInputElement | null)?.value.trim())) || FIELDS.some((field) => (prefill[field] ?? []).length > 0) || draftIdRef.current !== undefined;



  // The message as it stands, for sending now or after its undo window.
  const draftOf = (from: number, via: number): Queued => {
    const snap = snapshot();
    return {
      accountId: from,
      aliasId: via,
      to: chips.to.map((chip) => chip.text),
      cc: chips.cc.map((chip) => chip.text),
      bcc: chips.bcc.map((chip) => chip.text),
      subject,
      body: snap.text,
      bodyHtml: snap.html || undefined,
      draftId: draftIdRef.current,
    };
  };

  const sendNow = (draft: Queued): Promise<SendResult> =>
    api.send({
      account_id: draft.accountId,
      sl_alias_id: draft.aliasId,
      to: draft.to,
      cc: draft.cc,
      bcc: draft.bcc,
      subject: draft.subject,
      body: draft.body,
      ...(draft.bodyHtml ? { body_html: draft.bodyHtml } : {}),
    });

  // A sent message no longer needs its saved draft, so the draft is removed.
  const forgetDraft = async (id: number | undefined) => {
    if (id === undefined || !desktop) return;
    try {
      await api.deleteDraft(id);
      queryClient.setQueryData<Draft[]>(keys.drafts, (rows) => rows?.filter((row) => row.id !== id));
      void queryClient.invalidateQueries({ queryKey: keys.drafts });
      void queryClient.invalidateQueries({ queryKey: keys.storage });
    } catch { toast("Sent, but the saved draft could not be removed.", "error"); }
  };

  // Says how a send went. The Sent list keeps the record in every case.
  const announce = (result: SendResult) => {
    void queryClient.invalidateQueries({ queryKey: keys.sends });
    if (result.status === "sent") toast("Sent.", "success");
    else if (result.status === "partial") toast("Partly sent. The refused people are listed in Sent.", "warning");
    else toast("Delivery unknown. Check your Sent folder before retrying.", "warning");
  };

  const deliver = async (draft: Queued) => {
    const result = await sendNow(draft);
    if (result.status === "failed") {
      void queryClient.invalidateQueries({ queryKey: keys.sends });
      throw new Error("Delivery failed. Check Sent before retrying.");
    }
    announce(result);
    if (result.status === "sent") {
      void queryClient.invalidateQueries({ queryKey: ["alias-suggestions"] });
      await forgetDraft(draft.draftId);
    }
    else if (draft.draftId !== undefined) toast("The saved draft was kept. Check Sent before retrying.", "warning");
  };

  const deliverQueued = async (draft: Queued) => {
    try {
      await deliver(draft);
    } catch (caught) {
      void queryClient.invalidateQueries({ queryKey: keys.sends });
      openCompose({ ...draft, restored: true });
      toast("Delivery failed or is unknown. Check Sent before retrying; your message has been reopened.", "error");
    }
  };

  // Sends after the undo window when there is one, and otherwise now. A failure now keeps the window open.
  const performSend = async () => {
    if (!canSend || accountId === undefined || aliasId === undefined) return;
    const draft = draftOf(accountId, aliasId);
    if (preferences.undo_send_seconds > 0) {
      queueSend(draft, preferences.undo_send_seconds, deliverQueued);
      onClose();
      return;
    }
    setSending(true);
    setError("");
    try {
      await deliver(draft);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The message was not sent.");
    } finally {
      setSending(false);
    }
  };

  // Saves the message as a draft in the desktop app, or updates the draft this window already edits. Nothing is sent.
  const saveDraft = async (): Promise<boolean> => {
    if (savingRef.current || sending) return false;
    savingRef.current = true;
    setSaving(true);
    const savedRevision = revision.current;
    const snap = snapshot();
    try {
      const saved = await api.saveDraft({
        id: draftIdRef.current ?? null,
        account_id: accountId ?? null,
        alias_id: aliasId ?? null,
        to: [...chips.to.map((chip) => chip.text), (document.getElementById("recipients-to") as HTMLInputElement | null)?.value.trim() ?? ""].filter(Boolean).join("\n"),
        cc: [...chips.cc.map((chip) => chip.text), (document.getElementById("recipients-cc") as HTMLInputElement | null)?.value.trim() ?? ""].filter(Boolean).join("\n"),
        bcc: [...chips.bcc.map((chip) => chip.text), (document.getElementById("recipients-bcc") as HTMLInputElement | null)?.value.trim() ?? ""].filter(Boolean).join("\n"),
        subject,
        body_text: snap.text,
        body_html: snap.html,
      });
      draftIdRef.current = saved.id;
      setActiveDraftId(saved.id);
      setDraftNote(savedRevision === revision.current ? "Draft saved." : "Draft saved; newer changes are not saved.");
      void queryClient.invalidateQueries({ queryKey: keys.drafts });
      void queryClient.invalidateQueries({ queryKey: keys.storage });
      return savedRevision === revision.current;
    } catch (caught) {
      setDraftNote(caught instanceof Error ? `The draft was not saved. ${caught.message}` : "The draft was not saved.");
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // Closing with words in the window asks what to do with them. Closing an empty window just closes it.
  const requestClose = () => {
    if (savingRef.current || sending) return;
    if (!hasWords()) {
      onClose();
      return;
    }
    setLeaving(true);
  };

  useAndroidBack("compose", !minimised, requestClose);

  // Throws the message away: the saved draft, if there is one, goes too.
  const discard = async () => {
    if (savingRef.current || sending) return;
    if (desktop && draftIdRef.current !== undefined) {
      savingRef.current = true;
      setSaving(true);
      try {
        await api.deleteDraft(draftIdRef.current);
        void queryClient.invalidateQueries({ queryKey: keys.drafts });
        void queryClient.invalidateQueries({ queryKey: keys.storage });
      } catch (caught) {
        setDraftNote(caught instanceof Error ? `The draft was not discarded. ${caught.message}` : "The draft was not discarded.");
        return;
      } finally { savingRef.current = false; setSaving(false); }
    }
    setLeaving(false);
    onClose();
  };

  // What the message should be checked for before it goes out. The settings decide which checks apply.
  const checksFor = (): string[] => {
    const list: string[] = [];
    if (preferences.warn_empty_subject && subject.trim() === "") list.push(NO_SUBJECT);
    if (preferences.warn_attachment_mentioned && ATTACHMENT.test(snapshot().text)) {
      list.push("The message mentions an attachment, but this app cannot attach files.");
    }
    const people = chips.to.length + chips.cc.length + chips.bcc.length;
    if (preferences.warn_many_recipients > 0 && people > preferences.warn_many_recipients) {
      list.push(`This message goes to ${people} people.`);
    }
    return list;
  };

  // Send and Ctrl/Cmd+Enter come here. The checks come first, and the settings decide whether to ask every time.
  const requestSend = () => {
    if (!canSend) return;
    const pendingRecipient = FIELDS.map((field) => document.getElementById(`recipients-${field}`) as HTMLInputElement | null).find((input) => input?.value.trim());
    if (pendingRecipient) {
      setError("Add the address before sending by pressing Enter.");
      pendingRecipient.focus();
      return;
    }
    setError("");
    const list = checksFor();
    if (list.length > 0 || preferences.confirm_send) setChecks(list);
    else void performSend();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (preferences.shortcuts && !minimised && !sending && !saving && !document.querySelector('[role="dialog"]') && sectionRef.current?.contains(event.target as Node) && (event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        requestSend();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // A new alias, made with SimpleLogin when the person asks for one. The window then sends from it.
  const createAliasNow = async () => {
    setCreatingAlias(true);
    try {
      const note = aliasNote?.trim() ?? "";
      const created = await api.createAlias(note === "" ? null : note);
      await queryClient.invalidateQueries({ queryKey: keys.aliases });
      manual();
      changeAlias(created.sl_alias_id);
      setAliasNote(null);
      toast(`${created.email} is ready to send from.`, "success");
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : "The alias was not created.", "error");
    } finally {
      setCreatingAlias(false);
    }
  };

  const aliasOptions = enabledAliases.map((alias) => ({ value: alias.sl_alias_id, label: alias.email }));
  const accountOptions = (accounts.data ?? []).map((account) => ({
    value: account.id,
    label: `${account.email} (${methodLabel(account)})`,
  }));

  const onlySubjectCheck = checks !== null && checks.length === 1 && checks[0] === NO_SUBJECT;
  const checkTitle = onlySubjectCheck
    ? "Send without a subject?"
    : checks !== null && checks.length > 0
      ? "Check before sending"
      : "Send this message?";

  const windowTitle = prefill.kind === "reply" ? "Reply" : prefill.kind === "forward" ? "Forward" : prefill.draftId !== undefined ? "Draft" : "New message";

  // Desktop: a window at the bottom right. Phone: full screen, or a bar at the bottom when minimised.
  const placement = minimised
    ? "max-md:inset-x-0 max-md:bottom-0 max-md:top-auto md:right-6 md:bottom-6 md:w-[320px]"
    : expanded
      ? "max-md:inset-0 max-md:rounded-none max-md:border-0 md:right-6 md:bottom-6 md:h-[calc(100dvh-48px)] md:w-[min(880px,calc(100vw-48px))]"
      : "max-md:inset-0 max-md:rounded-none max-md:border-0 md:right-6 md:bottom-6 md:h-[min(680px,calc(100dvh-48px))] md:w-[min(640px,calc(100vw-48px))]";

  return (
    <section
      ref={sectionRef}
      data-compose-window=""
      data-minimised={minimised}
      aria-label="New message"
      className={`fixed z-30 flex flex-col rounded-[22px] bg-surface-raised shadow-e3 ${placement}`}
    >
      <header className="flex h-14 shrink-0 items-center gap-1 px-4 text-fg-muted">
        <SquarePen size={18} aria-hidden="true" className="mr-1 shrink-0 text-accent-text" />
        <h2 className="mr-auto truncate text-base font-semibold tracking-tight text-fg">{windowTitle}{minimised && subject.trim() ? ` · ${subject}` : ""}</h2>
        <IconButton label="Minimise" icon={Minus} pressed={minimised} onClick={() => setMinimised((value) => !value)} />
        <IconButton
          label="Expand"
          icon={expanded ? Minimize2 : Maximize2}
          pressed={expanded}
          className="max-md:hidden"
          onClick={() => setExpanded((value) => !value)}
        />
        <IconButton label="Close" icon={X} onClick={requestClose} />
      </header>

      {!minimised && <div className="shrink-0" ref={setNoticeHost} />}
      <div hidden={minimised} className={minimised ? "" : "min-h-0 flex-1 flex flex-col"}>
          <div inert={sending || saving} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            {accounts.data && accounts.data.length === 0 ? (
              <div className="px-4 pt-3">
                <Banner tone="warning">Add a sending account in Accounts before you send.</Banner>
              </div>
            ) : null}
            {aliases.data && !aliasAvailable && (aliasId !== undefined || !enabledAliases.length) && (
              <div className="px-4 pt-3">
                <Banner tone="warning">{enabledAliases.length
                  ? "Choose an available alias in Send as before sending."
                  : desktop ? "Choose Send as → New alias, or sync your aliases in Aliases." : "Sync your aliases in Aliases before sending."}</Banner>
              </div>
            )}
            <div className="compose-identity">
              <Listbox<number | "new">
                label="Send as"
                layout="inline"
                value={aliasId}
                options={desktop ? [{ value: "new", label: "New alias", action: true }, ...aliasOptions] : aliasOptions}
                onChange={(choice) => {
                  if (choice === "new") setAliasNote("");
                  else { manual(); setAliasNote(null); changeAlias(choice); }
                }}
                placeholder="No alias yet"
              />
              <Listbox
                label="From"
                layout="inline"
                value={accountId}
                options={accountOptions}
                onChange={(id) => { manual(); changeAccount(id); }}
                placeholder="Choose an account"
              />
              <div className="flex items-center gap-2 text-xs text-fg-muted">
                <button type="button" aria-pressed={automatic} onClick={() => automatic ? manual() : setAutomatic(true)}
                  className="shrink-0 rounded-full bg-surface px-3 py-1.5 font-semibold text-fg-muted aria-pressed:bg-accent aria-pressed:text-accent-fg">
                  Auto
                </button>
                <span role="status" className="min-w-0 break-words">{!automatic ? "You chose the sender. Recipients see the alias under Send as."
                  : choosing ? "Checking sender history…"
                  : firstTo && (desktop ? suggestions.isError : sends.isError) ? "History unavailable. Check the sender before sending."
                  : matched ? `Using the last alias and account for ${firstTo}.`
                  : firstTo ? "No previous match. Check Send as before sending."
                  : "Send as is the alias people see. Auto remembers the sender for the first person in To."}</span>
              </div>
              {suggestionShown && suggested ? (
                <p className="flex flex-wrap items-center gap-2 pb-1 text-small text-fg-muted">
                  Used with {firstTo} before.
                  <Button size="sm" variant="ghost" onClick={() => { manual(); changeAlias(suggested.sl_alias_id); }}>
                    Send from {suggested.email}
                  </Button>
                </p>
              ) : null}
              {aliasNote !== null ? (
                <div className="flex flex-wrap items-center gap-2 pb-2">
                  <Input
                    autoFocus
                    aria-label="Note for the new alias"
                    placeholder="A note, such as the shop it is for"
                    value={aliasNote}
                    onChange={(event) => setAliasNote(event.target.value)}
                    className="min-w-[200px] flex-1"
                  />
                  <Button size="sm" variant="primary" disabled={creatingAlias} onClick={() => void createAliasNow()}>
                    {creatingAlias ? "Creating…" : "Create alias"}
                  </Button>
                  <IconButton label="Cancel new alias" icon={X} disabled={creatingAlias} onClick={() => setAliasNote(null)} />
                </div>
              ) : null}
            </div>
            <RecipientField
              label="To"
              onTyping={setTypedTo}
              actions={!showCc || !showBcc ? (
              <div className="flex gap-1">
                {!showCc && chips.cc.length === 0 ? (
                  <Button size="sm" variant="ghost" className="copy-field" onClick={() => setShowCc(true)}>
                    Cc
                  </Button>
                ) : null}
                {!showBcc && chips.bcc.length === 0 ? (
                  <Button size="sm" variant="ghost" className="copy-field" onClick={() => setShowBcc(true)}>
                    Bcc
                  </Button>
                ) : null}
              </div>
            ) : null}
              onDraftChange={markChanged}
              chips={chips.to}
              onAdd={(text) => addChip("to", text)}
              onRemove={(id) => removeChip("to", id)}
            />
            {showCc || chips.cc.length > 0 ? (
              <RecipientField
                label="Cc"
                onDraftChange={markChanged}
                chips={chips.cc}
                autoFocus={showCc && chips.cc.length === 0 && !prefill.cc?.length}
                onAdd={(text) => addChip("cc", text)}
                onRemove={(id) => removeChip("cc", id)}
              />
            ) : null}
            {showBcc || chips.bcc.length > 0 ? (
              <RecipientField
                label="Bcc"
                onDraftChange={markChanged}
                chips={chips.bcc}
                autoFocus={showBcc && chips.bcc.length === 0 && !prefill.bcc?.length}
                onAdd={(text) => addChip("bcc", text)}
                onRemove={(id) => removeChip("bcc", id)}
              />
            ) : null}
            <div className="compose-subject">
              <label htmlFor={subjectId} className="sr-only">
                Subject
              </label>
              <input
                id={subjectId}
                placeholder="Subject"
                value={subject}
                spellCheck={preferences.spellcheck}
                onChange={(event) => { markChanged(); setSubject(event.target.value); }}
                className="w-full bg-transparent py-2 text-base font-semibold text-fg placeholder:text-fg-muted"
              />
            </div>
            <Suspense fallback={<LoadingRows variant="block" label="Opening the editor…" />}>
              <RichEditor
                initial={initialBody}
                label="Message"
                placeholder="Write your message"
                spellcheck={preferences.spellcheck}
                onReady={(editor) => {
                  editorRef.current = editor;
                  if (pendingDoc.current) {
                    editor.commands.setContent(pendingDoc.current, { emitUpdate: true });
                    pendingDoc.current = null;
                  }
                  if (prefill.to && prefill.to.length > 0) editor.commands.focus();
                  setReady(true);
                }}
                onChange={markChanged}
              />
            </Suspense>
          </div>
          <div className="compose-footer grid shrink-0 gap-2 px-4 py-3">
            {plain ? <Banner tone="warning">This account sends unencrypted (plain SMTP).</Banner> : null}
            {blocked.length > 0 ? (
              <Banner tone="warning">
                Fix {blocked.map((chip) => chip.address).join(", ")} to send. One blocked address stops the whole send.
              </Banner>
            ) : null}
            {error ? <Banner tone="error">{error}</Banner> : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" icon={Send} disabled={!canSend} onClick={() => requestSend()}>
                {sending ? "Sending…" : "Send"}
              </Button>
              {desktop ? (
                <Button variant="ghost" icon={Save} disabled={!ready || choosing || saving || sending} onClick={() => void saveDraft()}>
                  Save draft
                </Button>
              ) : null}
              <Button variant="ghost" icon={Trash2} aria-label="Discard" title="Discard" disabled={saving || sending} onClick={() => setLeaving(true)}>
                <span className="max-[400px]:sr-only">Discard</span>
              </Button>
              <span role="status" aria-live="polite" className="text-small text-fg-muted">
                {draftNote}
              </span>
              {preferences.shortcuts ? <span className="compose-shortcut ml-auto text-xs text-fg-muted max-md:hidden">⌘ / Ctrl + Enter</span> : null}
            </div>
          </div>
      </div>

      <Dialog
        title={checkTitle}
        open={checks !== null}
        onClose={() => setChecks(null)}
        size="sm"
        initialFocusRef={confirmSendRef}
        footer={
          <>
            <Button
              ref={confirmSendRef}
              variant="primary"
              onClick={() => {
                setChecks(null);
                void performSend();
              }}
            >
              Send
            </Button>
            <Button onClick={() => setChecks(null)}>Cancel</Button>
          </>
        }
      >
        {onlySubjectCheck ? (
          <p className="text-sm text-fg">The subject is empty. The message will go out without one.</p>
        ) : checks !== null && checks.length > 0 ? (
          <ul className="grid gap-2 text-sm text-fg">
            {checks.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg">Send this message now?</p>
        )}
      </Dialog>

      <Dialog
        title="Leave this message?"
        open={leaving}
        onClose={() => setLeaving(false)}
        size="sm"
        footer={
          <>
            {desktop ? (
              <Button
                variant="primary"
                disabled={saving || choosing}
                onClick={async () => {
                  if (await saveDraft()) { setLeaving(false); onClose(); }
                }}
              >
                Save draft
              </Button>
            ) : null}
            <Button variant="ghost" disabled={saving} onClick={() => void discard()}>
              Discard
            </Button>
            <Button onClick={() => setLeaving(false)}>Keep writing</Button>
          </>
        }
      >
        {draftNote ? <p role="status" className="text-sm text-fg">{draftNote}</p> : null}
        <p className="text-sm text-fg">
          {desktop
            ? "Save this message as a draft to keep writing later, or discard it."
            : "This message is not saved. Discard it, or keep writing."}
        </p>
      </Dialog>
    </section>
  );
}
