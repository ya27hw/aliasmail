import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { setToken } from "../api/client";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { jsonResponse, makeAccount, makeAlias, mockFetch, renderWithProviders, type Call } from "../test/helpers";
import { ComposeWindow } from "./ComposeWindow";

// The browser's answers for a compose window. The undo window is off, so a send goes out at once.
function routes(calls: Call[]) {
  return mockFetch((call) => {
    calls.push(call);
    const path = call.url.split("?")[0];
    if (path === "/api/accounts") return jsonResponse([makeAccount({ id: 1, email: "me@example.org", is_default: true })]);
    if (path === "/api/aliases") return jsonResponse([makeAlias()]);
    if (path === "/api/sends") return jsonResponse([]);
    if (path === "/api/settings") {
      return jsonResponse({
        sl_base_url: "https://app.simplelogin.io",
        sl_api_key_set: true,
        default_account_id: 1,
        preferences: { ...DEFAULT_PREFERENCES, undo_send_seconds: 0, confirm_send: false },
      });
    }
    if (path === "/api/recipients/resolve") {
      return jsonResponse({ address: "mom@x.com", reverse_alias_address: "rev-1@sl.example", reused: false });
    }
    if (path === "/api/send") return jsonResponse({ send_id: 1, status: "sent", recipients: [], insecure: false });
    return jsonResponse({ detail: "not mocked" }, 500);
  });
}

// The body the browser sent, read from the send request.
function sentBody(calls: Call[]): Record<string, unknown> {
  const send = calls.find((call) => call.url.split("?")[0] === "/api/send");
  return (send?.body ?? {}) as Record<string, unknown>;
}

describe("sending from the compose window", () => {
  it("sends the text and the HTML of a formatted message", async () => {
    setToken("tok");
    const calls: Call[] = [];
    routes(calls);
    renderWithProviders(
      <ComposeWindow
        prefill={{ restored: true, accountId: 1, aliasId: 7, subject: "Hello", bodyHtml: "<p><strong>Hi</strong> there</p>" }}
        onClose={() => undefined}
      />,
    );
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("To"), "mom@x.com{Enter}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(calls.some((call) => call.url.split("?")[0] === "/api/send")).toBe(true));
    expect(sentBody(calls)).toMatchObject({ body: "Hi there", body_html: "<p><strong>Hi</strong> there</p>" });
  });

  it("sends plain text, with no HTML part, when nothing in the message is formatted", async () => {
    setToken("tok");
    const calls: Call[] = [];
    routes(calls);
    renderWithProviders(
      <ComposeWindow prefill={{ restored: true, accountId: 1, aliasId: 7, subject: "Hello", body: "Just words" }} onClose={() => undefined} />,
    );
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("To"), "mom@x.com{Enter}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(calls.some((call) => call.url.split("?")[0] === "/api/send")).toBe(true));
    expect(sentBody(calls).body).toBe("Just words");
    expect(sentBody(calls)).not.toHaveProperty("body_html");
  });
});

describe("leaving the compose window", () => {
  it("asks what to do with a message that has words in it, and discards it on request", async () => {
    setToken("tok");
    routes([]);
    const onClose = vi.fn();
    renderWithProviders(<ComposeWindow prefill={{ subject: "Draft" }} onClose={onClose} />);
    await screen.findByRole("textbox", { name: "Message" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    const dialog = await screen.findByRole("dialog", { name: "Leave this message?" });
    expect(dialog).toHaveTextContent("This message is not saved.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes an empty window without asking", async () => {
    setToken("tok");
    routes([]);
    const onClose = vi.fn();
    renderWithProviders(<ComposeWindow prefill={{}} onClose={onClose} />);
    await screen.findByRole("textbox", { name: "Message" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Leave this message?" })).toBeNull();
  });
});

describe("the Cc and Bcc fields", () => {
  it("are hidden until they are asked for", async () => {
    setToken("tok");
    routes([]);
    renderWithProviders(<ComposeWindow prefill={{}} onClose={() => undefined} />);
    await screen.findByRole("textbox", { name: "Message" });
    expect(screen.queryByLabelText("Cc")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cc" }));
    expect(await screen.findByLabelText("Cc")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cc" })).toBeNull();
  });
});
