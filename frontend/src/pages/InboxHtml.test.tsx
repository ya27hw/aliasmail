import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { ComposeProvider } from "../app/compose";
import { DEFAULT_PREFERENCES } from "../lib/preferences";
import { jsonResponse, makeAccount, mockFetch, renderWithProviders } from "../test/helpers";
import { InboxPage } from "./InboxPage";

const row = {
  id: 9,
  account_id: 1,
  account_email: "me@example.org",
  from_name: "Ana",
  from_address: "ana@example.org",
  subject: "Newsletter",
  snippet: "Hello there",
  date: "2026-10-12T09:00:00+00:00",
  received_at: "2026-10-12T09:00:00+00:00",
  seen: true,
  replying_to: null,
};

const htmlBody =
  '<p>Hello <a href="https://news.example.org/offer">the offer</a></p><img src="https://tracker.example.net/open.gif" alt="logo"><script>steal()</script>';

function mockInbox(preferences = DEFAULT_PREFERENCES) {
  return mockFetch((call) => {
    const path = call.url.split("?")[0];
    if (path === "/api/accounts") {
      return jsonResponse([
        makeAccount({ imap: { enabled: true, host: "imap.example.net", port: 993, security: "ssl", login: "same", username: "" } }),
      ]);
    }
    if (path === "/api/aliases") return jsonResponse([]);
    if (path === "/api/settings") {
      return jsonResponse({ sl_base_url: "https://app.simplelogin.io", sl_api_key_set: true, default_account_id: 1, preferences });
    }
    if (path === "/api/inbox/check") return jsonResponse([]);
    if (path === "/api/inbox") return jsonResponse([row]);
    if (path === "/api/inbox/9") {
      return jsonResponse({ ...row, to_header: "me@example.org", body_text: "Hello the offer", body_html: htmlBody });
    }
    return jsonResponse({ detail: "not mocked" }, 500);
  });
}

describe("Reading a received HTML message", () => {
  it("shows it in a locked frame with pictures blocked, and loads them for this message on request", async () => {
    setToken("tok");
    mockInbox();
    renderWithProviders(
      <ComposeProvider>
        <InboxPage />
      </ComposeProvider>,
    );
    fireEvent.click(await screen.findByText("Newsletter"));
    const frame = await screen.findByTitle("Message: Newsletter");
    expect(frame).toHaveAttribute("sandbox", "allow-same-origin");
    expect(frame.getAttribute("srcdoc")).toContain("the offer");
    expect(frame.getAttribute("srcdoc")).not.toContain("<script");
    expect(frame.getAttribute("srcdoc")).not.toContain("tracker.example.net");
    expect(screen.getByText(/Some pictures were blocked/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load pictures" }));
    await waitFor(() => expect(screen.getByTitle("Message: Newsletter").getAttribute("srcdoc")).toContain("tracker.example.net"));
    expect(screen.queryByText(/Some pictures were blocked/)).not.toBeInTheDocument();
  });

  it("loads the pictures at once when the settings allow them", async () => {
    setToken("tok");
    mockInbox({ ...DEFAULT_PREFERENCES, load_remote_images: true });
    renderWithProviders(
      <ComposeProvider>
        <InboxPage />
      </ComposeProvider>,
    );
    fireEvent.click(await screen.findByText("Newsletter"));
    const frame = await screen.findByTitle("Message: Newsletter");
    expect(frame.getAttribute("srcdoc")).toContain("tracker.example.net");
    expect(screen.queryByText(/Some pictures were blocked/)).not.toBeInTheDocument();
  });
});
