import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { SearchBox } from "../app/SearchBox";
import { SearchProvider } from "../app/search";
import { jsonResponse, makeAccount, mockFetch, renderWithProviders } from "../test/helpers";
import { InboxPage } from "./InboxPage";

const row = {
  id: 1,
  account_id: 1,
  account_email: "me@example.org",
  from_name: "Jane Example",
  from_address: "jane@example.com",
  subject: "Hello from Jane",
  snippet: "Thanks for the note.",
  date: "2026-10-21T09:00:00+00:00",
  received_at: "2026-10-21T09:00:00+00:00",
  seen: true,
  replying_to: null,
};

describe("InboxPage search", () => {
  it("shows a no-match state when the search matches nothing", async () => {
    setToken("tok");
    mockFetch((call) => {
      const path = call.url.split("?")[0];
      if (path === "/api/accounts") return jsonResponse([makeAccount()]);
      if (path === "/api/aliases") return jsonResponse([]);
      if (path === "/api/inbox") return jsonResponse([row]);
      return jsonResponse({ detail: "not mocked" }, 500);
    });
    renderWithProviders(
      <SearchProvider>
        <SearchBox route="inbox" />
        <InboxPage />
      </SearchProvider>,
    );
    const user = userEvent.setup();
    await user.type(await screen.findByRole("searchbox", { name: "Search mail" }), "zzz");
    expect(await screen.findByText("No messages match your search.")).toBeInTheDocument();
  });
});
