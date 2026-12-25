import { act } from "@testing-library/react";
import { ComposeProvider, useCompose } from "../app/compose";
import { flushQueuedSends } from "../lib/outbox";
import { UndoSendBar } from "./UndoSendBar";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { makeAccount, renderWithProviders } from "../test/helpers";
import { ComposeWindow } from "./ComposeWindow";

// The desktop app's commands are called through Tauri's invoke. Here it answers each command by name.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const alias = { sl_alias_id: 7, email: "me.one@sl.example", enabled: true, synced_at: "2026-10-22T09:00:00+00:00" };
const other = { sl_alias_id: 8, email: "work@sl.example", enabled: true, synced_at: "2026-10-22T09:00:00+00:00" };

let saves: Array<Record<string, unknown>> = [];

function answer(cmd: string, args?: Record<string, unknown>): unknown {
  switch (cmd) {
    case "get_accounts":
      return [makeAccount({ id: 1, email: "me@example.org", is_default: true }), makeAccount({ id: 2, email: "family@example.org", is_default: false })];
    case "get_aliases":
      return [alias, other];
    case "get_sends":
      return [];
    case "get_settings":
      return {
        sl_base_url: "https://app.simplelogin.io",
        sl_api_key_set: true,
        default_account_id: 1,
        preferences: { ...DEFAULT_PREFERENCES, undo_send_seconds: 0 },
      };
    case "resolve_recipient":
      return { address: "mom@example.org", reverse_alias_address: "rev-1@sl.example", reused: false };
    case "alias_suggestions":
      return [{ last_account_id: 2, sl_alias_id: 8, email: "work@sl.example", enabled: true, uses: 3, last_used: "", reason: "to_recipient" }];
    case "save_draft": {
      saves = [...saves, (args?.draft ?? {}) as Record<string, unknown>];
      // The engine gives a new draft its id, and keeps the id of a draft that is saved again.
      return { ...((args?.draft ?? {}) as object), id: 9, updated_at: "2026-10-22T09:00:00+00:00" };
    }
    case "create_alias":
      return { sl_alias_id: 9, email: "shop@sl.example", enabled: true, synced_at: "2026-10-22T09:00:00+00:00" };
    default:
      throw new Error(`not answered in this test: ${cmd}`);
  }
}

beforeEach(() => {
  saves = [];
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true, writable: true });
  vi.mocked(invoke).mockImplementation(async (cmd: string, args) => answer(cmd, args as Record<string, unknown> | undefined));
});

afterEach(() => {
  vi.mocked(invoke).mockReset();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe("saving a draft from the compose window", () => {
  it("saves the message with its HTML, then saves the same draft again", async () => {
    renderWithProviders(
      <ComposeWindow
        prefill={{ restored: true, accountId: 1, aliasId: 7, subject: "Plan", body: "Lunch?", bodyHtml: "<p><strong>Lunch</strong>?</p>" }}
        onClose={() => undefined}
      />,
    );
    const save = await screen.findByRole("button", { name: "Save draft" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await screen.findByText("Draft saved.");
    expect(saves[0]).toMatchObject({
      id: null,
      account_id: 1,
      alias_id: 7,
      subject: "Plan",
      body_text: "Lunch?",
      body_html: "<p><strong>Lunch</strong>?</p>",
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[1]).toMatchObject({ id: 9 });
  });
});

describe("choosing the alias in the desktop app", () => {
  it("suggests the alias this recipient has been sent from before", async () => {
    renderWithProviders(<ComposeWindow prefill={{ accountId: 1, aliasId: 7 }} onClose={() => undefined} />);
    const to = await screen.findByLabelText("To");
    fireEvent.change(to, { target: { value: "mom@example.org" } });
    fireEvent.keyDown(to, { key: "Enter" });
    expect(await screen.findByRole("button", { name: "Send from work@sl.example" })).toBeInTheDocument();
  });

  it("makes a new alias with a note and sends from it", async () => {
    renderWithProviders(<ComposeWindow prefill={{ accountId: 1, aliasId: 7 }} onClose={() => undefined} />);
    expect(screen.queryByRole("button", { name: "New alias" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Send as/ }));
    fireEvent.click(await screen.findByRole("option", { name: "New alias" }));
    const note = screen.getByLabelText("Note for the new alias");
    fireEvent.change(note, { target: { value: "The shop" } });
    fireEvent.click(screen.getByRole("button", { name: "Create alias" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_alias", { note: "The shop" }));
    expect(await screen.findByText("shop@sl.example is ready to send from.")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "New message" })).queryByLabelText("Note for the new alias")).toBeNull();
  });
});

describe("protecting a composition", () => {
  it("asks before closing a recipient-only message", async () => {
    renderWithProviders(<ComposeWindow prefill={{accountId: 1, aliasId: 7}} onClose={() => undefined} />);
    const input = await screen.findByLabelText("To");
    fireEvent.change(input, {target: {value: "person@example.org"}});
    fireEvent.click(screen.getByRole("button", {name: "Close"}));
    expect(screen.getByRole("dialog", {name: "Leave this message?"})).toBeInTheDocument();
  });
  it("asks before discarding a message", async () => {
    renderWithProviders(<ComposeWindow prefill={{subject: "Keep me"}} onClose={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", {name: "Discard"}));
    expect(screen.getByRole("dialog", {name: "Leave this message?"})).toBeInTheDocument();
  });
  it("keeps editor content after minimising", async () => {
    renderWithProviders(<ComposeWindow prefill={{restored: true, body: "Keep this text"}} onClose={() => undefined} />);
    const editor = await screen.findByRole("textbox", {name: "Message"});
    editor.focus();
    await userEvent.setup().type(editor, " changed", { skipClick: true });
    const content = editor.textContent;
    expect(content).toContain("changed");
    fireEvent.click(screen.getByRole("button", {name: "Minimise"}));
    fireEvent.click(screen.getByRole("button", {name: "Minimise"}));
    expect(screen.getByRole("textbox", {name: "Message"}).textContent).toBe(content);
  });
});

it("restores the body when reusing a sent message", async () => {
  renderWithProviders(<ComposeWindow prefill={{ body: "A message to reuse" }} onClose={() => undefined} />);
  expect(await screen.findByRole("textbox", { name: "Message" })).toHaveTextContent("A message to reuse");
});

describe("queued desktop drafts", () => {
  it.each(["sent", "partial", "unknown", "failed", "error", "undo"])("handles %s without losing the draft identity", async (status) => {
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "get_settings") return {
        ...answer(cmd) as object,
        preferences: { ...DEFAULT_PREFERENCES, undo_send_seconds: 30, confirm_send: false },
      };
      if (cmd === "send_email") {
        if (status === "error") throw new Error("offline");
        return { status, send_id: 1, recipients: [], insecure: false };
      }
      if (cmd === "delete_draft") return undefined;
      return answer(cmd, args as Record<string, unknown>);
    });
    function Host() {
      const { compose, openCompose, closeCompose } = useCompose();
      return <>
        <button onClick={() => openCompose({ draftId: 9, restored: true, accountId: 1, aliasId: 7,
          to: ["mom@example.org"], subject: "Plan", body: "Lunch?" })}>Start</button>
        {compose && <ComposeWindow prefill={compose} onClose={closeCompose} />}
        <UndoSendBar />
      </>;
    }
    renderWithProviders(<ComposeProvider><Host /></ComposeProvider>);
    fireEvent.click(screen.getByText("Start"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const undo = await screen.findByRole("button", { name: "Undo" });
    if (status === "undo") fireEvent.click(undo);
    else await act(async () => flushQueuedSends());
    if (status === "failed" || status === "error" || status === "undo") {
      const save = await screen.findByRole("button", { name: "Save draft" });
      await waitFor(() => expect(save).toBeEnabled());
      fireEvent.click(save);
      await waitFor(() => expect(saves[0]).toMatchObject({ id: 9, subject: "Plan", body_text: "Lunch?" }));
    }
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "delete_draft").map(([, args]) => args))
      .toEqual(status === "sent" ? [{ id: 9 }] : []);
  });
});

it("uses the last sender pair before resolving the first To address and respects manual choices", async () => {
  renderWithProviders(<ComposeWindow prefill={{}} onClose={() => undefined} />);
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("To"), "mom@example.org{Enter}");
  await screen.findByTitle(/Ready · rev-1/);
  expect(screen.getByRole("button", { name: /Send as.*work@sl.example/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /From.*family@example.org/ })).toBeVisible();
  expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "resolve_recipient")).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: /Send as/ }));
  await user.click(screen.getByRole("option", { name: "me.one@sl.example" }));
  await screen.findByTitle(/Ready · rev-1/);
  expect(screen.getByRole("button", { name: /Send as.*me.one/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Auto" }));
  await waitFor(() => expect(screen.getByRole("button", { name: /Send as.*work@sl.example/ })).toBeVisible());
  await screen.findByTitle(/Ready · rev-1/);
});

it("previews the sender while typing without resolving a contact until the address is committed", async () => {
  renderWithProviders(<ComposeWindow prefill={{}} onClose={() => undefined} />);
  const to = await screen.findByLabelText("To");
  fireEvent.change(to, { target: { value: "mom@example.org" } });
  await screen.findByText(/Using the last alias and account for mom@example.org/);
  expect(screen.getByRole("button", { name: /From.*family@example.org/ })).toBeVisible();
  expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "resolve_recipient")).toBe(false);
  fireEvent.change(to, { target: { value: "" } });
  await waitFor(() => expect(screen.getByRole("button", { name: /From.*me@example.org/ })).toBeVisible());
});

it("keeps a restored recipient private until an available alias is chosen", async () => {
  renderWithProviders(<ComposeWindow prefill={{ restored: true, accountId: 1, aliasId: 999, to: ["mom@example.org"] }} onClose={() => undefined} />);
  await screen.findByText(/Choose an available alias/);
  expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "resolve_recipient")).toBe(false);
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
});
