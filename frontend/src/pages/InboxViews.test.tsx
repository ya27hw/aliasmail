import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposeProvider } from "../app/compose";
import { renderWithProviders } from "../test/helpers";
import { InboxPage } from "./InboxPage";

// The desktop app's commands are called through Tauri's invoke. Here it answers each command by name.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const base = {
  account_id: 1,
  account_email: "me@example.org",
  folder: "INBOX",
  from_name: "Ana",
  from_address: "ana@example.org",
  date: "2026-10-12T09:00:00+00:00",
  received_at: "2026-10-12T09:00:00+00:00",
  snippet: "Hi there",
  replying_to: null,
  starred: false,
};

const primary = { ...base, id: 9, subject: "Hello", seen: true, category: "primary" };
const social = { ...base, id: 10, subject: "New follower", from_name: "Social Site", from_address: "hi@example.net", seen: true, category: "social" };
const later = { ...base, id: 11, subject: "Re: Hello", seen: false, category: "primary" };

const thread = [
  { kind: "received", id: 9, date: "2026-10-12T09:00:00+00:00", from: "Ana", subject: "Hello", snippet: "Hi there", seen: true, current: true },
  { kind: "sent", id: 3, date: "2026-10-12T10:00:00+00:00", from: "me@example.org", subject: "Re: Hello", snippet: "Thanks", seen: true, current: false },
  { kind: "received", id: 11, date: "2026-10-12T11:00:00+00:00", from: "Ana", subject: "Re: Hello", snippet: "Later", seen: false, current: false },
];

const settings = {
  sl_base_url: "https://app.simplelogin.io",
  sl_api_key_set: true,
  default_account_id: 1,
  preferences: { mark_read: "never", check_on_open: false, reading_pane: true, preview_lines: 1 },
};

function answer(cmd: string, args?: Record<string, unknown>): unknown {
  switch (cmd) {
    case "get_inbox":
      return [primary, social];
    case "get_message": {
      const row = [primary, social, later].find((item) => item.id === args?.id);
      return row ? { ...row, to_header: "me@example.org", body_text: "Body", body_html: "" } : null;
    }
    case "get_thread":
      return thread;
    case "get_accounts":
      return [{ id: 1, email: "me@example.org", name: "", imap: { enabled: true }, imap_last_checked: null, default: true, from_name: "", smtp: {}, imap_state: {} }];
    case "get_aliases":
      return [];
    case "get_settings":
      return settings;
    case "list_folders":
      return [{ name: "INBOX", special_use: "", checked: true }];
    case "set_message_starred":
      return { id: args?.id, starred: args?.starred };
    case "storage_usage":
      return { database_bytes: 0, messages: 0, drafts: 0 };
    default:
      throw new Error(`not answered in this test: ${cmd}`);
  }
}

function renderInbox() {
  return renderWithProviders(
    <ComposeProvider>
      <InboxPage />
    </ComposeProvider>,
  );
}

beforeEach(() => {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true, writable: true });
  vi.mocked(invoke).mockImplementation(async (cmd: string, args) => answer(cmd, args as Record<string, unknown> | undefined));
});

afterEach(() => {
  vi.mocked(invoke).mockReset();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe("the Inbox views in the desktop app", () => {
  it("starts with all messages and can narrow to one category", async () => {
    renderInbox();
    expect(await screen.findByText("Hello")).toBeInTheDocument();
    expect(screen.getByText("New follower")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "social" } });
    expect(await screen.findByText("New follower")).toBeInTheDocument();
    expect(screen.queryByText("Hello")).toBeNull();
  });
});

describe("starring in the desktop app", () => {
  it("stars the open message on this computer", async () => {
    renderInbox();
    fireEvent.click(await screen.findByText("Hello"));
    fireEvent.click(await screen.findByRole("button", { name: "Star" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("set_message_starred", { id: 9, starred: true }));
  });
});

describe("the conversation in the reader", () => {
  it("lists the other messages, and opens a received one from its card", async () => {
    renderInbox();
    fireEvent.click(await screen.findByText("Hello"));
    const conversation = await screen.findByRole("region", { name: "Conversation" });
    expect(within(conversation).getByText("Conversation · 3 messages")).toBeInTheDocument();
    expect(within(conversation).getByText("You sent")).toBeInTheDocument();
    fireEvent.click(within(conversation).getByRole("button", { name: /Later/ }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("get_message", { id: 11 }));
  });
});

it("searches loaded messages across categories and restores the selected view when cleared", async () => {
  const { SearchProvider } = await import("../app/search");
  const { SearchBox } = await import("../app/SearchBox");
  renderWithProviders(<ComposeProvider><SearchProvider><SearchBox route="inbox" /><InboxPage /></SearchProvider></ComposeProvider>);
  expect(await screen.findByText("Hello")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "primary" } });
  fireEvent.change(screen.getByRole("searchbox", { name: "Search mail" }), { target: { value: "follower" } });
  expect(await screen.findByText("New follower")).toBeInTheDocument();
  expect(screen.getByText("Searching loaded mail across all categories.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(screen.getByText("Hello")).toBeInTheDocument();
  expect(screen.queryByText("New follower")).not.toBeInTheDocument();
});

it("resets an empty unread view without losing mail", async () => {
  renderInbox();
  await screen.findByText("Hello");
  fireEvent.click(screen.getByRole("button", { name: /^Unread/ }));
  expect(screen.getByText("No messages in this view.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
  expect(screen.getByText("New follower")).toBeInTheDocument();
});

it("supports keyboard resizing and remembers the preferred list width", () => {
  renderInbox();
  const splitter = screen.getByRole("separator", { name: "Resize message list" });
  const before = Number(splitter.getAttribute("aria-valuenow"));
  fireEvent.keyDown(splitter, { key: "ArrowRight" });
  expect(splitter).toHaveAttribute("aria-valuenow", String(before + 16));
  expect(localStorage.getItem("mail.listWidth")).toBe(String(before + 16));
  localStorage.removeItem("mail.listWidth");
});
