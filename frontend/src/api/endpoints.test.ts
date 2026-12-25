import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { ApiError, clearToken } from "./client";
import { api } from "./endpoints";
import { jsonResponse, mockFetch } from "../test/helpers";

// The desktop app's commands are called through Tauri's invoke. Here it is a stand-in, so no app has to be running.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const DESKTOP_ONLY = "Available in the desktop app.";

// A way into the desktop app's world: isTauri() looks for this on the window.
function pretendToBeTheDesktopApp() {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true, writable: true });
}

afterEach(() => {
  clearToken();
  vi.unstubAllGlobals();
  vi.mocked(invoke).mockReset();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

// Every call that only the desktop app can answer, with the arguments it would be given.
const desktopOnlyCalls: Array<[string, () => Promise<unknown>]> = [
  ["aliasSuggestions", () => api.aliasSuggestions("mom@example.org")],
  ["createAlias", () => api.createAlias("For the dentist")],
  ["listDrafts", () => api.listDrafts()],
  ["saveDraft", () => api.saveDraft({ subject: "Hi" })],
  ["deleteDraft", () => api.deleteDraft(3)],
  ["setStarred", () => api.setStarred(4, true)],
  ["getThread", () => api.getThread(5)],
  ["storageUsage", () => api.storageUsage()],
  ["moveMessage", () => api.moveMessage(7, { kind: "archive" })],
];

describe("in the browser, the desktop-only calls", () => {
  it.each(desktopOnlyCalls)("%s is refused with a 404 and no request is made", async (_name, call) => {
    const { calls } = mockFetch(() => jsonResponse({}));
    const failure = await call().catch((caught: unknown) => caught);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(404);
    expect((failure as ApiError).message).toBe(DESKTOP_ONLY);
    expect(calls).toHaveLength(0);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("still sends a message, including the HTML part, over HTTP", async () => {
    const { calls } = mockFetch(() => jsonResponse({ send_id: 1, status: "sent", recipients: [], insecure: false }));
    const body = {
      account_id: 1,
      sl_alias_id: 7,
      to: ["mom@example.org"],
      cc: [],
      bcc: [],
      subject: "Hi",
      body: "Plain",
      body_html: "<p>Rich</p>",
    };
    const result = await api.send(body);
    expect(result.status).toBe("sent");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("/api/send");
    expect(calls[0].body).toEqual(body);
  });

  it("still sends a message that has no HTML part", async () => {
    const { calls } = mockFetch(() => jsonResponse({ send_id: 2, status: "sent", recipients: [], insecure: false }));
    await api.send({ account_id: 1, sl_alias_id: 7, to: ["a@example.org"], cc: [], bcc: [], subject: "", body: "x" });
    expect(calls[0].body).not.toHaveProperty("body_html");
  });
});

describe("mail rows over HTTP", () => {
  const plain = {
    id: 1,
    account_id: 1,
    account_email: "me@example.org",
    from_name: "Ana",
    from_address: "ana@example.net",
    subject: "Hi",
    date: "2026-10-22T09:00:00+00:00",
    received_at: "2026-10-22T09:00:00+00:00",
    seen: false,
    snippet: "Hello",
    replying_to: null,
  };

  beforeEach(() => {
    mockFetch(() => jsonResponse([plain]));
  });

  it("read as INBOX, primary and not starred when the server does not say", async () => {
    const [row] = await api.inbox();
    expect(row.folder).toBe("INBOX");
    expect(row.category).toBe("primary");
    expect(row.starred).toBe(false);
  });

  it("keep what the server does say", async () => {
    mockFetch(() => jsonResponse([{ ...plain, folder: "Archive", category: "social", starred: true }]));
    const [row] = await api.inbox();
    expect([row.folder, row.category, row.starred]).toEqual(["Archive", "social", true]);
  });

  it("are normalised for a single message too", async () => {
    mockFetch(() => jsonResponse({ ...plain, to_header: "me@example.org", body_text: "Hello", body_html: "" }));
    const message = await api.message(1);
    expect([message.folder, message.category, message.starred]).toEqual(["INBOX", "primary", false]);
    expect(message.body_text).toBe("Hello");
  });
});

describe("in the desktop app, the new calls", () => {
  beforeEach(pretendToBeTheDesktopApp);

  it.each([
    ["aliasSuggestions", () => api.aliasSuggestions("mom@example.org"), "alias_suggestions", { recipient: "mom@example.org" }],
    ["createAlias", () => api.createAlias("For the dentist"), "create_alias", { note: "For the dentist" }],
    ["createAlias with no note", () => api.createAlias(), "create_alias", { note: null }],
    ["listDrafts", () => api.listDrafts(), "list_drafts", undefined],
    ["saveDraft", () => api.saveDraft({ id: 2, subject: "Hi" }), "save_draft", { draft: { id: 2, subject: "Hi" } }],
    ["deleteDraft", () => api.deleteDraft(3), "delete_draft", { id: 3 }],
    ["setStarred", () => api.setStarred(4, true), "set_message_starred", { id: 4, starred: true }],
    ["getThread", () => api.getThread(5), "get_thread", { id: 5 }],
    ["storageUsage", () => api.storageUsage(), "storage_usage", undefined],
  ])("%s invokes the command with these arguments", async (_name, call, command, args) => {
    vi.mocked(invoke).mockResolvedValue(null);
    await call();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(vi.mocked(invoke).mock.calls[0][0]).toBe(command);
    expect(vi.mocked(invoke).mock.calls[0][1]).toEqual(args);
  });

  it("passes the answer through", async () => {
    const usage = { database_bytes: 4096, messages: 3, drafts: 1 };
    vi.mocked(invoke).mockResolvedValue(usage);
    await expect(api.storageUsage()).resolves.toEqual(usage);
  });

  it("turns an SL_<status> error from SimpleLogin into an ApiError with that status", async () => {
    vi.mocked(invoke).mockRejectedValue("SL_400: You have reached the limit of a free account");
    const failure = await api.createAlias("x").catch((caught: unknown) => caught);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(400);
    expect((failure as ApiError).message).toBe("You have reached the limit of a free account");
  });

  it("turns any other error into a 500 ApiError", async () => {
    vi.mocked(invoke).mockRejectedValue("Draft not found.");
    const failure = await api.saveDraft({ id: 99 }).catch((caught: unknown) => caught);
    expect((failure as ApiError).status).toBe(500);
    expect((failure as ApiError).message).toBe("Draft not found.");
  });
});

describe("moving a message in the desktop app", () => {
  it("sends the target to move_message and reads back where the message went", async () => {
    pretendToBeTheDesktopApp();
    vi.mocked(invoke).mockResolvedValue({ id: 7, moved_to: "Projects" });
    const result = await api.moveMessage(7, { kind: "folder", name: "Projects" });
    expect(invoke).toHaveBeenCalledWith("move_message", { id: 7, target: { kind: "folder", name: "Projects" } });
    expect(result).toEqual({ id: 7, moved_to: "Projects" });
  });
});
