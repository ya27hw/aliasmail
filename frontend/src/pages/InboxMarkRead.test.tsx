import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { ComposeProvider } from "../app/compose";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { jsonResponse, makeAccount, mockFetch, renderWithProviders } from "../test/helpers";
import { InboxPage } from "./InboxPage";

const unread = {
  id: 9,
  account_id: 1,
  account_email: "me@example.org",
  from_name: "Ana",
  from_address: "ana@example.org",
  subject: "Hello",
  snippet: "Hi there",
  date: "2026-10-12T09:00:00+00:00",
  received_at: "2026-10-12T09:00:00+00:00",
  seen: false,
  replying_to: null,
};

function mockUnread(mark_read: "at_once" | "never") {
  return mockFetch((call) => {
    const path = call.url.split("?")[0];
    if (path === "/api/accounts") {
      return jsonResponse([
        makeAccount({ imap: { enabled: true, host: "imap.example.net", port: 993, security: "ssl", login: "same", username: "" } }),
      ]);
    }
    if (path === "/api/aliases") return jsonResponse([]);
    if (path === "/api/settings") {
      return jsonResponse({
        sl_base_url: "https://app.simplelogin.io",
        sl_api_key_set: true,
        default_account_id: 1,
        preferences: { ...DEFAULT_PREFERENCES, mark_read, check_on_open: false },
      });
    }
    if (path === "/api/inbox") return jsonResponse([unread]);
    if (path === "/api/inbox/9" && call.method === "PATCH") return jsonResponse({ id: 9, seen: true });
    if (path === "/api/inbox/9") return jsonResponse({ ...unread, to_header: "me@example.org", body_text: "Hi there", body_html: "" });
    return jsonResponse({ detail: "not mocked" }, 500);
  });
}

describe("Mark read when a message is opened", () => {
  it("marks it read at once when the setting says at once", async () => {
    setToken("tok");
    const { calls } = mockUnread("at_once");
    renderWithProviders(
      <ComposeProvider>
        <InboxPage />
      </ComposeProvider>,
    );
    fireEvent.click(await screen.findByText("Hello"));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH" && call.url === "/api/inbox/9")).toBe(true));
  });

  it("leaves it unread when the setting says never", async () => {
    setToken("tok");
    const { calls } = mockUnread("never");
    renderWithProviders(
      <ComposeProvider>
        <InboxPage />
      </ComposeProvider>,
    );
    fireEvent.click(await screen.findByText("Hello"));
    expect(await screen.findByText("Hi there")).toBeInTheDocument();
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });
});
