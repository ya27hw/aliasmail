import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { jsonResponse, mockFetch, renderWithProviders } from "../test/helpers";
import { AppShell } from "./AppShell";

describe("AppShell", () => {
  it("refreshes aliases once when the app opens, without a button press", async () => {
    setToken("tok");
    const { calls } = mockFetch((call) => {
      if (call.url === "/api/aliases/sync") return jsonResponse({ synced: 2, disabled: 0 });
      return jsonResponse([]);
    });
    renderWithProviders(
      <AppShell route="inbox">
        <p>page</p>
      </AppShell>,
    );
    await waitFor(() => expect(calls.some((call) => call.url === "/api/aliases/sync")).toBe(true));
    expect(calls.filter((call) => call.url === "/api/aliases/sync")).toHaveLength(1);
  });

  it("names the Inbox link with its unread count", async () => {
    setToken("tok");
    mockFetch((call) => {
      const path = call.url.split("?")[0];
      if (path === "/api/inbox") return jsonResponse([unseen(1), unseen(2)]);
      if (path === "/api/aliases/sync") return jsonResponse({ synced: 0, disabled: 0 });
      return jsonResponse([]);
    });
    renderWithProviders(
      <AppShell route="inbox">
        <p>page</p>
      </AppShell>,
    );
    expect(await screen.findByRole("link", { name: "Inbox, 2 unread" })).toBeInTheDocument();
  });

  it("puts the page and the unread count in the window title", async () => {
    setToken("tok");
    mockFetch((call) => {
      const path = call.url.split("?")[0];
      if (path === "/api/inbox") return jsonResponse([unseen(1), unseen(2)]);
      if (path === "/api/aliases/sync") return jsonResponse({ synced: 0, disabled: 0 });
      return jsonResponse([]);
    });
    renderWithProviders(
      <AppShell route="inbox">
        <p>page</p>
      </AppShell>,
    );
    await waitFor(() => expect(document.title).toBe("(2) Inbox · AliasMail"));
  });

  it("folds the sidebar to icons and saves the choice", async () => {
    setToken("tok");
    let saved: unknown = null;
    let current = { sl_base_url: "https://app.simplelogin.io", sl_api_key_set: true, default_account_id: 1, preferences: DEFAULT_PREFERENCES };
    mockFetch((call) => {
      const path = call.url.split("?")[0];
      if (path === "/api/settings" && call.method === "GET") return jsonResponse(current);
      if (path === "/api/settings" && call.method === "PUT") {
        saved = call.body;
        current = { ...current, preferences: (call.body as { preferences: typeof DEFAULT_PREFERENCES }).preferences };
        return jsonResponse(current);
      }
      if (path === "/api/aliases/sync") return jsonResponse({ synced: 0, disabled: 0 });
      return jsonResponse([]);
    });
    renderWithProviders(
      <AppShell route="inbox">
        <p>page</p>
      </AppShell>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Hide sidebar" }));
    await waitFor(() => expect(saved).toEqual({ preferences: { ...DEFAULT_PREFERENCES, sidebar_collapsed: true } }));
    expect(await screen.findByRole("button", { name: "Show sidebar" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Inbox" })).toHaveAttribute("title", "Inbox");
  });

  describe("top bar", () => {
    afterEach(() => {
      window.location.hash = "";
    });

    it("opens the settings page from the Settings button", async () => {
      setToken("tok");
      mockFetch(shellFetch);
      renderWithProviders(
        <AppShell route="inbox">
          <p>page</p>
        </AppShell>,
      );
      fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
      expect(window.location.hash).toBe("#/settings");
    });

    it("shows the Settings button as pressed on the settings page", async () => {
      setToken("tok");
      mockFetch(shellFetch);
      renderWithProviders(
        <AppShell route="settings">
          <p>page</p>
        </AppShell>,
      );
      expect(await screen.findByRole("button", { name: "Settings" })).toHaveAttribute("aria-pressed", "true");
    });

    it("waits for Enter before leaving settings to search mail", async () => {
      setToken("tok");
      mockFetch(shellFetch);
      renderWithProviders(
        <AppShell route="settings">
          <p>page</p>
        </AppShell>,
      );
      window.location.hash = "#/settings";
      const field = screen.getByRole("searchbox", { name: "Search mail" });
      fireEvent.change(field, { target: { value: "invoice" } });
      expect(window.location.hash).toBe("#/settings");
      fireEvent.keyDown(field, { key: "Enter" });
      expect(window.location.hash).toBe("#/inbox");
    });
  });
});

// The shell's own calls: the alias refresh gets its answer, and every other list is empty.
function shellFetch(call: { url: string }) {
  return call.url === "/api/aliases/sync" ? jsonResponse({ synced: 0, disabled: 0 }) : jsonResponse([]);
}

function unseen(id: number) {
  return {
    id,
    account_id: 1,
    account_email: "me@example.org",
    from_name: "Jane Example",
    from_address: "jane@example.com",
    subject: "Hello",
    snippet: "",
    date: "2026-10-21T09:00:00+00:00",
    received_at: "2026-10-21T09:00:00+00:00",
    seen: false,
    replying_to: null,
  };
}
