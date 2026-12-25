import { ExportAccounts } from "../components/AccountTransfer";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Database, Inbox, Keyboard, PenLine, Palette, Search, ShieldCheck, SquarePen, type LucideIcon } from "lucide-react";
import { matches } from "../app/search";
import { usePreferences, type ChangePreferences } from "../app/usePreferences";
import { isTauri } from "../api/client";
import { api } from "../api/endpoints";
import { keys, useAccountsQuery, useFoldersQuery } from "../api/queries";
import type {
  Account,
  CheckEvery,
  Folder,
  MarkRead,
  Preferences,
  PreviewLines,
  QuoteStyle,
  ReplyCursor,
  UndoSeconds,
  WarnRecipients,
} from "../api/types";
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  Listbox,
  LoadingRows,
  Segmented,
  Switch,
  Textarea,
  useToast,
} from "../components/ui";
import { folderLabel, holdsCopies } from "../lib/folders";
import { DEFAULT_PREFERENCES, readPreferences, SIGNATURE_LIMIT } from "../lib/preferences";
import { OPEN_SHORTCUTS_EVENT } from "../lib/shortcuts";
import { signatureFor, withSignature } from "../lib/signatures";

type Row = {
  id: string;
  label: string;
  // Other words that the search finds this row by.
  keywords: string;
  hint?: string;
  // A Listbox draws its own label, so the row does not show it a second time.
  labelInControl?: boolean;
  // A wide row puts its control under its label, across the whole width.
  wide?: boolean;
  control: (preferences: Preferences, change: ChangePreferences) => ReactNode;
};

type Section = { id: string; title: string; icon: LucideIcon; rows: Row[] };

const CHECK_OPTIONS: { value: CheckEvery; label: string }[] = [
  { value: 0, label: "Never" },
  { value: 1, label: "Every minute" },
  { value: 5, label: "Every 5 minutes" },
  { value: 15, label: "Every 15 minutes" },
  { value: 30, label: "Every 30 minutes" },
];

const PREVIEW_OPTIONS: { value: PreviewLines; label: string }[] = [
  { value: 0, label: "None" },
  { value: 1, label: "One line" },
  { value: 2, label: "Two lines" },
];

const QUOTE_OPTIONS: { value: QuoteStyle; label: string }[] = [
  { value: "none", label: "Nothing" },
  { value: "prefix", label: "Each line marked with >" },
  { value: "attribution", label: "Who wrote it, then each line marked with >" },
];

const CURSOR_OPTIONS: { value: ReplyCursor; label: string }[] = [
  { value: "above", label: "Above the quote" },
  { value: "below", label: "Below the quote" },
];

const UNDO_OPTIONS: { value: UndoSeconds; label: string }[] = [
  { value: 0, label: "Off" },
  { value: 5, label: "5 seconds" },
  { value: 10, label: "10 seconds" },
  { value: 30, label: "30 seconds" },
];

const WARN_RECIPIENT_OPTIONS: { value: WarnRecipients; label: string }[] = [
  { value: 0, label: "Never" },
  { value: 5, label: "More than 5 people" },
  { value: 10, label: "More than 10 people" },
  { value: 20, label: "More than 20 people" },
];

const MARK_READ_OPTIONS: { value: MarkRead; label: string }[] = [
  { value: "at_once", label: "At once" },
  { value: "after_2s", label: "After 2 seconds" },
  { value: "after_5s", label: "After 5 seconds" },
  { value: "never", label: "Never" },
];

// One plain-text signature for each sending account. A signature saves when its box loses focus.
function SignatureEditors({
  accounts,
  failed,
  preferences,
  change,
}: {
  accounts: Account[] | undefined;
  failed: boolean;
  preferences: Preferences;
  change: ChangePreferences;
}) {
  if (failed) return <Banner tone="error">Couldn&apos;t load the accounts, so their signatures can&apos;t be written yet.</Banner>;
  if (accounts === undefined) return <LoadingRows variant="block" label="Loading accounts…" />;
  if (accounts.length === 0) {
    return <p className="text-small text-fg-muted">Add a sending account in Accounts to write its signature.</p>;
  }
  return (
    <div className="grid gap-4">
      {accounts.map((account) => (
        <SignatureEditor key={account.id} account={account} preferences={preferences} change={change} />
      ))}
    </div>
  );
}

function SignatureEditor({ account, preferences, change }: { account: Account; preferences: Preferences; change: ChangePreferences }) {
  const saved = signatureFor(preferences, account.id);
  const [draft, setDraft] = useState(saved);
  // A signature changed elsewhere shows here as well.
  useEffect(() => {
    setDraft(saved);
  }, [saved]);
  const id = `signature-${account.id}`;
  const save = () => {
    if (draft === saved) return;
    void change((current) => ({ signatures: withSignature(current.signatures, account.id, draft) }));
  };
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-fg">
        {account.email}
      </label>
      <Textarea
        id={id}
        rows={3}
        maxLength={SIGNATURE_LIMIT}
        value={draft}
        placeholder="Your name, title or a closing line"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
      />
      <p className="text-small text-fg-muted tabular-nums">
        {draft.length} of {SIGNATURE_LIMIT} characters
      </p>
    </div>
  );
}

// The senders whose pictures always load, each with a button that takes it off the list.
function PictureSenders({ senders, change }: { senders: string[]; change: ChangePreferences }) {
  if (senders.length === 0) return <p className="text-small text-fg-muted">None yet.</p>;
  return (
    <ul className="grid gap-2">
      {senders.map((address) => (
        <li key={address} className="flex items-center justify-between gap-3 text-sm text-fg">
          <span className="min-w-0 truncate">{address}</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void change((current) => ({ picture_senders: current.picture_senders.filter((item) => item !== address) }))}
          >
            Remove
          </Button>
        </li>
      ))}
    </ul>
  );
}

// The folders one receiving account checks. The server lists them, and each switch saves at once.
function AccountFolders({ account }: { account: Account }) {
  const folders = useFoldersQuery(account.id);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const key = keys.folders(account.id);
  const toggle = async (name: string, checked: boolean) => {
    const previous = queryClient.getQueryData<Folder[]>(key);
    queryClient.setQueryData<Folder[]>(key, (current) =>
      current?.map((folder) => (folder.name === name ? { ...folder, checked } : folder)),
    );
    try {
      await api.setFolderChecked(account.id, name, checked);
    } catch (caught) {
      queryClient.setQueryData(key, previous);
      toast(caught instanceof Error ? caught.message : "The folder was not changed.", "error");
    }
  };
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium text-fg">{account.email}</p>
      {folders.isPending ? <LoadingRows variant="block" label="Loading folders…" /> : null}
      {folders.isError ? (
        <Banner
          tone="error"
          action={
            <Button size="sm" variant="secondary" onClick={() => void folders.refetch()}>
              Try again
            </Button>
          }
        >
          Couldn&apos;t load the folders for {account.email}. {folders.error.message}
        </Banner>
      ) : null}
      {folders.data ? (
        <ul className="divide-y divide-line">
          {folders.data.map((folder) => {
            const name = folderLabel(folder.name);
            return (
              <li key={folder.name} className="flex items-center justify-between gap-3 py-2.5">
                <div className="grid min-w-0 gap-0.5">
                  <span className="truncate text-sm text-fg">{name}</span>
                  {holdsCopies(folder.special_use) ? (
                    <span className="text-small text-fg-muted">Holds copies of messages from other folders.</span>
                  ) : null}
                </div>
                <Switch
                  label={`Check ${name} for replies`}
                  checked={folder.checked}
                  onChange={(checked) => void toggle(folder.name, checked)}
                />
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

// The folders for each account that receives mail. Only the desktop app can list them, so the browser version says so.
function FolderEditors({ accounts, failed }: { accounts: Account[] | undefined; failed: boolean }) {
  if (!isTauri()) return <p className="text-small text-fg-muted">Folders can be chosen in the desktop app.</p>;
  if (failed) return <Banner tone="error">Couldn&apos;t load the accounts, so their folders can&apos;t be chosen yet.</Banner>;
  if (accounts === undefined) return <LoadingRows variant="block" label="Loading accounts…" />;
  const receiving = accounts.filter((account) => account.imap.enabled);
  if (receiving.length === 0) {
    return <p className="text-small text-fg-muted">Turn on receiving for an account in Accounts to choose its folders.</p>;
  }
  return (
    <div className="grid gap-5">
      {receiving.map((account) => (
        <AccountFolders key={account.id} account={account} />
      ))}
    </div>
  );
}

export function SettingsPage() {
  const { settings, preferences, change, status } = usePreferences();
  const accounts = useAccountsQuery();
  const { toast } = useToast();
  const [query, setQuery] = useState("");
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [pasteError, setPasteError] = useState("");
  const [resetting, setResetting] = useState(false);

  const copySettings = async () => {
    try {
      if (!navigator.clipboard) throw new Error("The clipboard is not available here.");
      await navigator.clipboard.writeText(JSON.stringify(preferences, null, 2));
      toast("Settings copied.", "success");
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : "The settings were not copied.", "error");
    }
  };

  const pasteSettings = async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(pasted);
    } catch {
      setPasteError("That text is not valid JSON.");
      return;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      setPasteError("Settings must be one JSON object.");
      return;
    }
    setPasteError("");
    if (await change(readPreferences(parsed))) {
      setPasted("");
      setPasting(false);
      toast("Settings imported.", "success");
    }
  };

  const resetAll = async () => {
    setResetting(false);
    if (await change(DEFAULT_PREFERENCES)) toast("Settings reset to their defaults.", "success");
  };

  const closePaste = () => {
    setPasting(false);
    setPasteError("");
  };

  const sections: Section[] = [
    {
      id: "appearance",
      title: "Appearance",
      icon: Palette,
      rows: [
        {
          id: "theme",
          label: "Theme",
          keywords: "dark light system colour color mode",
          hint: "System follows the operating system.",
          control: (p, c) => (
            <Segmented
              block
              label="Theme"
              value={p.theme}
              onChange={(theme) => void c({ theme })}
              options={[
                { value: "system", label: "System" },
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
              ]}
            />
          ),
        },
        {
          id: "text-size",
          label: "Text size",
          keywords: "font larger bigger normal large",
          control: (p, c) => (
            <Segmented
              block
              label="Text size"
              value={p.text_size}
              onChange={(text_size) => void c({ text_size })}
              options={[
                { value: "normal", label: "Normal" },
                { value: "large", label: "Large" },
              ]}
            />
          ),
        },
        {
          id: "density",
          label: "Density",
          keywords: "compact comfortable spacing rows list tight",
          hint: "Compact fits more messages on the screen.",
          control: (p, c) => (
            <Segmented
              block
              label="Density"
              value={p.density}
              onChange={(density) => void c({ density })}
              options={[
                { value: "comfortable", label: "Comfortable" },
                { value: "compact", label: "Compact" },
              ]}
            />
          ),
        },
        {
          id: "sidebar",
          label: "Collapse the sidebar",
          keywords: "navigation menu fold hide icons",
          hint: "Shows only the icons on a wide window. The button at the top left does the same.",
          control: (p, c) => (
            <Switch label="Collapse the sidebar" checked={p.sidebar_collapsed} onChange={(sidebar_collapsed) => void c({ sidebar_collapsed })} />
          ),
        },
        {
          id: "reading-pane",
          label: "Show the reading pane beside the list",
          keywords: "reader preview side by side message pane",
          hint: "Turn it off to read a message in place of the list.",
          control: (p, c) => (
            <Switch label="Show the reading pane beside the list" checked={p.reading_pane} onChange={(reading_pane) => void c({ reading_pane })} />
          ),
        },
        {
          id: "reduce-motion",
          label: "Reduce motion",
          keywords: "animation transition motion accessibility",
          hint: "Stops transitions and animations in the app. Your system setting also turns them off.",
          control: (p, c) => (
            <Switch label="Reduce motion" checked={p.reduce_motion} onChange={(reduce_motion) => void c({ reduce_motion })} />
          ),
        },
      ],
    },
    {
      id: "inbox",
      title: "Inbox",
      icon: Inbox,
      rows: [
        {
          id: "check-open",
          label: "Check for mail when the Inbox opens",
          keywords: "refresh fetch receive open",
          control: (p, c) => (
            <Switch
              label="Check for mail when the Inbox opens"
              checked={p.check_on_open}
              onChange={(check_on_open) => void c({ check_on_open })}
            />
          ),
        },
        {
          id: "mark-read",
          label: "Mark messages read",
          keywords: "seen unread opened delay pause timer",
          hint: "Marking a message read updates its Seen flag on the mail server. Nothing is deleted or moved.",
          labelInControl: true,
          control: (p, c) => (
            <Listbox hideLabel
              label="Mark messages read"
              value={p.mark_read}
              options={MARK_READ_OPTIONS}
              onChange={(mark_read) => void c({ mark_read })}
            />
          ),
        },
        {
          id: "check-every",
          label: "Check for new mail",
          keywords: "refresh interval timer minutes receive poll",
          hint: "Checks while the app is open. The check pauses while the window is hidden.",
          labelInControl: true,
          control: (p, c) => (
            <Listbox hideLabel
              label="Check for new mail"
              value={p.check_every_minutes}
              options={CHECK_OPTIONS}
              onChange={(check_every_minutes) => void c({ check_every_minutes })}
            />
          ),
        },
        {
          id: "notify",
          label: "Show a message when new mail arrives",
          keywords: "notify notification toast alert new mail",
          control: (p, c) => (
            <Switch label="Show a message when new mail arrives" checked={p.notify_new_mail} onChange={(notify_new_mail) => void c({ notify_new_mail })} />
          ),
        },
        {
          id: "sort",
          label: "Order of messages",
          keywords: "sort newest oldest first order",
          control: (p, c) => (
            <Segmented
              block
              label="Order of messages"
              value={p.sort_order}
              onChange={(sort_order) => void c({ sort_order })}
              options={[
                { value: "newest", label: "Newest first" },
                { value: "oldest", label: "Oldest first" },
              ]}
            />
          ),
        },
        {
          id: "preview",
          label: "Preview in the list",
          keywords: "snippet preview lines text",
          labelInControl: true,
          control: (p, c) => (
            <Listbox hideLabel
              label="Preview in the list"
              value={p.preview_lines}
              options={PREVIEW_OPTIONS}
              onChange={(preview_lines) => void c({ preview_lines })}
            />
          ),
        },
        {
          id: "sender",
          label: "Show senders as",
          keywords: "name address from sender display",
          control: (p, c) => (
            <Segmented
              block
              label="Show senders as"
              value={p.sender_display}
              onChange={(sender_display) => void c({ sender_display })}
              options={[
                { value: "name", label: "Name" },
                { value: "address", label: "Address" },
              ]}
            />
          ),
        },
        {
          id: "dates",
          label: "Dates in the list",
          keywords: "date time relative full today week",
          hint: "Relative shows the time for today, the weekday for this week and the date for older mail.",
          control: (p, c) => (
            <Segmented
              block
              label="Dates in the list"
              value={p.date_style}
              onChange={(date_style) => void c({ date_style })}
              options={[
                { value: "relative", label: "Relative" },
                { value: "full", label: "Full" },
              ]}
            />
          ),
        },
        {
          id: "clock",
          label: "Clock",
          keywords: "time 12 24 hour am pm system",
          control: (p, c) => (
            <Segmented
              block
              label="Clock"
              value={p.clock}
              onChange={(clock) => void c({ clock })}
              options={[
                { value: "system", label: "System" },
                { value: "12", label: "12-hour" },
                { value: "24", label: "24-hour" },
              ]}
            />
          ),
        },
        {
          id: "folders",
          label: "Folders to check for replies",
          keywords: "folders mailbox label imap replies sent archive spam inbox check",
          hint: "Only INBOX is checked at first. Checking a folder only reads it. Opening a message marks it read in its own folder on the server.",
          wide: true,
          control: () => <FolderEditors accounts={accounts.data} failed={accounts.isError} />,
        },
      ],
    },
    {
      id: "signatures",
      title: "Signatures",
      icon: PenLine,
      rows: [
        {
          id: "signature-new",
          label: "Add to new messages",
          keywords: "signature new compose start sign off",
          control: (p, c) => (
            <Switch label="Add to new messages" checked={p.signature_on_new} onChange={(signature_on_new) => void c({ signature_on_new })} />
          ),
        },
        {
          id: "signature-reply",
          label: "Add to replies",
          keywords: "signature reply answer",
          control: (p, c) => (
            <Switch label="Add to replies" checked={p.signature_on_reply} onChange={(signature_on_reply) => void c({ signature_on_reply })} />
          ),
        },
        {
          id: "signature-forward",
          label: "Add to forwards",
          keywords: "signature forward pass on",
          control: (p, c) => (
            <Switch label="Add to forwards" checked={p.signature_on_forward} onChange={(signature_on_forward) => void c({ signature_on_forward })} />
          ),
        },
        {
          id: "signature-separator",
          label: "Start with a line of two dashes",
          keywords: "separator dash sig standard line",
          hint: "The usual two dashes and a space, on their own line above a signature, so readers can see where it starts.",
          control: (p, c) => (
            <Switch
              label="Start with a line of two dashes"
              checked={p.signature_separator}
              onChange={(signature_separator) => void c({ signature_separator })}
            />
          ),
        },
        {
          id: "signature-above-quote",
          label: "Put the signature above the quoted text",
          keywords: "signature above quote reply top bottom",
          hint: "Replies and forwards put the signature before the quote. Leave this off to put it after.",
          control: (p, c) => (
            <Switch
              label="Put the signature above the quoted text"
              checked={p.signature_above_quote}
              onChange={(signature_above_quote) => void c({ signature_above_quote })}
            />
          ),
        },
        {
          id: "signature-each",
          label: "Signature for each account",
          keywords: "signature sign off footer name email text",
          hint: "Plain text, up to 2,000 characters. Each sending account has its own.",
          wide: true,
          control: (p, c) => (
            <SignatureEditors accounts={accounts.data} failed={accounts.isError} preferences={p} change={c} />
          ),
        },
      ],
    },
    {
      id: "composing",
      title: "Composing",
      icon: SquarePen,
      rows: [
        {
          id: "undo-send",
          label: "Undo send",
          keywords: "undo cancel delay recall wait send window seconds",
          hint: "A sent message waits this long, so that you can take it back. Closing the app sends it at once.",
          labelInControl: true,
          control: (p, c) => (
            <Listbox hideLabel
              label="Undo send"
              value={p.undo_send_seconds}
              options={UNDO_OPTIONS}
              onChange={(undo_send_seconds) => void c({ undo_send_seconds })}
            />
          ),
        },
        {
          id: "confirm-send",
          label: "Ask before sending",
          keywords: "confirm check dialog every send",
          hint: "Every message asks for a second click before it goes out.",
          control: (p, c) => (
            <Switch label="Ask before sending" checked={p.confirm_send} onChange={(confirm_send) => void c({ confirm_send })} />
          ),
        },
        {
          id: "warn-subject",
          label: "Warn when the subject is empty",
          keywords: "subject empty blank warn",
          control: (p, c) => (
            <Switch
              label="Warn when the subject is empty"
              checked={p.warn_empty_subject}
              onChange={(warn_empty_subject) => void c({ warn_empty_subject })}
            />
          ),
        },
        {
          id: "warn-attachment",
          label: "Warn when the message mentions an attachment",
          keywords: "attachment attach file forgot warn",
          hint: "This app cannot attach files, so the warning says that the message has none.",
          control: (p, c) => (
            <Switch
              label="Warn when the message mentions an attachment"
              checked={p.warn_attachment_mentioned}
              onChange={(warn_attachment_mentioned) => void c({ warn_attachment_mentioned })}
            />
          ),
        },
        {
          id: "warn-many",
          label: "Warn when sending to many people",
          keywords: "recipients many people bcc cc warn group",
          labelInControl: true,
          control: (p, c) => (
            <Listbox hideLabel
              label="Warn when sending to many people"
              value={p.warn_many_recipients}
              options={WARN_RECIPIENT_OPTIONS}
              onChange={(warn_many_recipients) => void c({ warn_many_recipients })}
            />
          ),
        },
        {
          id: "spellcheck",
          label: "Check spelling while typing",
          keywords: "spell spelling check typo language",
          control: (p, c) => (
            <Switch label="Check spelling while typing" checked={p.spellcheck} onChange={(spellcheck) => void c({ spellcheck })} />
          ),
        },
        {
          id: "quote-style",
          label: "Quote the message being replied to",
          keywords: "quote reply original text marker wrote attribution",
          labelInControl: true,
          control: (p, c) => (
            <Listbox hideLabel
              label="Quote the message being replied to"
              value={p.quote_style}
              options={QUOTE_OPTIONS}
              onChange={(quote_style) => void c({ quote_style })}
            />
          ),
        },
        {
          id: "reply-cursor",
          label: "Where the cursor starts in a reply",
          keywords: "cursor position top bottom above below quote",
          control: (p, c) => (
            <Segmented
              block
              label="Where the cursor starts in a reply"
              value={p.reply_cursor}
              options={CURSOR_OPTIONS}
              onChange={(reply_cursor) => void c({ reply_cursor })}
            />
          ),
        },
        {
          id: "forward-quote",
          label: "Include the original message in forwards",
          keywords: "forward original headers body include",
          control: (p, c) => (
            <Switch
              label="Include the original message in forwards"
              checked={p.forward_with_original}
              onChange={(forward_with_original) => void c({ forward_with_original })}
            />
          ),
        },
      ],
    },
    {
      id: "privacy",
      title: "Privacy",
      icon: ShieldCheck,
      rows: [
        {
          id: "pictures",
          label: "Load pictures in received mail",
          keywords: "images remote web tracking beacon",
          hint: "Pictures from the web can tell the sender that a message was opened, so they stay off unless you turn them on. You can also load them for one message from its reader.",
          control: (p, c) => (
            <Switch
              label="Load pictures in received mail"
              checked={p.load_remote_images}
              onChange={(load_remote_images) => void c({ load_remote_images })}
            />
          ),
        },
        {
          id: "picture-senders",
          label: "Senders whose pictures always load",
          keywords: "allow list always load images sender trusted",
          hint: "Add a sender from a message's reader with Always load from this sender.",
          wide: true,
          control: (p, c) => <PictureSenders senders={p.picture_senders} change={c} />,
        },
      ],
    },
    {
      id: "keyboard",
      title: "Keyboard",
      icon: Keyboard,
      rows: [
        {
          id: "shortcuts",
          label: "Use keyboard shortcuts",
          keywords: "keys hotkeys shortcut keyboard letters press",
          hint: "Press ? anywhere in the app to see them. The keys wait while you type in a field.",
          control: (p, c) => (
            <Switch label="Use keyboard shortcuts" checked={p.shortcuts} onChange={(shortcuts) => void c({ shortcuts })} />
          ),
        },
        {
          id: "shortcut-list",
          label: "Shortcut list",
          keywords: "keys hotkeys shortcut help cheat sheet list",
          hint: "Lists every shortcut and what it does.",
          control: () => <Button onClick={() => window.dispatchEvent(new Event(OPEN_SHORTCUTS_EVENT))}>Show shortcuts</Button>,
        },
      ],
    },
    {
      id: "data",
      title: "Data",
      icon: Database,
      rows: [
        {
          id: "copy",
          label: "Copy settings",
          keywords: "export backup save text json",
          hint: "Copies preferences only. Account logins and passwords stay on this device.",
          control: () => <Button onClick={() => void copySettings()}>Copy</Button>,
        },
        {
          id: "paste",
          label: "Paste settings",
          keywords: "import restore load text json",
          hint: "Replaces your preferences with the values in the text you paste.",
          control: () => <Button onClick={() => setPasting(true)}>Paste…</Button>,
        },
        {
          id: "reset",
          label: "Reset settings",
          keywords: "default restore clear factory",
          hint: "Puts every setting back to its default.",
          control: () => (
            <Button variant="danger" onClick={() => setResetting(true)}>
              Reset…
            </Button>
          ),
        },
      ],
    },
  ];

  if (isTauri() && !/Android|iPhone|iPad/i.test(navigator.userAgent)) {
    sections.find(section => section.id === "data")?.rows.unshift({
      id: "transfer",
      label: "Move accounts to a phone",
      keywords: "transfer export encrypted SimpleLogin Android credentials",
      hint: "Set up a new device with your SimpleLogin key and mailbox logins.",
      control: () => <ExportAccounts />,
    });
  }
  const needle = query.trim();
  // A section whose title matches shows all its rows. Otherwise only the rows that match show.
  const visible = sections
    .map((section) => {
      const sectionMatches = matches(needle, section.title);
      const rows = section.rows.filter((row) => sectionMatches || matches(needle, row.label, row.keywords, row.hint ?? ""));
      return { ...section, rows };
    })
    .filter((section) => section.rows.length > 0);

  const [active, setActive] = useState("appearance");
  const displayed = needle ? visible : visible.filter((section) => section.id === active);

  return (
    <div data-settings-scroll="" className="h-full min-h-0 overflow-y-auto bg-canvas">
      <div className="mx-auto grid w-full max-w-[960px] grid-cols-1 gap-4 px-3 py-5 sm:px-6 lg:py-7">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid gap-1">
            <h2 className="text-2xl font-semibold tracking-tight text-fg">Settings</h2>
            <p className="text-small text-fg-muted">Changes save as you make them.</p>
            <p role="status" aria-live="polite" className="min-h-[18px] text-small text-accent-text">
              {status === "saving" ? "Saving…" : status === "saved" ? "Saved." : ""}
            </p>
          </div>
          {settings.data ? (
            <div className="flex w-full items-center gap-2 sm:w-auto">
            <Input
              type="search"
              aria-label="Search settings"
              placeholder="Search settings"
              leadingIcon={Search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="w-full !rounded-full !bg-surface sm:w-72 [&::-webkit-search-cancel-button]:appearance-none"
            />
            {query ? <Button onClick={() => setQuery("")}>Clear search</Button> : null}
            </div>
          ) : null}
        </div>

        {settings.isPending ? <LoadingRows variant="block" label="Loading settings…" /> : null}
        {settings.isError ? (
          <ErrorState title="Couldn't load settings." detail={settings.error.message} onRetry={() => void settings.refetch()} />
        ) : null}

        {settings.data ? (
          <>
            {!needle ? (
              <>
                <label className="grid gap-2 text-small font-medium text-fg sm:hidden">
                  Category
                  <select aria-label="Settings category" value={active} onChange={(event) => setActive(event.target.value)} className="min-h-11 w-full rounded-2xl bg-surface px-4 text-sm text-fg shadow-e1">
                    {sections.map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}
                  </select>
                </label>
                <nav aria-label="Settings sections" className="hidden flex-wrap gap-1 rounded-2xl bg-surface p-1.5 shadow-e1 sm:flex">
                  {sections.map((section) => (
                    <button key={section.id} type="button" aria-current={active === section.id ? "page" : undefined}
                      onClick={() => setActive(section.id)}
                      className={`rounded-xl px-3 py-2 text-sm font-medium transition-colors ${active === section.id ? "bg-accent-subtle text-accent-text" : "text-fg-muted hover:bg-surface-muted hover:text-fg"}`}>
                      {section.title}
                    </button>
                  ))}
                </nav>
              </>
            ) : <p className="text-small text-fg-muted">Search results across all categories</p>}

            {displayed.map((section) => {
              const Icon = section.icon;
              return (
                <section
                  key={section.id}
                  id={`settings-${section.id}`}
                  data-settings-section={section.id}
                  aria-labelledby={`settings-${section.id}-title`}
                  className="grid min-w-0 grid-cols-1 scroll-mt-16 divide-y divide-line rounded-[20px] bg-surface px-4 py-1 shadow-e1 sm:px-6"
                >
                  <h3 id={`settings-${section.id}-title`} className="flex items-center gap-3 py-4 text-base font-semibold text-fg">
                    <span aria-hidden="true" className="grid size-9 place-items-center rounded-xl bg-accent-subtle text-accent-text">
                      <Icon size={16} strokeWidth={1.75} />
                    </span>
                    {section.title}
                  </h3>
                  {section.rows.map((row) =>
                    row.wide ? (
                      <div key={row.id} className="grid min-w-0 grid-cols-1 gap-3 py-4">
                        <div className="grid gap-0.5">
                          <span className="text-sm font-medium text-fg">{row.label}</span>
                          {row.hint ? <p className="text-small text-fg-muted">{row.hint}</p> : null}
                        </div>
                        {row.control(preferences, change)}
                      </div>
                    ) : (
                      <div key={row.id} className="grid min-w-0 grid-cols-1 gap-2 py-4 sm:grid-cols-[minmax(0,1fr)_min(46%,280px)] sm:items-center sm:gap-6">
                        <div className="grid gap-0.5">
                          <span className="text-sm font-medium text-fg">{row.label}</span>
                          {row.hint ? <p className="text-small text-fg-muted">{row.hint}</p> : null}
                        </div>
                        <div className="min-w-0">{row.control(preferences, change)}</div>
                      </div>
                    ),
                  )}
                </section>
              );
            })}

            {visible.length === 0 ? (
              <EmptyState title={`No settings match "${needle}".`} description="Try a shorter word." />
            ) : null}
          </>
        ) : null}
      </div>

      <Dialog
        title="Paste settings"
        open={pasting}
        size="md"
        onClose={closePaste}
        footer={
          <>
            <Button variant="primary" disabled={pasted.trim() === ""} onClick={() => void pasteSettings()}>
              Import
            </Button>
            <Button variant="ghost" onClick={closePaste}>
              Cancel
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          <p className="text-small text-fg-muted">Paste settings copied from this app or another install.</p>
          <Textarea
            aria-label="Settings text"
            spellCheck={false}
            rows={10}
            value={pasted}
            onChange={(event) => setPasted(event.target.value)}
            className="font-mono text-small"
          />
          {pasteError ? <Banner tone="error">{pasteError}</Banner> : null}
        </div>
      </Dialog>

      <Dialog
        title="Reset every setting?"
        open={resetting}
        size="sm"
        onClose={() => setResetting(false)}
        footer={
          <>
            <Button variant="danger-solid" onClick={() => void resetAll()}>
              Reset
            </Button>
            <Button variant="ghost" onClick={() => setResetting(false)}>
              Cancel
            </Button>
          </>
        }
      >
        <p className="text-sm text-fg">Every setting goes back to its default, signatures included. Accounts and mail are not changed.</p>
      </Dialog>
    </div>
  );
}
