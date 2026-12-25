import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposeProvider } from "../app/compose";
import { renderWithProviders } from "../test/helpers";
import { DraftsPage } from "./DraftsPage";

// The desktop app's commands are called through Tauri's invoke. Here it answers each command by name.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const draft = {
  id: 4,
  updated_at: "2026-10-22T09:00:00+00:00",
  account_id: 1,
  alias_id: 7,
  to: "mom@example.org",
  cc: "",
  bcc: "",
  subject: "Plan for Sunday",
  body_text: "Lunch?",
  body_html: "",
};

beforeEach(() => {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true, writable: true });
  vi.mocked(invoke).mockImplementation(async (cmd: string) => {
    if (cmd === "list_drafts") return [draft];
    if (cmd === "delete_draft") return null;
    throw new Error(`not answered in this test: ${cmd}`);
  });
});

afterEach(() => {
  vi.mocked(invoke).mockReset();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe("the Drafts page in the desktop app", () => {
  it("lists saved drafts and deletes one after it is confirmed", async () => {
    renderWithProviders(
      <ComposeProvider>
        <DraftsPage />
      </ComposeProvider>,
    );
    const list = await screen.findByRole("list", { name: "Drafts" });
    expect(within(list).getByText("Plan for Sunday")).toBeInTheDocument();
    expect(within(list).getByText("mom@example.org")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Delete draft: Plan for Sunday" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this draft?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete draft" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("delete_draft", { id: 4 }));
  });
});
