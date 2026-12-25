import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { jsonResponse, linesOf, makeAccount, makeAlias, mockFetch, renderWithProviders } from "../test/helpers";
import { ComposeWindow } from "./ComposeWindow";

function routes(preferences: Partial<typeof DEFAULT_PREFERENCES>) {
  mockFetch((call) => {
    const path = call.url.split("?")[0];
    if (path === "/api/accounts") return jsonResponse([makeAccount()]);
    if (path === "/api/aliases") return jsonResponse([makeAlias()]);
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

const quote = "On 22 Oct 2026, Ana wrote:\n> Friday works.";
// The quote as the editor holds it: its "> " marks become a blockquote, so the words are the same.
const quoted = "\n\nOn 22 Oct 2026, Ana wrote:\nFriday works.";

// Where the cursor is: inside the first paragraph, or inside the quote, as the document selection says.
function cursorIn(): HTMLElement | null {
  const node = document.getSelection()?.anchorNode;
  const element = node instanceof HTMLElement ? node : node?.parentElement;
  return element ?? null;
}

describe("ComposeWindow quoting", () => {
  it("starts a reply with the quote below a blank line, and the cursor above it", async () => {
    setToken("tok");
    routes({});
    renderWithProviders(<ComposeWindow prefill={{ kind: "reply", quote }} onClose={() => undefined} />);
    const message = await screen.findByRole("textbox", { name: "Message" });
    await waitFor(() => expect(linesOf(message)).toBe(quoted));
    await waitFor(() => expect(message.firstElementChild?.contains(cursorIn())).toBe(true));
    expect(cursorIn()?.closest("blockquote")).toBeNull();
  });

  it("puts the cursor below the quote when the settings say so", async () => {
    setToken("tok");
    routes({ reply_cursor: "below" });
    renderWithProviders(<ComposeWindow prefill={{ kind: "reply", quote }} onClose={() => undefined} />);
    const message = await screen.findByRole("textbox", { name: "Message" });
    await waitFor(() => expect(linesOf(message)).toBe(quoted));
    await waitFor(() => expect(cursorIn()?.closest("blockquote")).not.toBeNull());
  });
});
