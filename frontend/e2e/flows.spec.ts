import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const TOKEN = "e2e-admin-token-0123456789abcdef0123456789";
const CONTROL = "http://127.0.0.1:8031/__control";

type Envelope = { mail_from: string; rcpt_tos: string[]; content: string };

async function reset(request: APIRequestContext) {
  expect((await request.post(`${CONTROL}/reset`)).ok()).toBeTruthy();
}

async function api(request: APIRequestContext, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, data?: unknown) {
  return request.fetch(path, { method, headers: { Authorization: `Bearer ${TOKEN}` }, data });
}

async function envelopes(request: APIRequestContext): Promise<Envelope[]> {
  return (await request.get(`${CONTROL}/sink`)).json();
}

// The SimpleLogin key, a local account (the default), an optional plain account on IPv6 loopback,
// and the aliases. Each spec starts from a reset, so this is the same every time.
async function setUp(request: APIRequestContext, { plain = false } = {}) {
  expect((await api(request, "PUT", "/api/secrets/sl_api_key", { value: "fake-key-123" })).ok()).toBeTruthy();
  // Undo send would hold each message for five seconds. These tests check the send itself, so they switch it off.
  expect((await api(request, "PUT", "/api/settings", { preferences: { undo_send_seconds: 0 } })).ok()).toBeTruthy();
  const local = await api(request, "POST", "/api/accounts", {
    email: "me@example.org",
    from_name: "Me",
    smtp: { host: "127.0.0.1", port: 8026, tls: "none", username: "" },
    imap: { enabled: true, host: "imap.example.net", port: 993, security: "ssl", login: "same", username: "" },
  });
  expect(local.ok()).toBeTruthy();
  if (plain) {
    const remote = await api(request, "POST", "/api/accounts", {
      email: "plain@example.org",
      from_name: "Plain",
      smtp: { host: "::1", port: 8027, tls: "none", username: "" },
      imap: { enabled: false, host: "", port: 993, security: "ssl", login: "same", username: "" },
    });
    expect(remote.ok()).toBeTruthy();
  }
  expect((await api(request, "POST", "/api/aliases/sync")).ok()).toBeTruthy();
}

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Admin token").fill(TOKEN);
  await page.getByRole("button", { name: "Sign in" }).click();
}

function composer(page: Page) {
  return page.getByRole("region", { name: "New message" });
}

async function newMessage(page: Page) {
  await page.getByRole("button", { name: "New message" }).click();
  await expect(composer(page)).toBeVisible();
}

async function addRecipient(page: Page, field: "To" | "Cc" | "Bcc", address: string) {
  // Cc and Bcc are hidden until they are asked for, so the helper asks first.
  if (field !== "To") {
    const reveal = composer(page).getByRole("button", { name: field, exact: true });
    if (await reveal.count()) await reveal.click();
  }
  const input = composer(page).getByLabel(field, { exact: true });
  await input.fill(address);
  await input.press("Enter");
}

test.beforeEach(async ({ request }) => {
  await reset(request);
});

test("1. the setup wizard completes with the key and both account tests OK", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("SimpleLogin API key").fill("fake-key-123");
  await page.getByRole("button", { name: "Save and check" }).click();
  await expect(page.getByText(/Connected as owner@sl\.example/)).toBeVisible();

  await page.getByLabel("Address this account sends from").fill("me@example.org");
  await page.getByRole("button", { name: "Review server settings" }).click();
  await page.getByRole("radio", { name: "None (plain)" }).first().click();
  await page.getByLabel("SMTP host").fill("127.0.0.1");
  await page.getByLabel("SMTP port").fill("8026");
  // The address fills in a login. This local server takes none, so the test clears it.
  await page.getByLabel("SMTP username (optional)").fill("");
  await page.getByRole("checkbox", { name: "Show replies in the Inbox" }).check();
  await page.getByLabel("IMAP host").fill("imap.example.net");

  await page.getByRole("button", { name: "Test sending" }).click();
  await expect(page.getByText(/No login was needed/)).toBeVisible();
  await page.getByRole("button", { name: "Test receiving" }).click();
  await expect(page.getByText(/INBOX has 2 messages/)).toBeVisible();

  await page.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
});

test("2. a typed address shows creating, then ready, and re-resolves when Send as changes", async ({ page, request }) => {
  await setUp(request);
  await signIn(page);
  await newMessage(page);
  await addRecipient(page, "To", "mom@x.com");
  // Aliases are listed by address, so personal@sl.example (id 8) is the default Send as.
  await expect(composer(page).getByTitle(/Ready · rev-8-/)).toBeVisible();

  await composer(page).getByRole("button", { name: /Send as/ }).click();
  await page.getByRole("option", { name: "work@sl.example" }).click();
  await expect(composer(page).getByTitle(/Ready · rev-7-/)).toBeVisible();
});

test("3. compose sends from the chosen account and the Sent list shows it sent", async ({ page, request }) => {
  await setUp(request);
  await signIn(page);
  await newMessage(page);
  await addRecipient(page, "To", "mom@x.com");
  await composer(page).getByLabel("Subject").fill("Hello");
  await composer(page).getByLabel("Message").fill("Hi there");
  await expect(composer(page).getByRole("button", { name: "Send", exact: true })).toBeEnabled();
  await composer(page).getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Sent.", { exact: true })).toBeVisible();

  const sent = await envelopes(request);
  expect(sent).toHaveLength(1);
  expect(sent[0].mail_from).toBe("me@example.org");
  expect(sent[0].rcpt_tos).toHaveLength(1);
  expect(sent[0].rcpt_tos[0]).toMatch(/@sl\.example$/);

  await page.getByRole("link", { name: "Sent", exact: true }).click();
  await expect(page.getByRole("region", { name: "Sent messages" }).getByText("Sent", { exact: true })).toBeVisible();
});

test("4. an address SimpleLogin refuses blocks Send and reaches no recipient", async ({ page, request }) => {
  await setUp(request);
  await signIn(page);
  await newMessage(page);
  await addRecipient(page, "To", "blocked@x.com");
  await expect(composer(page).getByText(/Refused: SimpleLogin returned 403/)).toBeVisible();
  await expect(composer(page).getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await expect(composer(page).getByText(/Fix blocked@x\.com to send/)).toBeVisible();
  expect(await envelopes(request)).toHaveLength(0);
});

test("5. Cc and Bcc go in one envelope, the header shows Cc and no Bcc, and Sent lists the Bcc person", async ({ page, request }) => {
  await setUp(request);
  await signIn(page);
  await newMessage(page);
  await addRecipient(page, "To", "mom@x.com");
  await addRecipient(page, "Cc", "dad@x.com");
  await addRecipient(page, "Bcc", "secret@x.com");
  await composer(page).getByLabel("Subject").fill("Family");
  await composer(page).getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Sent.", { exact: true })).toBeVisible();

  const sent = await envelopes(request);
  expect(sent).toHaveLength(1);
  expect(sent[0].rcpt_tos).toHaveLength(3);
  expect(sent[0].content).toContain("Cc:");
  expect(sent[0].content).not.toContain("Bcc:");

  await page.getByRole("link", { name: "Sent", exact: true }).click();
  await page.getByRole("region", { name: "Sent messages" }).getByRole("button").first().click();
  await expect(page.getByRole("list", { name: "Recipients" }).getByText(/Bcc: secret@x\.com/)).toBeVisible();
});

test("6. Check for mail lists the mailbox, reading marks it read, and only allowed IMAP commands are sent", async ({ page, request }) => {
  await setUp(request);
  await signIn(page);
  await page.getByRole("button", { name: "Check for mail" }).first().click();
  await expect(page.getByRole("button", { name: /Hello from Ana/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Lunch on Friday/ })).toBeVisible();

  await page.getByRole("button", { name: /Hello from Ana/ }).click();
  await expect(page.getByRole("heading", { name: "Hello from Ana" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark as unread" })).toBeVisible();

  let state = await (await request.get(`${CONTROL}/imap`)).json();
  expect(state.seen).toContain(1);

  await page.getByRole("button", { name: "Mark as unread" }).click();
  await expect(page.getByRole("button", { name: "Mark as unread" })).toHaveCount(0);
  state = await (await request.get(`${CONTROL}/imap`)).json();
  expect(state.seen).not.toContain(1);
  expect(state.uids).toEqual([1, 2]);

  const allowed = new Set(["EXAMINE INBOX", "SELECT INBOX", "UID SEARCH", "UID FETCH", "UID STORE", "LOGOUT"]);
  const verbs = (state.log as string[]).map((line) => line.split(" ").slice(0, 2).join(" "));
  for (const verb of verbs) {
    expect(allowed.has(verb) || verb === "UID SEARCH" || verb === "UID FETCH").toBeTruthy();
  }
  expect((state.log as string[]).some((line) => /EXPUNGE|MOVE|COPY|APPEND|DELETE|\\Deleted/.test(line))).toBeFalsy();
});

test("7. a reply whose In-Reply-To matches a sent message shows the Replying to line", async ({ page, request }) => {
  await setUp(request);
  await signIn(page);
  await newMessage(page);
  await addRecipient(page, "To", "mom@x.com");
  await composer(page).getByLabel("Subject").fill("Ping");
  await composer(page).getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Sent.", { exact: true })).toBeVisible();

  const sends = await (await api(request, "GET", "/api/sends")).json();
  const messageId = sends[0].message_id as string;
  expect(messageId).toMatch(/@/);
  expect((await request.post(`${CONTROL}/imap/reply`, { data: { subject: "Re: Ping", in_reply_to: messageId } })).ok()).toBeTruthy();

  await page.getByRole("link", { name: "Inbox" }).click();
  await page.getByRole("button", { name: "Check for mail" }).first().click();
  await page.getByRole("button", { name: /Re: Ping/ }).click();
  await expect(page.getByText(/Replying to: Ping/)).toBeVisible();
});

test("8. a plain SMTP account shows the amber line above Send, and its Sent entry is marked Unencrypted", async ({ page, request }) => {
  await setUp(request, { plain: true });
  await signIn(page);
  await newMessage(page);
  await composer(page).getByRole("button", { name: /From/ }).click();
  await page.getByRole("option", { name: "plain@example.org (Plain SMTP)" }).click();
  await expect(composer(page).getByText("This account sends unencrypted (plain SMTP).")).toBeVisible();

  await addRecipient(page, "To", "mom@x.com");
  await composer(page).getByLabel("Subject").fill("Plain");
  await composer(page).getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Sent.", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Sent", exact: true }).click();
  await expect(page.getByRole("region", { name: "Sent messages" }).getByText("Unencrypted", { exact: true })).toBeVisible();
});

test("setup can replace a saved key after a failed sync without adding a second mailbox", async ({ page, request }) => {
  await setUp(request);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route("**/api/aliases/sync", route => route.fulfill({ status: 403, json: { detail: "Key expired" } }));
  await signIn(page);
  await page.getByRole("heading", { name: "Inbox" }).waitFor();
  await page.goto("/#/setup");
  await page.getByRole("button", { name: "Replace API key" }).click();
  await page.getByText("Where do I find my key?").click();
  await expect(page.getByText(/Never share this key/)).toBeVisible();
  await page.unroute("**/api/aliases/sync");
  await page.getByLabel("SimpleLogin API key").fill("fake-key-123");
  await page.getByRole("button", { name: "Save and check" }).click();
  await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
  expect(await (await api(request, "GET", "/api/accounts")).json()).toHaveLength(1);
});
