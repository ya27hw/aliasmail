import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { jsonResponse, makeAccount, makeAlias, mockFetch, renderWithProviders } from "../test/helpers";
import { AccountsPage } from "./AccountsPage";
import { AliasesPage } from "./AliasesPage";
import { NotSentPage, SentPage } from "./SendsPage";

const hanging = () => new Promise<Response>(() => undefined);

// Answers each path with the given reply. Unlisted paths get an empty list.
function answer(replies: Record<string, () => Response | Promise<Response>>) {
  return mockFetch((call) => {
    const path = call.url.split("?")[0];
    const reply = replies[path];
    if (reply) return reply();
    return jsonResponse([]);
  });
}

const settings = { sl_base_url: "https://app.simplelogin.io", sl_api_key_set: true, default_account_id: 1 };

describe("loading and error states", () => {
  it("Sent shows a loading state", async () => {
    setToken("tok");
    answer({ "/api/sends": hanging });
    renderWithProviders(<SentPage />);
    expect(await screen.findByText("Loading sent mail…")).toBeInTheDocument();
  });

  it("Not sent shows a designed error state", async () => {
    setToken("tok");
    answer({ "/api/sends": () => jsonResponse({ detail: "boom" }, 500) });
    renderWithProviders(<NotSentPage />);
    expect(await screen.findByText("Couldn't load Not sent.")).toBeInTheDocument();
  });

  it("Accounts shows a loading state", async () => {
    setToken("tok");
    answer({ "/api/accounts": hanging });
    renderWithProviders(<AccountsPage />);
    expect(await screen.findByText("Loading accounts…")).toBeInTheDocument();
  });

  it("Accounts shows an empty state with a way to add one", async () => {
    setToken("tok");
    answer({ "/api/accounts": () => jsonResponse([]) });
    renderWithProviders(<AccountsPage />);
    expect(await screen.findByText("No sending account yet.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Add account" }).length).toBeGreaterThan(0);
  });

  it("Accounts shows a designed error state", async () => {
    setToken("tok");
    answer({ "/api/accounts": () => jsonResponse({ detail: "down" }, 500) });
    renderWithProviders(<AccountsPage />);
    expect(await screen.findByText("Couldn't load accounts.")).toBeInTheDocument();
  });

  it("Aliases shows a loading state", async () => {
    setToken("tok");
    answer({ "/api/settings": () => jsonResponse(settings), "/api/aliases": hanging });
    renderWithProviders(<AliasesPage />);
    expect(await screen.findByText("Loading aliases…")).toBeInTheDocument();
  });

  it("Aliases shows an empty state", async () => {
    setToken("tok");
    answer({ "/api/settings": () => jsonResponse(settings), "/api/aliases": () => jsonResponse([]) });
    renderWithProviders(<AliasesPage />);
    expect(await screen.findByText("No aliases yet.")).toBeInTheDocument();
  });

  it("Aliases lists the aliases with their state", async () => {
    setToken("tok");
    answer({
      "/api/settings": () => jsonResponse(settings),
      "/api/aliases": () => jsonResponse([makeAlias(), makeAlias({ sl_alias_id: 8, email: "old@sl.example", enabled: false })]),
    });
    renderWithProviders(<AliasesPage />);
    expect(await screen.findByText("work@sl.example")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Offer work@sl.example in Send as" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Offer old@sl.example in Send as" })).not.toBeChecked();
    expect(screen.getByText("Hidden")).toBeInTheDocument();
    expect(makeAccount().email).toBe("me@example.org");
  });

  it("Aliases shows a designed error state", async () => {
    setToken("tok");
    answer({ "/api/settings": () => jsonResponse(settings), "/api/aliases": () => jsonResponse({ detail: "down" }, 500) });
    renderWithProviders(<AliasesPage />);
    expect(await screen.findByText("Couldn't load aliases.")).toBeInTheDocument();
  });
});
