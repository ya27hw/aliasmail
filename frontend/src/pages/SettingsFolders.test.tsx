import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setToken } from "../api/client";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { jsonResponse, makeAccount, mockFetch, renderWithProviders } from "../test/helpers";
import { SettingsPage } from "./SettingsPage";

type Folder = { name: string; special_use: string; checked: boolean };

// The desktop app answers its commands through the bridge the Tauri API calls. The fake keeps folder choices the way the
// engine keeps them.
function openDesktop(folders: Folder[], refusal = "") {
  const invoke = vi.fn(async (command: string, args?: { name?: string; checked?: boolean }) => {
    if (command === "get_settings") {
      return { sl_base_url: "https://app.simplelogin.io", sl_api_key_set: true, default_account_id: 1, preferences: DEFAULT_PREFERENCES };
    }
    if (command === "get_accounts") {
      return [
        makeAccount({
          id: 1,
          email: "me@example.org",
          imap: { enabled: true, host: "imap.example.net", port: 993, security: "ssl", login: "same", username: "" },
        }),
      ];
    }
    if (command === "list_folders") return folders.map((folder) => ({ ...folder }));
    if (command === "set_folder_checked") {
      if (refusal) throw refusal;
      const found = folders.find((folder) => folder.name === args?.name);
      if (found) found.checked = args?.checked === true;
      return undefined;
    }
    throw new Error(`not mocked: ${command}`);
  });
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke };
  return invoke;
}

afterEach(() => {
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe("Settings folders", () => {
  it("lists the folders of a receiving account and saves a change at once", async () => {
    const invoke = openDesktop([
      { name: "INBOX", special_use: "", checked: true },
      { name: "Archive", special_use: "Archive", checked: false },
    ]);
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Inbox" }));
    await user.click(await screen.findByRole("switch", { name: "Check Archive for replies" }));
    expect(screen.getByRole("switch", { name: "Check Archive for replies" })).toHaveAttribute("aria-checked", "true");
    await waitFor(() =>
      expect(invoke.mock.calls.map((call) => [call[0], call[1]])).toContainEqual([
        "set_folder_checked",
        { accountId: 1, name: "Archive", checked: true },
      ]),
    );
  });

  it("puts the switch back and says why when the engine refuses a change", async () => {
    openDesktop([{ name: "INBOX", special_use: "", checked: true }], "Keep at least one folder checked.");
    renderWithProviders(<SettingsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Inbox" }));
    await user.click(await screen.findByRole("switch", { name: "Check INBOX for replies" }));
    expect(await screen.findByText("Keep at least one folder checked.")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Check INBOX for replies" })).toHaveAttribute("aria-checked", "true");
  });

  it("says that folders need the desktop app in the browser", async () => {
    setToken("tok");
    mockFetch((call) => {
      const path = call.url.split("?")[0];
      if (path === "/api/accounts") {
        return jsonResponse([
          makeAccount({ id: 1, imap: { enabled: true, host: "imap.example.net", port: 993, security: "ssl", login: "same", username: "" } }),
        ]);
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
    await userEvent.click(await screen.findByRole("button", { name: "Inbox" }));
    expect(await screen.findByText("Folders can be chosen in the desktop app.")).toBeInTheDocument();
  });
});
