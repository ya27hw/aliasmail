import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { setToken } from "../api/client";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { OPEN_SHORTCUTS_EVENT } from "../lib/shortcuts";
import { jsonResponse, makeAccount, mockFetch, renderWithProviders } from "../test/helpers";
import { SettingsPage } from "./SettingsPage";

// A small fake of GET and PUT /api/settings. A saved change is what the next GET returns.
function mockSettings({ failSave = false } = {}) {
  let current = {
    sl_base_url: "https://app.simplelogin.io",
    sl_api_key_set: true,
    default_account_id: 1,
    preferences: DEFAULT_PREFERENCES,
  };
  return mockFetch((call) => {
    if (call.url === "/api/accounts") return jsonResponse([]);
    if (call.method === "GET" && call.url === "/api/settings") return jsonResponse(current);
    if (call.method === "PUT" && call.url === "/api/settings") {
      if (failSave) return jsonResponse({ detail: "Disk full." }, 500);
      current = { ...current, preferences: (call.body as { preferences: typeof DEFAULT_PREFERENCES }).preferences };
      return jsonResponse(current);
    }
    return jsonResponse({ detail: "not mocked" }, 500);
  });
}

function saves(calls: { method: string; body: unknown }[]) {
  return calls.filter((call) => call.method === "PUT");
}

describe("SettingsPage", () => {
  it("shows one category at a time and clears a cross-category search", async () => {
    setToken("tok");
    mockSettings();
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await screen.findByRole("radio", { name: "Dark" });
    expect(screen.queryByRole("switch", { name: "Load pictures in received mail" })).not.toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: "Search settings" }), "pictures");
    expect(screen.getByRole("switch", { name: "Load pictures in received mail" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("radio", { name: "Dark" })).toBeInTheDocument();
  });

  it("shows the saved values", async () => {
    setToken("tok");
    mockSettings();
    renderWithProviders(<SettingsPage />);
    const theme = within(await screen.findByRole("radiogroup", { name: "Theme" }));
    expect(theme.getByRole("radio", { name: "System" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Normal" })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Inbox" }));
    expect(screen.getByRole("switch", { name: "Check for mail when the Inbox opens" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("button", { name: "Privacy" }));
    expect(screen.getByRole("switch", { name: "Load pictures in received mail" })).toHaveAttribute("aria-checked", "false");
    await userEvent.click(screen.getByRole("button", { name: "Inbox" }));
    expect(screen.getByRole("button", { name: /Mark messages read/ })).toHaveTextContent("At once");
  });

  it("saves a change as it is made", async () => {
    setToken("tok");
    const { calls } = mockSettings();
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("radio", { name: "Dark" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
    expect(saves(calls)).toHaveLength(1);
    expect(saves(calls)[0].body).toEqual({ preferences: { ...DEFAULT_PREFERENCES, theme: "dark" } });
    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
  });

  it("puts the old value back when the save fails", async () => {
    setToken("tok");
    mockSettings({ failSave: true });
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("radio", { name: "Large" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Normal" })).toBeChecked());
    expect(screen.getByRole("radio", { name: "Large" })).not.toBeChecked();
  });

  it("saves a choice from the mark-read list", async () => {
    setToken("tok");
    const { calls } = mockSettings();
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Inbox" }));
    await user.click(screen.getByRole("button", { name: /Mark messages read/ }));
    await user.click(screen.getByRole("option", { name: "Never" }));
    await waitFor(() => expect(saves(calls)).toHaveLength(1));
    expect(saves(calls)[0].body).toEqual({ preferences: { ...DEFAULT_PREFERENCES, mark_read: "never" } });
  });

  it("finds settings by search and hides the rest", async () => {
    setToken("tok");
    mockSettings();
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await screen.findByRole("radio", { name: "Dark" });
    await user.type(screen.getByRole("searchbox", { name: "Search settings" }), "pictures");
    expect(screen.getByRole("switch", { name: "Load pictures in received mail" })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Dark" })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Check for mail when the Inbox opens" })).not.toBeInTheDocument();
  });

  it("says when no setting matches the search", async () => {
    setToken("tok");
    mockSettings();
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await screen.findByRole("radio", { name: "Dark" });
    await user.type(screen.getByRole("searchbox", { name: "Search settings" }), "zzz");
    expect(screen.getByText('No settings match "zzz".')).toBeInTheDocument();
  });

  it("imports settings from pasted text", async () => {
    setToken("tok");
    const { calls } = mockSettings();
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Data" }));
    await user.click(screen.getByRole("button", { name: "Paste…" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Settings text" }), {
      target: { value: JSON.stringify({ theme: "dark", text_size: "large" }) },
    });
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(saves(calls)).toHaveLength(1));
    expect(saves(calls)[0].body).toEqual({
      preferences: { ...DEFAULT_PREFERENCES, theme: "dark", text_size: "large" },
    });
  });

  it("refuses pasted text that is not JSON, and keeps the dialog open", async () => {
    setToken("tok");
    const { calls } = mockSettings();
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Data" }));
    await user.click(screen.getByRole("button", { name: "Paste…" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Settings text" }), { target: { value: "not json" } });
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText("That text is not valid JSON.")).toBeInTheDocument();
    expect(saves(calls)).toHaveLength(0);
  });

  it("copies the settings as text", async () => {
    setToken("tok");
    mockSettings();
    renderWithProviders(<SettingsPage />);
    // userEvent.setup() installs its own clipboard, so the fake goes in after it.
    const user = userEvent.setup();
    let copied = "";
    const writeText = vi.fn(async (text: string) => {
      copied = text;
    });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(await screen.findByRole("button", { name: "Data" }));
    await user.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(copied).toContain('"theme": "system"');
  });

  it("saves a signature when its box loses focus", async () => {
    setToken("tok");
    const { calls } = mockFetch((call) => {
      const path = call.url.split("?")[0];
      if (path === "/api/accounts") return jsonResponse([makeAccount({ id: 1, email: "me@example.org" })]);
      if (path === "/api/settings" && call.method === "PUT") {
        return jsonResponse({
          sl_base_url: "https://app.simplelogin.io",
          sl_api_key_set: true,
          default_account_id: 1,
          preferences: (call.body as { preferences: typeof DEFAULT_PREFERENCES }).preferences,
        });
      }
      if (path === "/api/settings") {
        return jsonResponse({
          sl_base_url: "https://app.simplelogin.io",
          sl_api_key_set: true,
          default_account_id: 1,
          preferences: DEFAULT_PREFERENCES,
        });
      }
      return jsonResponse([]);
    });
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Signatures" }));
    await user.type(await screen.findByRole("textbox", { name: "me@example.org" }), "Ana Example");
    await user.tab();
    await waitFor(() => expect(saves(calls)).toHaveLength(1));
    expect(saves(calls)[0].body).toEqual({ preferences: { ...DEFAULT_PREFERENCES, signatures: { "1": "Ana Example" } } });
  });

  it("resets every value to its default after confirmation", async () => {
    setToken("tok");
    const { calls } = mockSettings();
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("radio", { name: "Dark" }));
    await user.click(screen.getByRole("button", { name: "Data" }));
    await user.click(screen.getByRole("button", { name: "Reset…" }));
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await user.click(screen.getByRole("button", { name: "Appearance" }));
    await waitFor(() =>
      expect(within(screen.getByRole("radiogroup", { name: "Theme" })).getByRole("radio", { name: "System" })).toBeChecked(),
    );
    const all = saves(calls);
    expect(all[all.length - 1].body).toEqual({ preferences: DEFAULT_PREFERENCES });
  });

  it("turns keyboard shortcuts off", async () => {
    setToken("tok");
    const { calls } = mockSettings();
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Keyboard" }));
    await user.click(screen.getByRole("switch", { name: "Use keyboard shortcuts" }));
    await waitFor(() => expect(saves(calls)).toHaveLength(1));
    expect(saves(calls)[0].body).toEqual({ preferences: { ...DEFAULT_PREFERENCES, shortcuts: false } });
  });

  it("asks for the shortcut list to open", async () => {
    setToken("tok");
    mockSettings();
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    const opened = vi.fn();
    window.addEventListener(OPEN_SHORTCUTS_EVENT, opened);
    await user.click(await screen.findByRole("button", { name: "Keyboard" }));
    await user.click(screen.getByRole("button", { name: "Show shortcuts" }));
    window.removeEventListener(OPEN_SHORTCUTS_EVENT, opened);
    expect(opened).toHaveBeenCalledTimes(1);
  });
});
