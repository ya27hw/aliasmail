// Response and request shapes for the 20 paths in docs/api/openapi.json. The endpoints return plain
// dictionaries, so these are written by hand against the contract in plan section 9a.

export type Tls = "starttls" | "ssl" | "none";

export type Account = {
  id: number;
  email: string;
  from_name: string;
  is_default: boolean;
  smtp: { host: string; port: number; tls: Tls; username: string };
  imap: { enabled: boolean; host: string; port: number; security: Tls; login: "same" | "own"; username: string };
  smtp_password_set: boolean;
  imap_password_set: boolean;
  last_test: { kind: "smtp" | "imap"; ok: boolean; detail: string; at: string } | null;
  imap_last_checked: string;
  imap_last_error: string;
};

export type AccountBody = {
  email: string;
  from_name: string;
  smtp: { host: string; port: number; tls: Tls; username: string };
  imap: { enabled: boolean; host: string; port: number; security: Tls; login: "same" | "own"; username: string };
};

export type Alias = { sl_alias_id: number; email: string; enabled: boolean; synced_at: string };

export type Theme = "system" | "light" | "dark";
export type TextSize = "normal" | "large";
export type Density = "comfortable" | "compact";
// How long a sent message waits, in seconds, so that it can still be taken back. Zero sends at once.
export type UndoSeconds = 0 | 5 | 10 | 30;
// Warn before a message to more people than this. Zero never warns.
export type WarnRecipients = 0 | 5 | 10 | 20;
// How often new mail is checked while the app is open, in minutes. Zero turns the timer off.
export type CheckEvery = 0 | 1 | 5 | 15 | 30;
// How many lines of each message the list previews.
export type PreviewLines = 0 | 1 | 2;
export type SortOrder = "newest" | "oldest";
export type SenderDisplay = "name" | "address";
// Dates in the list: "relative" shows the time for today, the weekday for this week and the date for older mail.
// "full" always shows the date and the time.
export type DateStyle = "relative" | "full";
// The clock: the system's choice, 12 hours, or 24 hours.
export type ClockStyle = "system" | "12" | "24";
// How a reply quotes the message it answers: not at all, each line marked, or with a line saying who wrote it.
export type QuoteStyle = "none" | "prefix" | "attribution";
// Where a reply's cursor starts: above the quote, where the new text goes, or below it.
export type ReplyCursor = "above" | "below";
// When an opened message counts as read: at once, after a pause, or never.
export type MarkRead = "at_once" | "after_2s" | "after_5s" | "never";

// The Settings page's document. The server keeps the whole of it, so a change sends all of it.
export type Preferences = {
  theme: Theme;
  text_size: TextSize;
  density: Density;
  reduce_motion: boolean;
  sidebar_collapsed: boolean;
  check_on_open: boolean;
  mark_read: MarkRead;
  load_remote_images: boolean;
  // Signatures. Each sending account has its own, keyed by the account's id.
  signature_on_new: boolean;
  signature_on_reply: boolean;
  signature_on_forward: boolean;
  signature_separator: boolean;
  signatures: Record<string, string>;
  // Composing. The checks run before a message goes out.
  undo_send_seconds: UndoSeconds;
  confirm_send: boolean;
  warn_empty_subject: boolean;
  warn_attachment_mentioned: boolean;
  warn_many_recipients: WarnRecipients;
  spellcheck: boolean;
  // Replies and forwards.
  quote_style: QuoteStyle;
  reply_cursor: ReplyCursor;
  forward_with_original: boolean;
  signature_above_quote: boolean;
  // Receiving and reading.
  check_every_minutes: CheckEvery;
  notify_new_mail: boolean;
  sort_order: SortOrder;
  preview_lines: PreviewLines;
  sender_display: SenderDisplay;
  date_style: DateStyle;
  clock: ClockStyle;
  reading_pane: boolean;
  // Senders whose pictures always load, as lower-case addresses.
  picture_senders: string[];
  // Keyboard shortcuts, such as C for a new message. Off turns every one of them off.
  shortcuts: boolean;
};

export type Settings = {
  sl_base_url: string;
  sl_api_key_set: boolean;
  default_account_id: number | null;
  preferences: Preferences;
};

export type Recipient = {
  kind: "to" | "cc" | "bcc";
  name: string;
  email: string;
  reverse_alias_address: string;
  error: string;
};

export type SendStatus = "sending" | "sent" | "partial" | "unknown" | "failed";

export type Send = {
  id: number;
  created_at: string;
  sl_alias_id: number;
  alias_email: string | null;
  subject: string;
  body: string;
  status: SendStatus;
  error: string;
  insecure: boolean;
  account_id: number | null;
  from_address: string;
  message_id: string;
  recipients: Recipient[];
};

export type SendBody = {
  account_id: number;
  sl_alias_id: number;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  // The plain text version.
  body: string;
  // The HTML version. When it is not empty the message goes out as text and HTML. A message that has a script, a frame, an
  // embedded object, a form or a base tag, an on* event attribute or a javascript: link, or more than 512 KiB of HTML, is
  // refused. Leave it out for plain text.
  body_html?: string;
};

export type SendResult = { send_id: number; status: SendStatus; recipients: Recipient[]; insecure: boolean };

export type Resolved = { address: string; reverse_alias_address: string; reused: boolean };

// A folder on the account's server, as the desktop app lists it. `name` is the server's name. `special_use` is the
// role the server gives the folder, such as "Sent", or empty.
export type Folder = { name: string; special_use: string; checked: boolean };

// Where the desktop app files a received message, worked out from its headers when it is stored: "social" for the big
// social sites, "newsletters" for mailing lists, "promotions" for bulk mail with an unsubscribe link, and "primary" for the
// rest. Mail stored before categories existed is "primary".
export type MailCategory = "primary" | "social" | "promotions" | "newsletters";

export type MailRow = {
  id: number;
  account_id: number;
  account_email: string;
  // The folder the message was read from, as the server names it.
  folder: string;
  from_name: string;
  from_address: string;
  subject: string;
  date: string;
  received_at: string;
  seen: boolean;
  snippet: string;
  replying_to: { send_id: number; subject: string; created_at: string; sl_alias_id: number } | null;
  // Kept on this computer only. The mail server is never told. The browser backend has no stars, so they read as false.
  starred: boolean;
  category: MailCategory;
};

export type MailMessage = MailRow & { to_header: string; body_text: string; body_html: string };

// Where the desktop app moves a message on the mail server. A folder is one the owner picked from the account's folders.
export type MoveTarget = { kind: "archive" } | { kind: "trash" } | { kind: "spam" } | { kind: "folder"; name: string };
export type MoveResult = { id: number; moved_to: string };

export type CheckResult = { account_email: string; ok: boolean; new_count: number; reset: boolean; error: string };

export type Device = { id: number; name: string; created_at: string; last_seen_at: string };

// --- Alias suggestions, drafts, conversations and storage. The desktop app answers these. The browser backend does not. ---

// Why an alias is offered for a recipient: "to_recipient" (it has written to this address before), "most_used" (it has
// written to other people), "default" (nothing was sent yet, so this is the first enabled alias), or "" (never used, listed
// after the others).
export type AliasSuggestionReason = "to_recipient" | "most_used" | "default" | "";

// An enabled alias, best first. `uses` counts the sends the reason talks about, and `last_used` is the time of the latest one
// as an ISO timestamp, or "" when there is none.
export type AliasSuggestion = {
  last_account_id?: number | null;
  sl_alias_id: number;
  email: string;
  enabled: boolean;
  uses: number;
  last_used: string;
  reason: AliasSuggestionReason;
};

// A message being written, kept in the app's own database. It never goes to the mail server. `to`, `cc` and `bcc` are the
// address text as it was typed.
export type Draft = {
  id: number;
  updated_at: string;
  account_id: number | null;
  alias_id: number | null;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body_text: string;
  body_html: string;
};

// What is sent to save a draft. Without an id a new draft is made. With one, that draft is updated, and an id that is not
// there is an error. A field that is left out is saved as empty.
export type DraftInput = {
  id?: number | null;
  account_id?: number | null;
  alias_id?: number | null;
  to?: string;
  cc?: string;
  bcc?: string;
  subject?: string;
  body_text?: string;
  body_html?: string;
};

// One message of a conversation. `id` is an inbox message id when `kind` is "received" and a send id when it is "sent".
// `seen` only means something for a received message. `current` marks the message the thread was asked for.
export type ThreadItem = {
  kind: "received" | "sent";
  id: number;
  date: string;
  from: string;
  subject: string;
  snippet: string;
  seen: boolean;
  current: boolean;
};

// What the app keeps: the size of its database file in bytes, and how many messages and drafts are in it.
export type StorageUsage = { database_bytes: number; messages: number; drafts: number };
