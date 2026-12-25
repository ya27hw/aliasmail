import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { jsonResponse, makeAccount, mockFetch, renderWithProviders } from "../test/helpers";
import { InboxPage } from "./InboxPage";
import { SentPage, NotSentPage } from "./SendsPage";

function withAccounts(extra: (url: string) => Response | Promise<Response> | undefined) {
  return mockFetch((call) => {
    const special = extra(call.url.split("?")[0]);
    if (special) return special;
    if (call.url === "/api/accounts") return jsonResponse([]);
    return jsonResponse({ detail: "not mocked" }, 500);
  });
}

describe("InboxPage", () => {
  it("shows a loading state while mail is fetched", async () => {
    setToken("tok");
    withAccounts((url) => (url === "/api/inbox" ? new Promise<Response>(() => undefined) : undefined));
    renderWithProviders(<InboxPage />);
    expect(await screen.findByText("Loading mail…")).toBeInTheDocument();
  });

  it("shows the empty state with a way to check for mail", async () => {
    setToken("tok");
    const receiving = makeAccount({ imap: { enabled: true, host: "imap.example.net", port: 993, security: "ssl", login: "same", username: "" } });
    withAccounts((url) => {
      if (url === "/api/accounts") return jsonResponse([receiving]);
      return url === "/api/inbox" ? jsonResponse([]) : undefined;
    });
    renderWithProviders(<InboxPage />);
    expect(await screen.findByText("No mail yet. Replies to what you send appear here.")).toBeInTheDocument();
    const checkButtons = screen.getAllByRole("button", { name: "Check for mail" });
    expect(checkButtons.length).toBeGreaterThan(0);
    checkButtons.forEach((button) => expect(button).toBeEnabled());
  });

  it("says receiving is off and points to Accounts when no account receives", async () => {
    setToken("tok");
    withAccounts((url) => {
      if (url === "/api/accounts") return jsonResponse([makeAccount()]);
      return url === "/api/inbox" ? jsonResponse([]) : undefined;
    });
    renderWithProviders(<InboxPage />);
    expect(await screen.findByText("No replies yet.")).toBeInTheDocument();
    expect(screen.getAllByText(/Receiving is off, so replies/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Check for mail" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Open Accounts" }).length).toBeGreaterThan(0);
  });

  it("shows a designed error state when the Inbox cannot load", async () => {
    setToken("tok");
    withAccounts((url) => (url === "/api/inbox" ? jsonResponse({ detail: "Server is down." }, 500) : undefined));
    renderWithProviders(<InboxPage />);
    expect(await screen.findByText("Couldn't load your Inbox.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("Sent and Not sent", () => {
  it("shows the Sent empty state", async () => {
    setToken("tok");
    withAccounts((url) => (url === "/api/sends" ? jsonResponse([]) : undefined));
    renderWithProviders(<SentPage />);
    expect(await screen.findByText("Nothing has been sent yet.")).toBeInTheDocument();
  });

  it("shows the Not sent empty state", async () => {
    setToken("tok");
    withAccounts((url) => (url === "/api/sends" ? jsonResponse([]) : undefined));
    renderWithProviders(<NotSentPage />);
    expect(await screen.findByText("No failed sends. Nothing waits here.")).toBeInTheDocument();
  });

  it("shows a designed error state when Sent cannot load", async () => {
    setToken("tok");
    withAccounts((url) => (url === "/api/sends" ? jsonResponse({ detail: "boom" }, 500) : undefined));
    renderWithProviders(<SentPage />);
    expect(await screen.findByText("Couldn't load Sent.")).toBeInTheDocument();
  });
});
