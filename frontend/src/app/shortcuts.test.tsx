import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { jsonResponse, mockFetch, renderWithProviders } from "../test/helpers";
import { AppShell } from "./AppShell";
import { ComposeProvider, useCompose } from "./compose";

type Preferences = typeof DEFAULT_PREFERENCES;

// Settings that save and come back, as the server does. Each save is kept in the calls.
function mockSettings(preferences: Partial<Preferences> = {}) {
  let current = {
    sl_base_url: "https://app.simplelogin.io",
    sl_api_key_set: true,
    default_account_id: 1,
    preferences: { ...DEFAULT_PREFERENCES, ...preferences },
  };
  return mockFetch((call) => {
    const path = call.url.split("?")[0];
    if (path === "/api/settings" && call.method === "PUT") {
      current = { ...current, preferences: (call.body as { preferences: Preferences }).preferences };
      return jsonResponse(current);
    }
    if (path === "/api/settings") return jsonResponse(current);
    return jsonResponse([]);
  });
}

// Shows whether a compose window is open, so a test can see what a key did.
function ComposeState() {
  const { compose } = useCompose();
  return <p>{compose ? "Compose is open" : "Compose is closed"}</p>;
}

function renderShell(children: ReactNode) {
  return renderWithProviders(
    <ComposeProvider>
      <ComposeState />
      <AppShell route="inbox">{children}</AppShell>
    </ComposeProvider>,
  );
}

function savesOf(calls: { method: string; body: unknown }[]) {
  return calls.filter((call) => call.method === "PUT");
}

describe("keyboard shortcuts", () => {
  it("lists them with ?, and Escape closes the list", async () => {
    setToken("tok");
    mockSettings();
    renderShell(<p>page</p>);
    const user = userEvent.setup();
    await user.keyboard("?");
    const sheet = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(sheet).getByText("Send the message in a compose window")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("opens a new message with C", async () => {
    setToken("tok");
    mockSettings();
    renderShell(<p>page</p>);
    const user = userEvent.setup();
    await user.keyboard("c");
    expect(screen.getByText("Compose is open")).toBeInTheDocument();
  });

  it("opens a new message with N, the key the sheet lists", async () => {
    setToken("tok");
    mockSettings();
    renderShell(<p>page</p>);
    const user = userEvent.setup();
    await user.keyboard("n");
    expect(screen.getByText("Compose is open")).toBeInTheDocument();
  });

  it("moves to the search box in the top bar with /, without typing the slash into it", async () => {
    setToken("tok");
    mockSettings();
    renderShell(<p>page</p>);
    const user = userEvent.setup();
    await user.keyboard("/");
    const search = screen.getByRole("searchbox", { name: "Search mail" });
    expect(search).toHaveFocus();
    expect(search).toHaveValue("");
  });

  it("moves to a page's own search box with /, ahead of the top bar's", async () => {
    setToken("tok");
    mockSettings();
    renderShell(<input type="search" aria-label="Search aliases" />);
    const user = userEvent.setup();
    await user.keyboard("/");
    expect(screen.getByRole("searchbox", { name: "Search aliases" })).toHaveFocus();
  });

  it("folds the sidebar with [", async () => {
    setToken("tok");
    const { calls } = mockSettings();
    renderShell(<p>page</p>);
    const user = userEvent.setup();
    await screen.findByRole("button", { name: "Hide sidebar" });
    await user.keyboard("{[}");
    await waitFor(() => expect(savesOf(calls)).toHaveLength(1));
    expect(savesOf(calls)[0].body).toEqual({ preferences: { ...DEFAULT_PREFERENCES, sidebar_collapsed: true } });
  });

  it("leaves the keys alone while text is typed in a field", async () => {
    setToken("tok");
    mockSettings();
    renderShell(
      <>
        <label htmlFor="name">Name</label>
        <input id="name" />
      </>,
    );
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: "Name" }), "?c");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("?c");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Compose is closed")).toBeInTheDocument();
  });

  it("does nothing when shortcuts are off", async () => {
    setToken("tok");
    mockSettings({ shortcuts: false, sidebar_collapsed: true });
    renderShell(<p>page</p>);
    const user = userEvent.setup();
    // The sidebar button shows "Show sidebar" only once the saved settings have loaded, so the keys come after that.
    await screen.findByRole("button", { name: "Show sidebar" });
    await user.keyboard("?c{[}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Compose is closed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBeInTheDocument();
  });

  it("says so in the list when shortcuts are off, and the header button still opens it", async () => {
    setToken("tok");
    mockSettings({ shortcuts: false, sidebar_collapsed: true });
    renderShell(<p>page</p>);
    const user = userEvent.setup();
    await screen.findByRole("button", { name: "Show sidebar" });
    await user.click(screen.getByRole("button", { name: "Keyboard shortcuts" }));
    expect(await screen.findByText("Shortcuts are off. Turn them on in Settings, under Keyboard.")).toBeInTheDocument();
  });
});

it("skips to content without changing the current route", async () => {
  setToken("tok");
  mockSettings();
  window.location.hash = "#/settings";
  renderShell(<p>page</p>);
  await userEvent.setup().click(screen.getByRole("link", {name: "Skip to content"}));
  expect(window.location.hash).toBe("#/settings");
  expect(document.getElementById("main")).toHaveFocus();
});
