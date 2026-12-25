import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { jsonResponse, linesOf, makeAccount, mockFetch, renderWithProviders } from "../test/helpers";
import { ComposeWindow } from "./ComposeWindow";

type Preferences = Partial<typeof DEFAULT_PREFERENCES>;

function mockCompose(accounts: ReturnType<typeof makeAccount>[], preferences: Preferences) {
  mockFetch((call) => {
    const path = call.url.split("?")[0];
    if (path === "/api/accounts") return jsonResponse(accounts);
    if (path === "/api/aliases") return jsonResponse([]);
    if (path === "/api/sends") return jsonResponse([]);
    if (path === "/api/settings") {
      return jsonResponse({
        sl_base_url: "https://app.simplelogin.io",
        sl_api_key_set: true,
        default_account_id: 1,
        preferences: { ...DEFAULT_PREFERENCES, ...preferences },
      });
    }
    return jsonResponse({ detail: "not mocked" }, 500);
  });
}

const first = makeAccount({ id: 1, email: "me@example.org", is_default: true });
const second = makeAccount({ id: 2, email: "work@example.org", is_default: false });

describe("ComposeWindow signatures", () => {
  it("adds the sending account's signature below a blank line, after the two-dash line", async () => {
    setToken("tok");
    mockCompose([first], { signatures: { "1": "Ana Example\nExample Ltd" } });
    renderWithProviders(<ComposeWindow prefill={{}} onClose={() => undefined} />);
    const message = await screen.findByRole("textbox", { name: "Message" });
    await waitFor(() => expect(linesOf(message)).toBe("\n\n-- \nAna Example\nExample Ltd"));
  });

  it("leaves the signature out of a new message when that setting is off", async () => {
    setToken("tok");
    mockCompose([first], { signature_on_new: false, signatures: { "1": "Ana" } });
    renderWithProviders(<ComposeWindow prefill={{}} onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByRole("button", { name: /From/ })).toHaveTextContent("me@example.org"));
    const message = screen.getByRole("textbox", { name: "Message" });
    expect(linesOf(message)).toBe("");
  });

  it("adds the reply signature to a reply", async () => {
    setToken("tok");
    mockCompose([first], { signature_on_reply: true, signatures: { "1": "Ana" } });
    renderWithProviders(<ComposeWindow prefill={{ kind: "reply" }} onClose={() => undefined} />);
    const message = await screen.findByRole("textbox", { name: "Message" });
    await waitFor(() => expect(linesOf(message)).toBe("\n\n-- \nAna"));
  });

  it("swaps the signature when another From account is chosen", async () => {
    setToken("tok");
    mockCompose([first, second], { signatures: { "1": "One", "2": "Two" } });
    renderWithProviders(<ComposeWindow prefill={{}} onClose={() => undefined} />);
    const message = await screen.findByRole("textbox", { name: "Message" });
    await waitFor(() => expect(linesOf(message)).toBe("\n\n-- \nOne"));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /From/ }));
    await user.click(screen.getByRole("option", { name: "work@example.org (STARTTLS)" }));
    await waitFor(() => expect(linesOf(message)).toBe("\n\n-- \nTwo"));
  });
});
