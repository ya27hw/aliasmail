import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { ComposeProvider, useCompose } from "../app/compose";
import { jsonResponse, makeAccount, makeAlias, mockFetch, renderWithProviders } from "../test/helpers";
import { InboxPage } from "./InboxPage";

// Shows what the compose window would be given when Reply opens it.
function ComposeProbe() {
  const { compose } = useCompose();
  return <pre data-testid="compose">{JSON.stringify(compose)}</pre>;
}

const row = {
  id: 5,
  account_id: 1,
  account_email: "me@example.org",
  from_name: "Example Admin - info(a)example.com",
  from_address: "info_at_example_com_dfhtabeqx@simplelogin.co",
  subject: "Confirm Your Email",
  snippet: "Please confirm.",
  date: "2026-10-12T09:00:00+00:00",
  received_at: "2026-10-12T09:00:00+00:00",
  seen: true,
  replying_to: null,
};

describe("Reply in the Inbox", () => {
  it("opens compose to the real sender, from the alias the mail was sent to", async () => {
    setToken("tok");
    mockFetch((call) => {
      const path = call.url.split("?")[0];
      if (path === "/api/accounts") return jsonResponse([makeAccount()]);
      if (path === "/api/aliases") return jsonResponse([makeAlias({ sl_alias_id: 51021969, email: "pex@example.net" })]);
      if (path === "/api/inbox") return jsonResponse([row]);
      if (path === "/api/inbox/5") return jsonResponse({ ...row, to_header: "pex@example.net", body_text: "Please confirm." });
      return jsonResponse({ detail: "not mocked" }, 500);
    });
    renderWithProviders(
      <ComposeProvider>
        <InboxPage />
        <ComposeProbe />
      </ComposeProvider>,
    );
    fireEvent.click(await screen.findByText("Confirm Your Email"));
    const reply = await screen.findByRole("button", { name: "Reply" });
    await waitFor(() => expect(reply).toBeEnabled());
    fireEvent.click(reply);
    const compose = screen.getByTestId("compose").textContent ?? "";
    expect(compose).toContain('"to":["info@example.com"]');
    expect(compose).toContain('"aliasId":51021969');
  });
});
