import { useAndroidBack } from "../app/useAndroidBack";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Archive, Ellipsis, Forward, FolderInput, Inbox, Mail, RefreshCw, Reply, ReplyAll, Search, ShieldAlert, Star, Trash2 } from "lucide-react";
import { isTauri } from "../api/client";
import { api } from "../api/endpoints";
import { keys, useAccountsQuery, useAliasesQuery, useInboxQuery, useMessageQuery, useThreadQuery } from "../api/queries";
import type { CheckResult, MoveTarget } from "../api/types";
import { useCompose } from "../app/compose";
import { matches, useSearch } from "../app/search";
import { MailBody, PlainMail } from "../components/MailBody";
import { ListHeader, MailLayout } from "../components/MailLayout";
import { MoveFolderDialog } from "../components/MoveFolderDialog";
import { ThreadCards } from "../components/ThreadCards";
import { ReadingToolbar } from "../components/ReadingToolbar";
import { Avatar, Banner, Button, Dialog, EmptyState, ErrorState, Listbox, LoadingRows, Spinner, useToast } from "../components/ui";
import { formatListTime, formatTime } from "../lib/format";
import { usePreferences } from "../app/usePreferences";
import { MARK_READ_DELAY_MS } from "../lib/preferences";
import { replyAliasId, replyAllCc } from "../lib/replies";
import { forwardSubject, forwardText, longDate, replyQuote, replySubject } from "../lib/quote";
import { senderOf } from "../lib/senders";
import { folderLabel } from "../lib/folders";
import { SHORTCUT_EVENT, type ShortcutAction } from "../lib/shortcuts";

// The moment a message was sent or received, for sorting the list.
const timeOf = (row: { date: string; received_at: string }): number => Date.parse(row.date || row.received_at) || 0;

// The text the backend stores for a message that has only an HTML part.
const HTML_ONLY = "(no plain-text part)";

function initialsOf(text: string): string {
  const words = text.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((word) => word[0]?.toUpperCase() ?? "").join("") || "?";
}

// On a phone the reading pane replaces the list. Checked when a row is chosen.
function isPhone(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(width < 40rem)").matches;
}

// The views of the Inbox list in the desktop app. The browser shows every message, as before.
type InboxView = "primary" | "social" | "promotions" | "newsletters" | "starred" | "unread" | "all";

const CATEGORIES: Array<{ value: InboxView; label: string }> = [
  { value: "primary", label: "Primary" },
  { value: "social", label: "Social" },
  { value: "promotions", label: "Promotions" },
  { value: "newsletters", label: "Newsletters" },

];

export function InboxPage() {
  const inbox = useInboxQuery();
  const accounts = useAccountsQuery();
  const aliases = useAliasesQuery();
  const { preferences, change } = usePreferences();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { query, setQuery } = useSearch();
  const { openCompose } = useCompose();
  const [selected, setSelected] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [checks, setChecks] = useState<CheckResult[] | null>(null);
  const [folderChoice, setFolderChoice] = useState("all");
  const [checkFailure, setCheckFailure] = useState("");
  const [movingTo, setMovingTo] = useState(false);
  const [view, setView] = useState<InboxView>("all");
  const [more, setMore] = useState(false);
  const [movePending, setMovePending] = useState(false);
  const thread = useThreadQuery(selected, isTauri());
  const message = useMessageQuery(selected);
  const sender = message.data ? senderOf(message.data.from_name, message.data.from_address) : null;
  // The message last marked read automatically. Mark as unread stays unread until the message is opened again.
  const autoRead = useRef<number | null>(null);
  // Phone focus: the row to return to when Back is pressed, and whether Back should take focus once a message loads.
  const rowRefs = useRef(new Map<number, HTMLButtonElement>());
  const returnFocusTo = useRef<number | null>(null);
  const focusBackOnLoad = useRef(false);

  const backToList = () => {
    returnFocusTo.current = selected;
    setSelected(null);
  };
  useAndroidBack("reader", selected !== null, backToList);

  // The folders that have mail in the list. A folder that is no longer checked drops out of the choice, and the list
  // shows every folder again.
  const folderNames = [...new Set((inbox.data ?? []).map((row) => row.folder))];
  const shownFolder = folderNames.includes(folderChoice) ? folderChoice : "all";
  const rows = (inbox.data ?? [])
    .map((row) => ({ ...row, sender: senderOf(row.from_name, row.from_address) }))
    .filter((row) => shownFolder === "all" || row.folder === shownFolder)
    .filter((row) => query.trim() !== "" || view === "all" || (view === "starred" ? row.starred : view === "unread" ? !row.seen : row.category === view))
    .filter((row) => matches(query, row.subject, row.sender.name, row.sender.address, row.snippet))
    .sort((a, b) => (preferences.sort_order === "newest" ? timeOf(b) - timeOf(a) : timeOf(a) - timeOf(b)));

  // How many messages each view holds, for the tabs. They count the messages in the folder that is shown.
  const viewCounts: Record<InboxView, number> = { primary: 0, social: 0, promotions: 0, newsletters: 0, starred: 0, unread: 0, all: 0 };
  for (const row of inbox.data ?? []) {
    if (shownFolder !== "all" && row.folder !== shownFolder) continue;
    viewCounts.all += 1;
    if (!row.seen) viewCounts.unread += 1;
    viewCounts[row.category] += 1;
    if (row.starred) viewCounts.starred += 1;
  }

  // Replies arrive only through an account that receives. Without one, the Inbox says how to turn it on.
  const notReceiving = accounts.data !== undefined && !accounts.data.some((account) => account.imap.enabled);
  const openAccounts = () => {
    window.location.hash = "#/accounts";
  };

  // Choosing a message opens it. On a phone, focus moves to Back once the message loads.
  const choose = (id: number) => {
    autoRead.current = null;
    focusBackOnLoad.current = !preferences.reading_pane || isPhone();
    setSelected(id);
  };

  // Opening a message marks it read on the server, as the approved reading pane does. The "mark read" setting says
  // when: at once, after a pause, or never. Moving to another message cancels a pause that is still running.
  useEffect(() => {
    const open = message.data;
    const delay = MARK_READ_DELAY_MS[preferences.mark_read];
    if (!open || open.seen || autoRead.current === open.id || delay === null) return undefined;
    const markRead = () => {
      autoRead.current = open.id;
      void api.setSeen(open.id, true).then(() => {
        queryClient.setQueryData(keys.message(open.id), { ...open, seen: true });
        void queryClient.invalidateQueries({ queryKey: keys.inbox });
      }).catch((caught: unknown) => {
        toast(caught instanceof Error ? caught.message : "The message was not marked read.", "error");
      });
    };
    if (delay === 0) {
      markRead();
      return undefined;
    }
    const timer = window.setTimeout(markRead, delay);
    return () => window.clearTimeout(timer);
  }, [message.data, queryClient, toast, preferences.mark_read]);

  useEffect(() => {
    if (selected === null && returnFocusTo.current !== null) {
      rowRefs.current.get(returnFocusTo.current)?.focus();
      returnFocusTo.current = null;
    }
  }, [selected]);

  useEffect(() => {
    if (message.data && focusBackOnLoad.current) {
      focusBackOnLoad.current = false;
      document.getElementById("inbox-back")?.focus();
    }
  }, [message.data]);

  // AppShell sends the list and reader keys as events. This is set up again on each render, so the handler always sees
  // the list as it is on screen.
  useEffect(() => {
    const onShortcut = (event: Event) => {
      const action = (event as CustomEvent<ShortcutAction>).detail;
      if (action === "next" || action === "previous") {
        if (rows.length === 0) return;
        const index = rows.findIndex((row) => row.id === selected);
        const step = action === "next" ? 1 : -1;
        const target = rows[Math.min(Math.max(index + step, 0), rows.length - 1)];
        if (!target) return;
        choose(target.id);
        rowRefs.current.get(target.id)?.focus();
      } else if (action === "close") {
        if (selected === null) return;
        returnFocusTo.current = selected;
        setSelected(null);
      } else if (action === "reply") {
        document.getElementById("reply-message")?.click();
      } else if (action === "unread") {
        document.getElementById("mark-unread-message")?.click();
      }
    };
    window.addEventListener(SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(SHORTCUT_EVENT, onShortcut);
  });

  const runCheck = async () => {
    setChecking(true);
    setCheckFailure("");
    try {
      const results = await api.checkMail();
      setChecks(results);
      const news = results.reduce((total, result) => total + result.new_count, 0);
      if (news > 0) toast(`${news} new ${news === 1 ? "message" : "messages"}.`, "success");
      void queryClient.invalidateQueries({ queryKey: keys.inbox });
      void queryClient.invalidateQueries({ queryKey: keys.accounts });
    } catch (caught) {
      setCheckFailure(caught instanceof Error ? caught.message : "Checking for mail did not finish.");
    } finally {
      setChecking(false);
    }
  };

  // Mail is checked by itself the first time the Inbox opens. Check for mail stays for later checks.
  const checkedOnOpen = useRef(false);
  useEffect(() => {
    if (checkedOnOpen.current || accounts.data === undefined || !preferences.check_on_open) return;
    if (!accounts.data.some((account) => account.imap.enabled)) return;
    checkedOnOpen.current = true;
    void runCheck();
  }, [accounts.data, preferences.check_on_open]);

  const lastChecked = (accounts.data ?? [])
    .filter((account) => account.imap.enabled && account.imap_last_checked)
    .sort((a, b) => (a.imap_last_checked < b.imap_last_checked ? 1 : -1))[0];

  // Stars the open message on this computer. The mail server is never told.
  const toggleStar = async () => {
    if (!message.data) return;
    const starred = !message.data.starred;
    try {
      await api.setStarred(message.data.id, starred);
      queryClient.setQueryData(keys.message(message.data.id), { ...message.data, starred });
      void queryClient.invalidateQueries({ queryKey: keys.inbox });
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : "The star was not changed.", "error");
    }
  };

  // Opens a reply to the sender. A reply to all also copies everyone else on the original To line.
  const reply = (all: boolean) => {
    if (!message.data || !sender) return;
    const own = [message.data.account_email, ...(aliases.data ?? []).map((alias) => alias.email)];
    openCompose({
      kind: "reply",
      to: [sender.address],
      cc: all ? replyAllCc(message.data, own) : undefined,
      subject: replySubject(message.data.subject),
      quote: replyQuote(
        preferences.quote_style,
        { from: sender.name, address: sender.address, to: message.data.to_header, subject: message.data.subject, body: message.data.body_text },
        longDate(message.data.date || message.data.received_at),
      ),
      accountId: message.data.account_id,
      aliasId: replyAliasId(message.data, aliases.data ?? []),
    });
  };

  const toggleSeen = async (seen: boolean) => {
    if (!message.data) return;
    try {
      await api.setSeen(message.data.id, seen);
      queryClient.setQueryData(keys.message(message.data.id), { ...message.data, seen });
      void queryClient.invalidateQueries({ queryKey: keys.inbox });
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : "The flag was not changed. The Inbox is unchanged.", "error");
    }
  };

  // Moves the open message on the mail server. It leaves this list, and it shows again in its new folder once that folder
  // is checked. Desktop app only.
  const moveOpen = async (target: MoveTarget) => {
    if (!message.data || movePending) return;
    setMovePending(true);
    try {
      const moved = await api.moveMessage(message.data.id, target);
      setSelected((current) => current === message.data.id ? null : current);
      void queryClient.invalidateQueries({ queryKey: keys.inbox });
      toast(`Moved to ${folderLabel(moved.moved_to)} on the server.`, "success");
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : "The message was not moved. Nothing was changed.", "error");
    } finally {
      setMovePending(false);
    }
  };

  const otherRecipients = message.data ? replyAllCc(message.data, [
    message.data.account_email,
    ...(aliases.data ?? []).map((alias) => alias.email),
  ]) : [];
  const failed = checks?.filter((result) => !result.ok) ?? [];

  const header = (
    <>
      <ListHeader
        title="Inbox"
        meta={
          notReceiving
            ? undefined
            : lastChecked
              ? `Last checked ${formatTime(lastChecked.imap_last_checked)} · ${lastChecked.email}`
              : "Not checked yet"
        }
        actions={
          notReceiving ? (inbox.data?.length ? <Button size="sm" variant="ghost" onClick={openAccounts}>Enable receiving</Button> : undefined) : (
            <Button size="sm" variant="secondary" disabled={checking} icon={checking ? undefined : RefreshCw} onClick={() => void runCheck()}>
              {checking ? (
                <>
                  <Spinner />
                  Checking…
                </>
              ) : (
                "Check for mail"
              )}
            </Button>
          )
        }
      />
      {folderNames.length > 1 ? (
        <div className="px-4 pt-3">
          <Listbox
            label="Folder"
            value={shownFolder}
            options={[
              { value: "all", label: "All folders" },
              ...folderNames.map((name) => ({ value: name, label: folderLabel(name) })),
            ]}
            onChange={setFolderChoice}
          />
        </div>
      ) : null}
      {isTauri() && !query.trim() ? (
        <div role="group" aria-label="Inbox views" className="flex flex-wrap items-center gap-1 border-b border-line px-3 py-2">
          {(["all", "unread", "starred"] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => setView(key)}
              className={`rounded-md px-2 py-1.5 text-small font-medium max-md:min-h-11 ${view === key
                ? "bg-accent-subtle text-accent-text" : "text-fg-muted hover:bg-surface-muted"}`}
            >
              {{ all: "All", unread: "Unread", starred: "Starred" }[key]}
              {key === "unread" && viewCounts.unread > 0 ? ` ${viewCounts.unread}` : ""}
            </button>
          ))}
          <select
            aria-label="Category"
            value={CATEGORIES.some((category) => category.value === view) ? view : ""}
            className="ml-auto w-24 min-w-0 rounded-md bg-surface px-1 py-1.5 text-small text-fg-muted max-md:min-h-11"
            onChange={(event) => setView((event.target.value || "all") as InboxView)}
          >
            <option value="">Category</option>
            {CATEGORIES.map(({value, label}) => (
              <option key={value} value={value}>{label} ({viewCounts[value]})</option>
            ))}
          </select>
        </div>
      ) : null}
      {query.trim() ? (
        <p role="status" className="px-4 py-2 text-small text-fg-muted">
          Searching loaded mail across all categories{shownFolder !== "all" ? ` in ${shownFolder}` : ""}.
        </p>
      ) : null}
      {checkFailure || failed.length > 0 ? (
        <div className="grid gap-2 px-4 pt-3">
          {checkFailure ? (
            <Banner
              tone="error"
              action={
                <Button size="sm" variant="secondary" onClick={() => void runCheck()}>
                  Try again
                </Button>
              }
            >
              Couldn&apos;t check mail. {checkFailure} The Inbox is unchanged.
            </Banner>
          ) : null}
          {failed.map((result) => (
            <Banner
              key={result.account_email}
              tone="error"
              action={
                <Button size="sm" variant="secondary" onClick={() => void runCheck()}>
                  Try again
                </Button>
              }
            >
              Couldn&apos;t check mail for {result.account_email}: {result.error}. The Inbox is unchanged.
            </Banner>
          ))}
        </div>
      ) : null}
    </>
  );

  const list = (
    <>
      {inbox.isPending ? <LoadingRows label={checking ? "Checking for mail…" : "Loading mail…"} /> : null}
      {inbox.isError ? (
        <ErrorState title="Couldn't load your Inbox." detail={inbox.error.message} onRetry={() => void inbox.refetch()} />
      ) : null}
      {inbox.data && inbox.data.length === 0 && notReceiving ? (
        <EmptyState icon={Inbox} title="No replies yet." description="Receiving is off, so replies won’t arrive here. Turn it on in Accounts.">
          <Button variant="primary" onClick={openAccounts}>
            Open Accounts
          </Button>
        </EmptyState>
      ) : null}
      {inbox.data && inbox.data.length === 0 && !notReceiving ? (
        <EmptyState icon={Inbox} title="No mail yet. Replies to what you send appear here.">
          <Button variant="primary" disabled={checking} onClick={() => void runCheck()}>
            Check for mail
          </Button>
        </EmptyState>
      ) : null}
      {inbox.data && inbox.data.length > 0 && rows.length === 0 ? (
        <EmptyState icon={Search} title={query.trim() ? "No messages match your search." : "No messages in this view."}><Button variant="secondary" onClick={() => { setQuery(""); setFolderChoice("all"); setView("all"); }}>Reset filters</Button></EmptyState>
      ) : null}
      {rows.length > 0 ? (
        <ul className="divide-y divide-line">
          {rows.map((row) => {
            const chosen = selected === row.id;
            return (
              <li key={row.id}>
                <button
                  ref={(node) => {
                    if (node) rowRefs.current.set(row.id, node);
                    else rowRefs.current.delete(row.id);
                  }}
                  type="button"
                  onClick={() => choose(row.id)}
                  aria-current={chosen ? "true" : undefined}
                  className={`focus-inset grid w-full grid-cols-[8px_minmax(0,1fr)] gap-x-2.5 mail-row px-4 text-left transition-colors duration-120 ease-standard hover:bg-surface-muted ${
                    chosen ? "bg-accent-subtle shadow-[inset_3px_0_0_var(--accent)]" : ""
                  }`}
                >
                  <span className={`mt-1.5 size-2 rounded-full ${row.seen ? "" : "bg-accent"}`}>
                    {row.seen ? null : <span className="sr-only">Unread</span>}
                  </span>
                  <span className="grid min-w-0 gap-0.5">
                    <span className="flex min-w-0 items-baseline gap-2 text-sm">
                      <span className={`min-w-0 truncate ${row.seen ? "text-fg" : "font-semibold text-fg"}`}>
                        {preferences.sender_display === "address" ? row.sender.address : row.sender.name}
                      </span>
                      <span className="ml-auto shrink-0 text-small text-fg-muted tabular-nums">
                        {formatListTime(row.date || row.received_at, { dateStyle: preferences.date_style, clock: preferences.clock })}
                      </span>
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 text-sm">
                      {row.starred ? (
                        <Star size={13} strokeWidth={1.75} role="img" aria-label="Starred" className="shrink-0 text-accent" />
                      ) : null}
                      <span className={`truncate text-fg ${row.seen ? "" : "font-semibold"}`}>{row.subject || "(no subject)"}</span>
                    </span>
                    {preferences.preview_lines > 0 ? (
                      <span className={preferences.preview_lines === 2 ? "line-clamp-2 text-small break-words text-fg-muted" : "truncate text-small text-fg-muted"}>
                        {row.snippet === HTML_ONLY ? "HTML message" : row.snippet}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </>
  );

  const reading = (
    <>
      {selected === null ? <EmptyState icon={Mail} title="Choose a message to read it." /> : null}
      {selected !== null && message.isPending ? <LoadingRows variant="block" label="Loading message…" /> : null}
      {selected !== null && !message.data ? (
        <ReadingToolbar backLabel="Back to Inbox" alwaysBack={!preferences.reading_pane} onBack={backToList} />
      ) : null}
      {message.isError ? (
        <ErrorState title="Couldn't open this message." detail={message.error.message} onRetry={() => void message.refetch()} />
      ) : null}
      {message.data && sender ? (
        <>
          <ReadingToolbar
            backLabel="Back to Inbox"
            backId="inbox-back"
            alwaysBack={!preferences.reading_pane}
            onBack={backToList}
          >
            <Button
              id="reply-message"
              variant="primary"
              size="sm"
              icon={Reply}
              disabled={aliases.isPending}
              onClick={() => reply(false)}
            >
              Reply
            </Button>
            {otherRecipients.length > 0 && !aliases.isPending ? (
              <Button variant="ghost" id="reply-all-message" size="sm" icon={ReplyAll} aria-label="Reply all" title="Reply all" onClick={() => reply(true)} />
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              icon={Forward}
              aria-label="Forward"
              title="Forward"
              onClick={() =>
                openCompose({
                  kind: "forward",
                  subject: forwardSubject(message.data.subject),
                  accountId: message.data.account_id,
                  quote: preferences.forward_with_original
                    ? forwardText(
                        { from: sender.name, address: sender.address, to: message.data.to_header, subject: message.data.subject, body: message.data.body_text },
                        longDate(message.data.date || message.data.received_at),
                      )
                    : undefined,
                })
              }
            >
              <span className="max-sm:sr-only">Forward</span>
            </Button>
            {isTauri() ? (
              <Button
                size="sm"
                variant="ghost"
                icon={Star}
                aria-label={message.data.starred ? "Remove star" : "Star"}
                aria-pressed={message.data.starred}
                title={message.data.starred ? "Remove star" : "Star"}
                className={message.data.starred ? "text-accent" : undefined}
                onClick={() => void toggleStar()}
              />
            ) : null}
            {isTauri() ? (
              <>
                <Button variant="ghost" size="sm" icon={Archive} disabled={movePending} aria-label="Archive" title="Archive" onClick={() => void moveOpen({ kind: "archive" })} />
                <Button variant="ghost" size="sm" icon={Ellipsis} disabled={movePending} aria-label="More actions" title="More actions" onClick={() => setMore(true)} />
                <Dialog title="More actions" open={more} onClose={() => setMore(false)} size="sm">
                  <p className="mb-3 break-words text-small text-fg-muted">Move “{message.data.subject || "(no subject)"}” on the mail server.</p>
                  <div className="grid gap-1">
                    <Button variant="ghost" className="justify-start" icon={FolderInput} onClick={() => { setMore(false); setMovingTo(true); }}>Move to folder</Button>
                    <Button variant="ghost" className="justify-start" icon={ShieldAlert} onClick={() => { setMore(false); void moveOpen({ kind: "spam" }); }}>Move to spam</Button>
                    <Button variant="ghost" className="justify-start text-danger" icon={Trash2} onClick={() => { setMore(false); void moveOpen({ kind: "trash" }); }}>Move to trash</Button>
                  </div>
                </Dialog>
              </>
            ) : null}
            {message.data.seen ? (
              <Button
                variant="ghost"
                id="mark-unread-message"
                size="sm"
                icon={Mail}
                aria-label="Mark as unread"
                title="Mark as unread"
                onClick={() => void toggleSeen(false)}
              />
            ) : null}
          </ReadingToolbar>
          {movingTo ? (
            <MoveFolderDialog
              accountId={message.data.account_id}
              currentFolder={message.data.folder}
              onClose={() => setMovingTo(false)}
              onChoose={(target) => {
                setMovingTo(false);
                void moveOpen(target);
              }}
            />
          ) : null}
          <article key={message.data.id} className="mx-auto grid w-full min-w-0 max-w-[760px] shrink-0 grid-cols-1 gap-3 px-4 py-4 sm:px-6">
            <h3 className="[overflow-wrap:anywhere] text-xl font-semibold text-fg">{message.data.subject || "(no subject)"}</h3>
            {thread.data && thread.data.length > 1 ? <ThreadCards items={thread.data} onOpen={choose} /> : null}
            {message.data.replying_to ? (
              <Banner tone="info">
                Replying to: {message.data.replying_to.subject} (sent {formatTime(message.data.replying_to.created_at)})
              </Banner>
            ) : null}
            <div className="flex items-center gap-3">
              <Avatar text={initialsOf(sender.name)} size={40} />
              <div className="grid min-w-0 flex-1 gap-0.5">
                <p className="truncate text-sm font-semibold text-fg">{sender.name}</p>
                {sender.name !== sender.address ? <p className="truncate text-small text-fg-muted">{sender.address}</p> : null}
                {sender.address !== message.data.from_address ? (
                  <p className="truncate text-small text-fg-muted">Via SimpleLogin: {message.data.from_address}</p>
                ) : null}
              </div>
              <span className="shrink-0 text-small text-fg-muted tabular-nums">{formatTime(message.data.date || message.data.received_at, preferences.clock)}</span>
            </div>
            <details className="min-w-0 text-small text-fg-muted [overflow-wrap:anywhere]">
              <summary className="cursor-pointer">To {message.data.to_header || "(not shown)"}</summary>
              <p className="mt-1">Received by {message.data.account_email} in folder {folderLabel(message.data.folder)}.</p>
            </details>
            <hr className="border-line" />
            {message.data.body_html ? (
              <MailBody
                message={message.data}
                loadPictures={preferences.load_remote_images || preferences.picture_senders.includes(sender.address.toLowerCase())}
                onAlwaysLoad={() =>
                  void change((current) => {
                    const address = sender.address.toLowerCase();
                    return {
                      picture_senders: current.picture_senders.includes(address)
                        ? current.picture_senders
                        : [...current.picture_senders, address],
                    };
                  })
                }
              />
            ) : message.data.body_text === HTML_ONLY ? (
              <p className="text-reading text-fg">
                This message has only HTML. This version shows plain text, so the message text is not shown.
              </p>
            ) : (
              <PlainMail text={message.data.body_text} />
            )}
          </article>
        </>
      ) : null}
    </>
  );

  return (
    <MailLayout
      header={header}
      listLabel="Messages"
      list={list}
      reading={reading}
      showReading={selected !== null}
      sideBySide={preferences.reading_pane}
    />
  );
}
