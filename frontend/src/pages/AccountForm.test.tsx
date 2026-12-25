import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { jsonResponse, makeAccount, mockFetch, renderWithProviders } from "../test/helpers";
import { AccountForm } from "./AccountForm";

describe("AccountForm", () => {
  it("disables the IMAP username and password while Same as sending is chosen", async () => {
    mockFetch(() => jsonResponse({}));
    renderWithProviders(<AccountForm onSaved={() => undefined} />);
    const user = userEvent.setup();
    expect(screen.getByLabelText("IMAP username")).toBeDisabled();
    expect(screen.getByLabelText("IMAP password")).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: "Its own" }));
    expect(screen.getByLabelText("IMAP username")).toBeEnabled();
    expect(screen.getByLabelText("IMAP password")).toBeEnabled();
  });

  it("asks for the SMTP password again when none is stored", () => {
    mockFetch(() => jsonResponse({}));
    renderWithProviders(<AccountForm account={makeAccount({ smtp_password_set: false })} onSaved={() => undefined} />);
    expect(screen.getByText("Not stored. Type it again to send and test.")).toBeInTheDocument();
  });

  it("warns when the sending method is plain SMTP", async () => {
    mockFetch(() => jsonResponse({}));
    renderWithProviders(<AccountForm onSaved={() => undefined} />);
    const user = userEvent.setup();
    const sending = screen.getByRole("radiogroup", { name: "Sending method" });
    await user.click(within(sending).getByRole("radio", { name: "None (plain)" }));
    expect(
      screen.getByText("Plain SMTP: the login and the mail travel unencrypted to this host."),
    ).toBeInTheDocument();
  });

  it("warns for plain IMAP when the receiving security is None", async () => {
    mockFetch(() => jsonResponse({}));
    renderWithProviders(<AccountForm onSaved={() => undefined} />);
    const user = userEvent.setup();
    const receiving = screen.getByRole("radiogroup", { name: "Receiving security" });
    await user.click(within(receiving).getByRole("radio", { name: "None (plain)" }));
    expect(
      screen.getByText("Plain IMAP: the login and the mail travel unencrypted to this host."),
    ).toBeInTheDocument();
  });

  it("fills the port for the chosen method", async () => {
    mockFetch(() => jsonResponse({}));
    renderWithProviders(<AccountForm onSaved={() => undefined} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("radio", { name: "SSL/TLS (465)" }));
    expect(screen.getByLabelText("SMTP port")).toHaveValue("465");
  });

  it("fills the servers from the address, the IMAP ones included", async () => {
    mockFetch(() => jsonResponse({}));
    renderWithProviders(<AccountForm onSaved={() => undefined} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Address this account sends from"), "me@disroot.org");
    expect(screen.getByLabelText("SMTP host")).toHaveValue("disroot.org");
    expect(screen.getByLabelText("SMTP port")).toHaveValue("587");
    expect(screen.getByLabelText("SMTP username (optional)")).toHaveValue("me@disroot.org");
    expect(screen.getByText("Filled in from this address. Check the servers below.")).toBeInTheDocument();
    expect(screen.getByLabelText("IMAP host")).toHaveValue("disroot.org");
    expect(screen.getByLabelText("IMAP port")).toHaveValue("993");
  });

  it("does not overwrite a server the user typed in by hand", async () => {
    mockFetch(() => jsonResponse({}));
    renderWithProviders(<AccountForm onSaved={() => undefined} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("SMTP host"), "mail.custom.example");
    await user.type(screen.getByLabelText("Address this account sends from"), "me@disroot.org");
    expect(screen.getByLabelText("SMTP host")).toHaveValue("mail.custom.example");
  });

  it("leaves an existing account's servers alone when its address changes", async () => {
    mockFetch(() => jsonResponse({}));
    renderWithProviders(<AccountForm account={makeAccount()} onSaved={() => undefined} />);
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText("Address this account sends from"));
    await user.type(screen.getByLabelText("Address this account sends from"), "me@disroot.org");
    expect(screen.getByLabelText("SMTP host")).toHaveValue("smtp.example.net");
  });

  it("starts with receiving on for a new account", () => {
    mockFetch(() => jsonResponse({}));
    renderWithProviders(<AccountForm onSaved={() => undefined} />);
    expect(screen.getByRole("checkbox", { name: "Show replies in the Inbox" })).toBeChecked();
  });

  it("fills the IMAP servers from the address when receiving is turned on for an account that had none", () => {
    mockFetch(() => jsonResponse({}));
    renderWithProviders(<AccountForm account={makeAccount()} startWithReceiving onSaved={() => undefined} />);
    expect(screen.getByLabelText("IMAP host")).toHaveValue("imap.example.org");
  });

  it("starts with receiving off for an existing account, unless asked to turn it on", () => {
    mockFetch(() => jsonResponse({}));
    const { unmount } = renderWithProviders(<AccountForm account={makeAccount()} onSaved={() => undefined} />);
    expect(screen.getByRole("checkbox", { name: "Show replies in the Inbox" })).not.toBeChecked();
    unmount();
    renderWithProviders(<AccountForm account={makeAccount()} startWithReceiving onSaved={() => undefined} />);
    expect(screen.getByRole("checkbox", { name: "Show replies in the Inbox" })).toBeChecked();
  });

  it("fills the servers and the sign-in name for a provider chosen from the list", async () => {
    mockFetch(() => jsonResponse({}));
    renderWithProviders(<AccountForm onSaved={() => undefined} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Provider/ }));
    await user.click(screen.getByRole("option", { name: "Yandex Mail" }));
    await user.type(screen.getByLabelText("Address this account sends from"), "jane@yandex.com");
    expect(screen.getByLabelText("SMTP host")).toHaveValue("smtp.yandex.com");
    expect(screen.getByLabelText("SMTP port")).toHaveValue("465");
    expect(screen.getByLabelText("SMTP username (optional)")).toHaveValue("jane");
    expect(screen.getByLabelText("IMAP host")).toHaveValue("imap.yandex.com");
    expect(screen.getByText(/Yandex signs in with the part before the @/)).toBeInTheDocument();
  });

  it("shows the provider that an address uses in the picker", async () => {
    mockFetch(() => jsonResponse({}));
    renderWithProviders(<AccountForm onSaved={() => undefined} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Address this account sends from"), "me@gmx.com");
    expect(screen.getByRole("button", { name: /Provider/ })).toHaveTextContent("GMX");
    expect(screen.getByLabelText("SMTP host")).toHaveValue("mail.gmx.com");
  });

  it("keeps the stored password when editing with the password left blank", async () => {
    const { calls } = mockFetch((call) => (call.method === "PATCH" ? jsonResponse(makeAccount()) : jsonResponse({})));
    renderWithProviders(<AccountForm account={makeAccount()} onSaved={() => undefined} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Save account" }));
    await screen.findAllByRole("button", { name: "Save account" });
    expect(calls.some((call) => call.url.endsWith("/secrets/account_1_smtp_password"))).toBe(false);
    expect(calls.some((call) => call.method === "PATCH" && call.url === "/api/accounts/1")).toBe(true);
  });
});
