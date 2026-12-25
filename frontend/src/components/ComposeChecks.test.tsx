import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { jsonResponse, makeAccount, makeAlias, mockFetch, renderWithProviders } from "../test/helpers";
import { ComposeWindow } from "./ComposeWindow";

// Sends at once, so the checks are what decides whether the send happens.
function routes(preferences: Partial<typeof DEFAULT_PREFERENCES>) {
  return mockFetch((call) => {
    const path = call.url.split("?")[0];
    if (path === "/api/accounts") return jsonResponse([makeAccount()]);
    if (path === "/api/aliases") return jsonResponse([makeAlias()]);
    if (path === "/api/sends") return jsonResponse([]);
    if (path === "/api/settings") {
      return jsonResponse({
        sl_base_url: "https://app.simplelogin.io",
        sl_api_key_set: true,
        default_account_id: 1,
        preferences: { ...DEFAULT_PREFERENCES, undo_send_seconds: 0, ...preferences },
      });
    }
    if (path === "/api/recipients/resolve") {
      const address = String((call.body as { address: string }).address);
      return jsonResponse({ address, reverse_alias_address: `rev-${address}`, reused: false });
    }
    if (path === "/api/send") return jsonResponse({ send_id: 1, status: "sent", recipients: [], insecure: false });
    return jsonResponse({ detail: "not mocked" }, 500);
  });
}

describe("ComposeWindow checks before sending", () => {
  it("asks to check a message to more people than the limit before it goes out", async () => {
    setToken("tok");
    const { calls } = routes({ warn_many_recipients: 5 });
    renderWithProviders(<ComposeWindow prefill={{ subject: "Hello" }} onClose={() => undefined} />);
    const user = userEvent.setup();
    const to = await screen.findByLabelText("To");
    for (const address of ["a@x.com", "b@x.com", "c@x.com", "d@x.com", "e@x.com", "f@x.com"]) {
      await user.type(to, `${address}{Enter}`);
    }
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Send" }));
    const dialog = await screen.findByRole("dialog", { name: "Check before sending" });
    expect(within(dialog).getByText("This message goes to 6 people.")).toBeInTheDocument();
    expect(calls.some((call) => call.url === "/api/send")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(calls.some((call) => call.url === "/api/send")).toBe(true));
  });

  it("asks before every send when that setting is on", async () => {
    setToken("tok");
    const { calls } = routes({ confirm_send: true });
    renderWithProviders(<ComposeWindow prefill={{ subject: "Hello" }} onClose={() => undefined} />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("To"), "mom@x.com{Enter}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Send" }));
    const dialog = await screen.findByRole("dialog", { name: "Send this message?" });
    expect(calls.some((call) => call.url === "/api/send")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(calls.some((call) => call.url === "/api/send")).toBe(true));
  });
});
