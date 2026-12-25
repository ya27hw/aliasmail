import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToken, setToken } from "../api/client";
import { ComposeProvider } from "../app/compose";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { jsonResponse, makeAccount, mockFetch, renderWithProviders } from "../test/helpers";
import { InboxPage } from "./InboxPage";

// The desktop app's commands are called through Tauri's invoke. Here it is a stand-in that answers each command by name.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const inboxRow = {
  id: 9,
  account_id: 1,
  account_email: "me@example.org",
  folder: "INBOX",
  from_name: "Ana",
  from_address: "ana@example.org",
  subject: "Hello",
  snippet: "Hi there",
  date: "2026-10-12T09:00:00+00:00",
  received_at: "2026-10-12T09:00:00+00:00",
  seen: true,
  starred: false,
  category: "primary",
  replying_to: null,
};

const message = { ...inboxRow, to_header: "me@example.org", body_text: "Hi there", body_html: "" };

const accounts = [makeAccount({ imap: { enabled: true, host: "imap.example.net", port: 993, security: "ssl", login: "same", username: "" } })];

const settings = {
  sl_base_url: "https://app.simplelogin.io",
  sl_api_key_set: true,
  default_account_id: 1,
  preferences: { ...DEFAULT_PREFERENCES, mark_read: "never", check_on_open: false },
};

function answer(cmd: string): unknown {
  switch (cmd) {
    case "get_inbox":
      return [inboxRow];
    case "get_message":
      return message;
    case "get_accounts":
      return accounts;
    case "get_aliases":
      return [];
    case "get_settings":
      return settings;
    case "list_folders":
      return [
        { name: "INBOX", special_use: "" },
        { name: "Projects", special_use: "" },
        { name: "Archive", special_use: "Archive" },
      ];
    case "move_message":
      return { id: 9, moved_to: "Archive" };
    case "get_thread":
      return [];
    case "storage_usage":
      return { database_bytes: 0, messages: 0, drafts: 0 };
    default:
      throw new Error(`not answered in this test: ${cmd}`);
  }
}

function pretendToBeTheDesktopApp() {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true, writable: true });
}

afterEach(() => {
  clearToken();
  vi.mocked(invoke).mockReset();
  vi.unstubAllGlobals();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe("the reader's move actions in the browser", () => {
  it("are not offered, because moving needs the desktop app", async () => {
    setToken("test-token");
    mockFetch((call) => {
      const path = call.url.split("?")[0];
      if (path === "/api/accounts") return jsonResponse(accounts);
      if (path === "/api/aliases") return jsonResponse([]);
      if (path === "/api/settings") return jsonResponse(settings);
      if (path === "/api/inbox") return jsonResponse([inboxRow]);
      if (path === "/api/inbox/9") return jsonResponse(message);
      return jsonResponse({ detail: "not mocked" }, 500);
    });
    renderWithProviders(
      <ComposeProvider>
        <InboxPage />
      </ComposeProvider>,
    );
    fireEvent.click(await screen.findByText("Hello"));
    await screen.findByRole("button", { name: "Forward" });
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Move to folder" })).toBeNull();
  });
});

describe("the reader's move actions in the desktop app", () => {
  beforeEach(() => {
    pretendToBeTheDesktopApp();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => answer(cmd));
  });

  it("archives the open message, which leaves the list, and says where it went", async () => {
    renderWithProviders(
      <ComposeProvider>
        <InboxPage />
      </ComposeProvider>,
    );
    fireEvent.click(await screen.findByText("Hello"));
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("move_message", { id: 9, target: { kind: "archive" } }));
    expect(await screen.findByText("Moved to Archive on the server.")).toBeInTheDocument();
    expect(await screen.findByText("Choose a message to read it.")).toBeInTheDocument();
  });

  it("moves the message to a folder picked from the account's folders, but not to its own", async () => {
    renderWithProviders(
      <ComposeProvider>
        <InboxPage />
      </ComposeProvider>,
    );
    fireEvent.click(await screen.findByText("Hello"));
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("button", { name: "Move to folder" }));
    const dialog = await screen.findByRole("dialog", { name: "Move to folder" });
    const projects = await within(dialog).findByRole("button", { name: "Projects" });
    expect(within(dialog).queryByRole("button", { name: "INBOX" })).toBeNull();
    fireEvent.click(projects);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("move_message", { id: 9, target: { kind: "folder", name: "Projects" } }),
    );
  });
});
