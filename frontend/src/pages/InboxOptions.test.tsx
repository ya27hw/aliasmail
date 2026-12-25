import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { ComposeProvider } from "../app/compose";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { jsonResponse, makeAccount, mockFetch, renderWithProviders } from "../test/helpers";
import { InboxPage } from "./InboxPage";

function row(id: number, subject: string, date: string) {
  return {
    id,
    account_id: 1,
    account_email: "me@example.org",
    from_name: "Ana",
    from_address: "ana@example.org",
    subject,
    snippet: "",
    date,
    received_at: date,
    seen: true,
    replying_to: null,
  };
}

const rows = [row(1, "Older", "2020-01-02T10:00:00Z"), row(2, "Newer", "2020-02-02T10:00:00Z")];

// Two messages, the second with a picture from the web. Saved settings come back on the next read.
function mockInbox(preferences: Partial<typeof DEFAULT_PREFERENCES>) {
  let current = { ...DEFAULT_PREFERENCES, check_on_open: false, ...preferences };
  return mockFetch((call) => {
    const path = call.url.split("?")[0];
    if (path === "/api/accounts") {
      return jsonResponse([
        makeAccount({ imap: { enabled: true, host: "imap.example.net", port: 993, security: "ssl", login: "same", username: "" } }),
      ]);
    }
    if (path === "/api/aliases") return jsonResponse([]);
    if (path === "/api/settings" && call.method === "PUT") {
      current = { ...current, ...(call.body as { preferences: Partial<typeof DEFAULT_PREFERENCES> }).preferences };
      return jsonResponse({ sl_base_url: "https://app.simplelogin.io", sl_api_key_set: true, default_account_id: 1, preferences: current });
    }
    if (path === "/api/settings") {
      return jsonResponse({ sl_base_url: "https://app.simplelogin.io", sl_api_key_set: true, default_account_id: 1, preferences: current });
    }
    if (path === "/api/inbox/check") return jsonResponse([]);
    if (path === "/api/inbox") return jsonResponse(rows);
    const match = path.match(/^\/api\/inbox\/(\d+)$/);
    if (match) {
      const found = rows.find((item) => item.id === Number(match[1]));
      return jsonResponse({
        ...found,
        to_header: "me@example.org",
        body_text: "Hi",
        body_html: '<p>Hi</p><img src="https://tracker.example.net/open.gif" alt="logo">',
      });
    }
    return jsonResponse({ detail: "not mocked" }, 500);
  });
}

function renderInbox() {
  return renderWithProviders(
    <ComposeProvider>
      <InboxPage />
    </ComposeProvider>,
  );
}

describe("Inbox options", () => {
  it("lists the newest message first by default", async () => {
    setToken("tok");
    mockInbox({});
    renderInbox();
    const subjects = (await screen.findAllByText(/^(Newer|Older)$/)).map((element) => element.textContent);
    expect(subjects).toEqual(["Newer", "Older"]);
  });

  it("lists the oldest message first when that is chosen", async () => {
    setToken("tok");
    mockInbox({ sort_order: "oldest" });
    renderInbox();
    const subjects = (await screen.findAllByText(/^(Newer|Older)$/)).map((element) => element.textContent);
    expect(subjects).toEqual(["Older", "Newer"]);
  });

  it("shows the sender's address when that is chosen", async () => {
    setToken("tok");
    mockInbox({ sender_display: "address" });
    renderInbox();
    expect(await screen.findAllByText("ana@example.org")).toHaveLength(2);
  });

  it("puts a sender on the list of senders whose pictures always load", async () => {
    setToken("tok");
    const { calls } = mockInbox({});
    renderInbox();
    fireEvent.click(await screen.findByText("Newer"));
    fireEvent.click(await screen.findByRole("button", { name: "Always load from this sender" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    const saved = calls.filter((call) => call.method === "PUT").at(-1);
    expect((saved?.body as { preferences: { picture_senders: string[] } }).preferences.picture_senders).toEqual(["ana@example.org"]);
  });
});
