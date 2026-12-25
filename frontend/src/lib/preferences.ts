import type { MarkRead, Preferences } from "../api/types";

export const DEFAULT_PREFERENCES: Preferences = {
  theme: "system",
  text_size: "normal",
  density: "comfortable",
  reduce_motion: false,
  sidebar_collapsed: false,
  check_on_open: true,
  mark_read: "at_once",
  load_remote_images: false,
  signature_on_new: true,
  signature_on_reply: true,
  signature_on_forward: true,
  signature_separator: true,
  signatures: {},
  undo_send_seconds: 5,
  confirm_send: false,
  warn_empty_subject: true,
  warn_attachment_mentioned: true,
  warn_many_recipients: 10,
  spellcheck: true,
  quote_style: "attribution",
  reply_cursor: "above",
  forward_with_original: true,
  signature_above_quote: false,
  check_every_minutes: 5,
  notify_new_mail: true,
  sort_order: "newest",
  preview_lines: 1,
  sender_display: "name",
  date_style: "relative",
  clock: "system",
  reading_pane: true,
  picture_senders: [],
  shortcuts: true,
};

// The longest signature kept, in characters.
export const SIGNATURE_LIMIT = 2000;
// The most senders whose pictures always load.
const PICTURE_SENDER_LIMIT = 500;

const THEMES = ["system", "light", "dark"] as const;
const TEXT_SIZES = ["normal", "large"] as const;
const DENSITIES = ["comfortable", "compact"] as const;
const MARK_READ = ["at_once", "after_2s", "after_5s", "never"] as const;
const UNDO_SECONDS = [0, 5, 10, 30] as const;
const WARN_RECIPIENTS = [0, 5, 10, 20] as const;
const QUOTE_STYLES = ["none", "prefix", "attribution"] as const;
const REPLY_CURSORS = ["above", "below"] as const;
const CHECK_EVERY = [0, 1, 5, 15, 30] as const;
const PREVIEW_LINES = [0, 1, 2] as const;
const SORT_ORDERS = ["newest", "oldest"] as const;
const SENDER_DISPLAYS = ["name", "address"] as const;
const DATE_STYLES = ["relative", "full"] as const;
const CLOCKS = ["system", "12", "24"] as const;

// How long an opened message waits before it counts as read, in milliseconds. Null means it never does.
export const MARK_READ_DELAY_MS: Record<MarkRead, number | null> = {
  at_once: 0,
  after_2s: 2000,
  after_5s: 5000,
  never: null,
};

// Keeps only signatures for account ids, as text, within the length limit. Anything else is dropped.
function readSignatures(raw: unknown): Record<string, string> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const signatures: Record<string, string> = {};
  for (const [key, text] of Object.entries(raw as Record<string, unknown>)) {
    if (/^\d+$/.test(key) && typeof text === "string" && text.trim() !== "") {
      signatures[key] = text.slice(0, SIGNATURE_LIMIT);
    }
  }
  return signatures;
}

// Keeps the senders that look like addresses, in lower case, once each.
function readSenders(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const senders = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const address = item.trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+$/.test(address)) senders.add(address);
  }
  return [...senders].slice(0, PICTURE_SENDER_LIMIT);
}

// Keeps only the values this version knows. Anything missing, of the wrong type, or unknown falls back to the default,
// so a document saved by another version still loads. A document saved before "mark read" was a choice still loads:
// its yes becomes "at once" and its no becomes "never".
export function readPreferences(raw: unknown): Preferences {
  const value: Record<string, unknown> = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const flag = (
    key:
      | "reduce_motion"
      | "sidebar_collapsed"
      | "check_on_open"
      | "load_remote_images"
      | "signature_on_new"
      | "signature_on_reply"
      | "signature_on_forward"
      | "signature_separator"
      | "confirm_send"
      | "warn_empty_subject"
      | "warn_attachment_mentioned"
      | "spellcheck"
      | "forward_with_original"
      | "signature_above_quote"
      | "notify_new_mail"
      | "reading_pane"
      | "shortcuts",
  ): boolean => (typeof value[key] === "boolean" ? (value[key] as boolean) : DEFAULT_PREFERENCES[key]);
  const legacyMarkRead: MarkRead | undefined =
    typeof value.mark_read_on_open === "boolean" ? (value.mark_read_on_open ? "at_once" : "never") : undefined;
  const markRead: MarkRead =
    MARK_READ.find((choice) => choice === value.mark_read) ?? legacyMarkRead ?? DEFAULT_PREFERENCES.mark_read;
  return {
    theme: THEMES.find((theme) => theme === value.theme) ?? DEFAULT_PREFERENCES.theme,
    text_size: TEXT_SIZES.find((size) => size === value.text_size) ?? DEFAULT_PREFERENCES.text_size,
    density: DENSITIES.find((density) => density === value.density) ?? DEFAULT_PREFERENCES.density,
    reduce_motion: flag("reduce_motion"),
    sidebar_collapsed: flag("sidebar_collapsed"),
    check_on_open: flag("check_on_open"),
    mark_read: markRead,
    load_remote_images: flag("load_remote_images"),
    signature_on_new: flag("signature_on_new"),
    signature_on_reply: flag("signature_on_reply"),
    signature_on_forward: flag("signature_on_forward"),
    signature_separator: flag("signature_separator"),
    signatures: readSignatures(value.signatures),
    undo_send_seconds: UNDO_SECONDS.find((seconds) => seconds === value.undo_send_seconds) ?? DEFAULT_PREFERENCES.undo_send_seconds,
    confirm_send: flag("confirm_send"),
    warn_empty_subject: flag("warn_empty_subject"),
    warn_attachment_mentioned: flag("warn_attachment_mentioned"),
    warn_many_recipients:
      WARN_RECIPIENTS.find((count) => count === value.warn_many_recipients) ?? DEFAULT_PREFERENCES.warn_many_recipients,
    spellcheck: flag("spellcheck"),
    quote_style: QUOTE_STYLES.find((style) => style === value.quote_style) ?? DEFAULT_PREFERENCES.quote_style,
    reply_cursor: REPLY_CURSORS.find((cursor) => cursor === value.reply_cursor) ?? DEFAULT_PREFERENCES.reply_cursor,
    forward_with_original: flag("forward_with_original"),
    signature_above_quote: flag("signature_above_quote"),
    check_every_minutes: CHECK_EVERY.find((minutes) => minutes === value.check_every_minutes) ?? DEFAULT_PREFERENCES.check_every_minutes,
    notify_new_mail: flag("notify_new_mail"),
    sort_order: SORT_ORDERS.find((order) => order === value.sort_order) ?? DEFAULT_PREFERENCES.sort_order,
    preview_lines: PREVIEW_LINES.find((lines) => lines === value.preview_lines) ?? DEFAULT_PREFERENCES.preview_lines,
    sender_display: SENDER_DISPLAYS.find((display) => display === value.sender_display) ?? DEFAULT_PREFERENCES.sender_display,
    date_style: DATE_STYLES.find((style) => style === value.date_style) ?? DEFAULT_PREFERENCES.date_style,
    clock: CLOCKS.find((clock) => clock === value.clock) ?? DEFAULT_PREFERENCES.clock,
    reading_pane: flag("reading_pane"),
    picture_senders: readSenders(value.picture_senders),
    shortcuts: flag("shortcuts"),
  };
}

// Puts the appearance on the page. "System" removes the theme, so the operating system decides.
export function applyPreferences(preferences: Preferences, root: HTMLElement = document.documentElement): void {
  if (preferences.theme === "system") delete root.dataset.theme;
  else root.dataset.theme = preferences.theme;
  if (preferences.text_size === "large") root.dataset.textSize = "large";
  else delete root.dataset.textSize;
  root.dataset.density = preferences.density;
  root.dataset.reduceMotion = preferences.reduce_motion ? "true" : "false";
}
