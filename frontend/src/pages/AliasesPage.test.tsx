import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { jsonResponse, makeAlias, mockFetch, renderWithProviders } from "../test/helpers";
import { AliasesPage } from "./AliasesPage";

const manyAliases = Array.from({ length: 200 }, (_, index) =>
  makeAlias({ sl_alias_id: index + 1, email: `alias-${index + 1}@sl.example` }),
);

function mockAliases() {
  return mockFetch((call) => {
    const path = call.url.split("?")[0];
    if (path === "/api/aliases") return jsonResponse(manyAliases);
    if (path === "/api/settings") {
      return jsonResponse({ sl_base_url: "https://app.simplelogin.io", sl_api_key_set: true, default_account_id: 1 });
    }
    return jsonResponse({ detail: "not mocked" }, 500);
  });
}

describe("AliasesPage", () => {
  it("lists twelve aliases to a page, with the range and the next page", async () => {
    setToken("tok");
    mockAliases();
    renderWithProviders(<AliasesPage />);
    const user = userEvent.setup();
    const table = await screen.findByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(13);
    expect(screen.getByText("Showing 1–12 of 200")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Showing 13–24 of 200")).toBeInTheDocument();
    expect(screen.getByText("alias-13@sl.example")).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 17")).toBeInTheDocument();
  });

  it("filters by address and goes back to the first page", async () => {
    setToken("tok");
    mockAliases();
    renderWithProviders(<AliasesPage />);
    const user = userEvent.setup();
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Next" }));

    await user.type(screen.getByRole("searchbox", { name: "Search aliases" }), "alias-19");
    expect(screen.queryByRole("navigation", { name: "Alias pages" })).not.toBeInTheDocument();
    expect(screen.getByText("alias-19@sl.example")).toBeInTheDocument();
    expect(screen.queryByText("alias-13@sl.example")).not.toBeInTheDocument();
  });

  it("copies an alias and keeps the configured key controls collapsed", async () => {
    setToken("tok");
    mockAliases();
    renderWithProviders(<AliasesPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Copy alias-1@sl.example" }));
    expect(await navigator.clipboard.readText()).toBe("alias-1@sl.example");
    expect(screen.getByRole("status")).toHaveTextContent("Copied");
    expect(screen.getByText(/SimpleLogin connection/).closest("details")).not.toHaveAttribute("open");
  });

  it("says when no alias matches the search", async () => {
    setToken("tok");
    mockAliases();
    renderWithProviders(<AliasesPage />);
    const user = userEvent.setup();
    await screen.findByRole("table");
    await user.type(screen.getByRole("searchbox", { name: "Search aliases" }), "nothing-here");
    expect(screen.getByText("No aliases match your search.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
