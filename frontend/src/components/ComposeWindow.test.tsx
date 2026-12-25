import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setToken } from "../api/client";
import { makeAccount, makeAlias, jsonResponse, mockFetch, renderWithProviders } from "../test/helpers";
import { ComposeWindow } from "./ComposeWindow";

afterEach(() => {
  vi.unstubAllGlobals();
});

function routes(options: { accounts?: unknown[]; aliases?: unknown[]; sends?: unknown[]; resolve?: (call: { body: unknown }) => Response | Promise<Response> } = {}) {
  return mockFetch((call) => {
    if (call.url === "/api/accounts") return jsonResponse(options.accounts ?? [makeAccount()]);
    if (call.url === "/api/aliases") return jsonResponse(options.aliases ?? [makeAlias()]);
    if (call.url.split("?")[0] === "/api/sends") return jsonResponse(options.sends ?? []);
    if (call.url === "/api/recipients/resolve") {
      if (options.resolve) return options.resolve(call);
      const address = String((call.body as { address: string }).address);
      return jsonResponse({ address, reverse_alias_address: "re@sl.example", reused: false });
    }
    return jsonResponse({ detail: "not mocked" }, 500);
  });
}

function open(props: { subject?: string } = {}) {
  setToken("tok");
  return renderWithProviders(<ComposeWindow prefill={{ subject: props.subject ?? "" }} onClose={() => undefined} />);
}

describe("ComposeWindow", () => {
  it("keeps Send disabled while a recipient is still creating", async () => {
    routes({ resolve: () => new Promise<Response>(() => undefined) });
    open({ subject: "Hello" });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("To"), "mom@x.com{Enter}");
    expect(await screen.findByText("Creating…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("enables Send once every recipient is ready", async () => {
    routes();
    open({ subject: "Hello" });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("To"), "mom@x.com{Enter}");
    expect(await screen.findByTitle(/Ready · re@sl\.example/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
  });

  it("asks Send without a subject? when the subject is empty", async () => {
    routes();
    open();
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("To"), "mom@x.com{Enter}");
    await screen.findByTitle(/Ready · re@sl\.example/);
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("dialog", { name: "Send without a subject?" })).toBeInTheDocument();
  });

  it("starts Send as on the alias of the last send", async () => {
    routes({
      aliases: [makeAlias({ sl_alias_id: 1, email: "first@sl.example" }), makeAlias({ sl_alias_id: 2, email: "last@sl.example" })],
      sends: [{ id: 9, sl_alias_id: 2 }],
    });
    open();
    expect(await screen.findByText("last@sl.example")).toBeInTheDocument();
    expect(screen.queryByText("first@sl.example")).not.toBeInTheDocument();
  });

  it("starts Send as on the first alias when nothing was sent", async () => {
    routes({
      aliases: [makeAlias({ sl_alias_id: 1, email: "first@sl.example" }), makeAlias({ sl_alias_id: 2, email: "second@sl.example" })],
    });
    open();
    expect(await screen.findByText("first@sl.example")).toBeInTheDocument();
  });

  it("shows the plain SMTP line for a plain account", async () => {
    routes({ accounts: [makeAccount({ smtp: { host: "smtp.example.net", port: 25, tls: "none", username: "" } })] });
    open({ subject: "Hello" });
    expect(await screen.findByText("This account sends unencrypted (plain SMTP).")).toBeInTheDocument();
  });

  it("keeps the name typed as Name <address>", async () => {
    routes();
    open({ subject: "Hello" });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("To"), "Mom <mom@x.com>{Enter}");
    const list = await screen.findByRole("list", { name: "To recipients" });
    expect(within(list).getByText("Mom <mom@x.com>")).toBeInTheDocument();
  });

  it("resolves every recipient again when Send as changes", async () => {
    const { calls } = routes({
      aliases: [makeAlias(), makeAlias({ sl_alias_id: 8, email: "other@sl.example" })],
    });
    open({ subject: "Hello" });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("To"), "mom@x.com{Enter}");
    await screen.findByTitle(/Ready · re@sl\.example/);
    await user.click(screen.getByRole("button", { name: /Send as/ }));
    await user.click(await screen.findByRole("option", { name: "other@sl.example" }));
    await waitFor(() => {
      const resolves = calls.filter((call) => call.url === "/api/recipients/resolve");
      expect(resolves.map((call) => (call.body as { sl_alias_id: number }).sl_alias_id)).toEqual([7, 8]);
    });
  });
});
