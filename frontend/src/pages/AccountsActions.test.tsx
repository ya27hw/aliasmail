import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { jsonResponse, makeAccount, mockFetch, renderWithProviders } from "../test/helpers";
import { AccountsPage } from "./AccountsPage";

describe("Accounts actions", () => {
  it("runs only the sending test when Test sending is pressed", async () => {
    setToken("tok");
    const { calls } = mockFetch((call) => {
      const path = call.url.split("?")[0];
      if (path === "/api/accounts") return jsonResponse([makeAccount({ id: 1 })]);
      if (path === "/api/devices") return jsonResponse([]);
      if (path === "/api/accounts/1/test/smtp") return jsonResponse({ ok: true, detail: "Connected.", warning: "" });
      return jsonResponse({ detail: "not mocked" }, 500);
    });
    renderWithProviders(<AccountsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Test sending" }));
    await waitFor(() => expect(calls.some((call) => call.url === "/api/accounts/1/test/smtp")).toBe(true));
    const tests = calls.filter((call) => call.url.includes("/test/"));
    expect(tests).toEqual([expect.objectContaining({ method: "POST", url: "/api/accounts/1/test/smtp" })]);
  });

  it("offers Turn on receiving when IMAP is off, and opens the form with receiving on", async () => {
    setToken("tok");
    mockFetch((call) => {
      const path = call.url.split("?")[0];
      if (path === "/api/accounts") return jsonResponse([makeAccount({ id: 1 })]);
      if (path === "/api/devices") return jsonResponse([]);
      return jsonResponse({ detail: "not mocked" }, 500);
    });
    renderWithProviders(<AccountsPage />);
    const user = userEvent.setup();
    const turnOn = await screen.findByRole("button", { name: "Turn on receiving" });
    expect(screen.queryByRole("button", { name: "Test receiving" })).not.toBeInTheDocument();
    await user.click(turnOn);
    expect(await screen.findByRole("checkbox", { name: "Show replies in the Inbox" })).toBeChecked();
  });
});
