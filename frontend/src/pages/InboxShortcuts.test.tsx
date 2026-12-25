import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { AppShell } from "../app/AppShell";
import { ComposeProvider, useCompose } from "../app/compose";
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

// Two read messages, newest listed first. A change to the seen flag is kept in the calls.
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
    if (match && call.method === "PATCH") return jsonResponse({ id: Number(match[1]), seen: false });
    if (match) {
      const found = rows.find((item) => item.id === Number(match[1]));
      return jsonResponse({ ...found, to_header: "me@example.org", body_text: "Hi", body_html: "" });
    }
    return jsonResponse([]);
  });
}

// Shows whether a compose window is open, so a test can see what R did.
function ComposeState() {
  const { compose } = useCompose();
  return <p>{compose ? "Compose is open" : "Compose is closed"}</p>;
}

function renderInbox() {
  return renderWithProviders(
    <ComposeProvider>
      <ComposeState />
      <AppShell route="inbox">
        <InboxPage />
      </AppShell>
    </ComposeProvider>,
  );
}

// The list row that shows a subject. The reader shows the subject too once a message is open, so the search stays in the list.
function rowOf(subject: string): HTMLElement {
  const found = within(screen.getByRole("list")).getByText(subject).closest("button");
  if (!found) throw new Error(`No row shows ${subject}.`);
  return found;
}

describe("Inbox keyboard shortcuts", () => {
  it("moves through the list with J and K, newest first", async () => {
    setToken("tok");
    mockInbox();
    renderInbox();
    const user = userEvent.setup();
    await screen.findByText("Newer");
    await user.keyboard("j");
    expect(rowOf("Newer")).toHaveAttribute("aria-current", "true");
    await user.keyboard("j");
    expect(rowOf("Older")).toHaveAttribute("aria-current", "true");
    await user.keyboard("k");
    expect(rowOf("Newer")).toHaveAttribute("aria-current", "true");
  });

  it("opens the chosen message, and Escape closes it", async () => {
    setToken("tok");
    mockInbox();
    renderInbox();
    const user = userEvent.setup();
    await screen.findByText("Newer");
    await user.keyboard("j");
    expect(await screen.findByRole("heading", { name: "Newer" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(await screen.findByText("Choose a message to read it.")).toBeInTheDocument();
  });

  it("opens a reply to the open message with R", async () => {
    setToken("tok");
    mockInbox();
    renderInbox();
    const user = userEvent.setup();
    await screen.findByText("Newer");
    await user.keyboard("j");
    const reply = await screen.findByRole("button", { name: "Reply" });
    // The Reply button waits for the aliases to load.
    await waitFor(() => expect(reply).toBeEnabled());
    await user.keyboard("r");
    expect(screen.getByText("Compose is open")).toBeInTheDocument();
  });

  it("marks the open message unread with U", async () => {
    setToken("tok");
    const { calls } = mockInbox();
    renderInbox();
    const user = userEvent.setup();
    await screen.findByText("Newer");
    await user.keyboard("j");
    await screen.findByRole("button", { name: "Mark as unread" });
    await user.keyboard("u");
    await waitFor(() =>
      expect(calls.some((call) => call.method === "PATCH" && (call.body as { seen: boolean }).seen === false)).toBe(true),
    );
  });
});
