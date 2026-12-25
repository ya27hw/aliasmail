// The keyboard shortcuts. ShortcutSheet lists them and AppShell handles the keys. The Inbox acts on the list and reader
// keys, which AppShell sends as an event, so the Inbox does not need to know which key was pressed.
export type ShortcutAction = "next" | "previous" | "reply" | "unread" | "close";

// The event that carries a list or reader shortcut to the page that shows the list.
export const SHORTCUT_EVENT = "scm:shortcut";
// The event that opens the shortcut list, sent from the Settings page.
export const OPEN_SHORTCUTS_EVENT = "scm:open-shortcuts";

export function sendShortcut(action: ShortcutAction): void {
  window.dispatchEvent(new CustomEvent<ShortcutAction>(SHORTCUT_EVENT, { detail: action }));
}

// The keys as the shortcut list shows them, with what each one does.
export const SHORTCUTS: { keys: string; action: string }[] = [
  { keys: "N", action: "New message" },
  { keys: "/", action: "Search" },
  { keys: "J", action: "Next message" },
  { keys: "K", action: "Previous message" },
  { keys: "R", action: "Reply to the open message" },
  { keys: "U", action: "Mark the open message as unread" },
  { keys: "Esc", action: "Close the open message" },
  { keys: "[", action: "Show or hide the sidebar" },
  { keys: "?", action: "Show this list" },
  { keys: "Ctrl / ⌘ + Enter", action: "Send the message in a compose window" },
];

// Fields that take typed text. The keys wait while one has focus, so the letters still type. Checkboxes and buttons
// take no text, so the keys still work when one has focus.
const NOT_TEXT_INPUTS = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return target instanceof HTMLInputElement && !NOT_TEXT_INPUTS.has(target.type);
}
