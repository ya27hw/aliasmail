import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { ComposeProvider } from "../app/compose";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { jsonResponse, makeAccount, mockFetch, renderWithProviders } from "../test/helpers";
import { InboxPage } from "./InboxPage";

function row(id: number, subject: string, folder: string) {
  return {
    id,
    account_id: 1,
    account_email: "me@example.org",
    folder,
    from_name: "Ana",
    from_address: "ana@example.org",
    subject,
    snippet: "",
    date: "2020-02-02T10:00:00Z",
    received_at: "2020-02-02T10:00:00Z",
    seen: true,
    replying_to: null,
  };
}

const rows = [row(1, "Inbox mail", "INBOX"), row(2, "Archived mail", "Archive")];

function mockInbox() {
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
        preferences: { ...DEFAULT_PREFERENCES, check_on_open: false },
      });
    }
    if (path === "/api/inbox") return jsonResponse(rows);
    const match = path.match(/^\/api\/inbox\/(\d+)$/);
    if (match) {
      const found = rows.find((item) => item.id === Number(match[1]));
      return jsonResponse({ ...found, to_header: "me@example.org", body_text: "Hi", body_html: "" });
    }
    return jsonResponse([]);
  });
}

describe("Inbox folders", () => {
  it("filters the list by folder, and names the folder of an opened message", async () => {
    setToken("tok");
    mockInbox();
    renderWithProviders(
      <ComposeProvider>
        <InboxPage />
      </ComposeProvider>,
    );
    const user = userEvent.setup();
    await screen.findByText("Inbox mail");
    await user.click(screen.getByRole("button", { name: /Folder/ }));
    await user.click(screen.getByRole("option", { name: "Archive" }));
    expect(screen.queryByText("Inbox mail")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Archived mail"));
    expect(await screen.findByText(/folder Archive/)).toBeInTheDocument();
  });
});
