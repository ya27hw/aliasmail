import { mkdirSync } from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Captures the redesigned screens (docs/design/ui-redesign-blueprint.md, step 13). Run with playwright.review.config.ts.
const TOKEN = "e2e-admin-token-0123456789abcdef0123456789";
const CONTROL = "http://127.0.0.1:8031/__control";
const OUT = process.env.REVIEW_OUT ?? "../docs/design/review/redesign-2026-10-21";

async function api(request: APIRequestContext, method: "GET" | "POST" | "PUT", path: string, data?: unknown) {
  return request.fetch(path, { method, headers: { Authorization: `Bearer ${TOKEN}` }, data });
}

async function setUp(request: APIRequestContext) {
  expect((await request.post(`${CONTROL}/reset`)).ok()).toBeTruthy();
  expect((await api(request, "PUT", "/api/secrets/sl_api_key", { value: "fake-key-123" })).ok()).toBeTruthy();
  expect((await api(request, "POST", "/api/accounts", {
    email: "me@example.org",
    from_name: "Me",
    smtp: { host: "127.0.0.1", port: 8026, tls: "none", username: "" },
    imap: { enabled: true, host: "imap.example.net", port: 993, security: "ssl", login: "same", username: "" },
  })).ok()).toBeTruthy();
  expect((await api(request, "POST", "/api/accounts", {
    email: "plain@example.org",
    from_name: "Plain",
    smtp: { host: "::1", port: 8027, tls: "none", username: "" },
    imap: { enabled: false, host: "", port: 993, security: "ssl", login: "same", username: "" },
  })).ok()).toBeTruthy();
  expect((await api(request, "POST", "/api/aliases/sync")).ok()).toBeTruthy();
}

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Admin token").fill(TOKEN);
  await page.getByRole("button", { name: "Sign in" }).click();
}

// Moves the app to a route by its hash. The heading check stops a capture from taking the previous page.
async function go(page: Page, route: string, heading?: string) {
  await page.evaluate((hash) => {
    location.hash = hash;
  }, `#/${route}`);
  if (heading) await expect(page.getByRole("heading", { name: heading, level: 2 })).toBeVisible();
}

async function noSideScroll(page: Page) {
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(fits).toBeTruthy();
}

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle");
  // Colour transitions (120 ms) finish before the frame is taken.
  await page.waitForTimeout(250);
  await noSideScroll(page);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
}

test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true });
});

for (const vp of [
  { w: 1440, h: 900 },
  { w: 800, h: 560 },
  { w: 1100, h: 750 },
  { w: 390, h: 844 },
]) {
  test(`light screens ${vp.w}`, async ({ page, request }) => {
    await page.setViewportSize({ width: vp.w, height: vp.h });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await shot(page, `login-${vp.w}`);

    await setUp(request);
    await signIn(page);

    // Inbox with mail, after a check. The first message is opened.
    await page.getByRole("button", { name: "Check for mail" }).first().click();
    await page.getByRole("button", { name: /Hello from Ana/ }).click();
    await expect(page.getByRole("heading", { name: "Hello from Ana" })).toBeVisible();
    await shot(page, `inbox-${vp.w}`);

    // Compose with a Plain SMTP account picked and one recipient ready.
    await page.getByRole("button", { name: "New message" }).click();
    const composer = page.getByRole("region", { name: "New message" });
    await composer.getByRole("button", { name: /From/ }).click();
    await page.getByRole("option", { name: "plain@example.org (Plain SMTP)" }).click();
    await composer.getByLabel("To", { exact: true }).fill("mom@x.com");
    await composer.getByLabel("To", { exact: true }).press("Enter");
    await expect(composer.getByTitle(/Ready · rev-8-/).first()).toBeVisible();
    await shot(page, `compose-${vp.w}`);
    await composer.getByRole("button", { name: "Close" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Discard", exact: true }).click();

    // A message sent through the app, then shown in Sent.
    await page.getByRole("button", { name: "New message" }).click();
    const sending = page.getByRole("region", { name: "New message" });
    await sending.getByLabel("To", { exact: true }).fill("mom@x.com");
    await sending.getByLabel("To", { exact: true }).press("Enter");
    await sending.getByLabel("Subject").fill("Sunday lunch");
    await sending.getByLabel("Message").fill("Are you free this Sunday? Lunch at one.");
    await sending.getByRole("button", { name: "Send", exact: true }).click();
    // The undo window (5 seconds by default) comes first, so this waits longer than the usual five seconds.
    await expect(page.getByText("Sent.", { exact: true })).toBeVisible({ timeout: 15_000 });
    await go(page, "sent", "Sent");
    await page.getByRole("region", { name: "Sent messages" }).getByRole("button").first().click();
    if (vp.w < 768) {
      await expect(page.getByRole("button", { name: "Back to Sent" })).toBeVisible();
    } else {
      await expect(page.getByRole("heading", { name: "Sunday lunch" })).toBeVisible();
    }
    await shot(page, `sent-${vp.w}`);

    await go(page, "not-sent", "Not sent");
    await shot(page, `not-sent-${vp.w}`);
    await go(page, "accounts", "Accounts");
    await shot(page, `accounts-${vp.w}`);
    await go(page, "simplelogin", "Aliases");
    await shot(page, `simplelogin-${vp.w}`);

    if (vp.w === 390) {
      await go(page, "inbox", "Inbox");
      await page.getByRole("button", { name: "Open navigation" }).click();
      await expect(page.getByRole("dialog", { name: "Navigation" })).toBeVisible();
      await shot(page, "drawer-390");
    }

    // Tablet width: two panes and the drawer navigation still fit without side scroll.
    await page.setViewportSize({ width: 768, height: 1024 });
    for (const [route, heading] of [
      ["inbox", "Inbox"],
      ["sent", "Sent"],
      ["accounts", "Accounts"],
      ["simplelogin", "Aliases"],
    ] as const) {
      await go(page, route, heading);
      await noSideScroll(page);
    }
  });
}

test("dark screens", async ({ page, request }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await setUp(request);
  await signIn(page);

  await page.getByRole("button", { name: "Check for mail" }).first().click();
  await page.getByRole("button", { name: /Hello from Ana/ }).click();
  await expect(page.getByRole("heading", { name: "Hello from Ana" })).toBeVisible();
  await shot(page, "inbox-dark-1440");

  await page.getByRole("button", { name: "New message" }).click();
  const composer = page.getByRole("region", { name: "New message" });
  await composer.getByLabel("To", { exact: true }).fill("mom@x.com");
  await composer.getByLabel("To", { exact: true }).press("Enter");
  await expect(composer.getByTitle(/Ready · rev-8-/).first()).toBeVisible();
  await shot(page, "compose-dark-1440");
  await composer.getByRole("button", { name: "Close" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Discard", exact: true }).click();

  await go(page, "accounts", "Accounts");
  await shot(page, "accounts-dark-1440");

  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, "inbox", "Inbox");
  await shot(page, "inbox-dark-390");
});

test("setup wizard", async ({ page, request }) => {
  expect((await request.post(`${CONTROL}/reset`)).ok()).toBeTruthy();
  for (const vp of [
    { w: 1440, h: 900 },
    { w: 800, h: 560 },
    { w: 1100, h: 750 },
    { w: 390, h: 844 },
  ]) {
    await page.setViewportSize({ width: vp.w, height: vp.h });
    await signIn(page);
    await expect(page.getByRole("heading", { name: "Set up AliasMail" })).toBeVisible();
    await shot(page, `setup-${vp.w}`);
    await page.evaluate(() => sessionStorage.clear());
    await page.goto("/");
  }
});

test("desktop compose and alias creation menu with fake desktop commands", async ({ page, request }) => {
  await setUp(request);
  await signIn(page);
  await page.evaluate(() => {
    Object.assign(window, { __TAURI_INTERNALS__: { invoke: async (cmd: string) => {
      if (cmd === "storage_usage") return { database_bytes: 24576, messages: 0, drafts: 0 };
      if (cmd === "get_aliases") return [{ sl_alias_id: 7, email: "studio@example.org", enabled: true }, { sl_alias_id: 8, email: "design@example.org", enabled: true }];
      if (cmd === "alias_suggestions") return [{ sl_alias_id: 8, email: "design@example.org", enabled: true, last_account_id: 2, reason: "to_recipient" }];
      if (cmd === "get_accounts") return [1, 2].map(id => ({ id, email: id === 1 ? "me@example.org" : "work@example.org", is_default: id === 1, smtp: { tls: "ssl" }, imap: { enabled: false } }));
      if (cmd === "resolve_recipient") return { address: "alex@example.org", reverse_alias_address: "reply@example.org", reused: false };
      if (cmd === "get_settings") return { sl_api_key_set: true, default_account_id: 1 };
      return [];
    } } });
  });
  await page.setViewportSize({ width: 1100, height: 750 });
  await page.getByRole("button", { name: "New message" }).click();
  const composer = page.getByRole("region", { name: "New message" });
  await expect(composer.getByRole("button", { name: "Save draft" })).toBeEnabled();
  await composer.getByLabel("To", { exact: true }).fill("alex@example.org");
  await composer.getByLabel("To", { exact: true }).press("Enter");
  await composer.getByLabel("Subject", { exact: true }).fill("Notes from the design review");
  await composer.getByRole("textbox", { name: "Message", exact: true }).fill("Hi Alex,\nCan we meet on Thursday to go over the sketches?");
  await expect(composer.getByText(/Using the last alias and account/)).toBeVisible();
  await expect(composer.getByRole("button", { name: /Send as.*design@example.org/ })).toBeVisible();
  await expect(composer.getByRole("button", { name: /From.*work@example.org/ })).toBeVisible();
  await shot(page, "desktop-writing");
  await composer.getByRole("button", { name: /Send as/ }).click();
  await shot(page, "desktop-picker");
  await page.getByRole("option", { name: "New alias" }).click();
  await expect(page.getByLabel("Note for the new alias")).toBeFocused();
  await shot(page, "desktop-alias");
  await composer.getByRole("button", { name: "Cancel new alias" }).click();
  await page.setViewportSize({ width: 800, height: 560 });
  await composer.getByText("Formatting", { exact: true }).click();
  await shot(page, "desktop-format");
});

test("Settings menus stay inside the visible panel", async ({ page, request }) => {
  await setUp(request);
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
  await go(page, "settings", "Settings");
  await page.getByRole("button", { name: "Dismiss", exact: true }).first().click({ timeout: 1500 }).catch(() => {});
  for (const [width, height] of [[1100, 750], [800, 560], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    for (const category of ["Appearance", "Inbox", "Composing", "Privacy", "Keyboard", "Signatures", "Data"]) {
      if (width < 640) await page.getByLabel("Settings category").selectOption({ label: category });
      else await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: category, exact: true }).click();
      const panel = page.locator("[data-settings-scroll]");
      await expect(page.locator("[data-settings-section]")).toBeVisible();
      expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth), category + width).toBeLessThanOrEqual(1);
      const menus = panel.locator('button[aria-haspopup="listbox"]');
      for (let i = 0; i < await menus.count(); i++) {
        const trigger = menus.nth(i);
        await trigger.evaluate((el) => el.scrollIntoView({ block: "end" }));
        await trigger.click();
        const menu = page.getByRole("listbox");
        await expect(menu).toBeVisible();
        await expect.poll(() => menu.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const box = el.closest("[data-settings-scroll]")!.getBoundingClientRect();
          return r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.left >= box.left - 1 && r.right <= box.right + 1 && r.height > 35;
        })).toBe(true);
        if (category === "Inbox" && i === 0) await shot(page, `settings-menu-${width}`);
        await page.keyboard.press("Escape");
      }
      if (category === "Inbox") {
        await panel.evaluate((el) => { el.scrollTop = 0; });
        await shot(page, `settings-${width}`);
      }
    }
  }
});

test("quick setup checks a recognized mailbox and recovers from a rejected password", async ({ page, request }) => {
  await request.post(`${CONTROL}/reset`);
  await signIn(page);
  await page.getByLabel("SimpleLogin API key").fill("fake-key-123");
  await page.getByRole("button", { name: "Save and check" }).click();
  await page.getByLabel("Address this account sends from").fill("example-user@gmail.com");
  await expect(page.getByText("Gmail settings found")).toBeVisible();
  await page.setViewportSize({ width: 1100, height: 750 });
  await expect(page.getByRole("button", { name: "Connect mailbox" })).toBeInViewport({ ratio: 1 });
  await shot(page, "quick-setup");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "quick-phone");
  let attempts = 0;
  let created = 0;
  let checkedInbox = false;
  await page.route("**/api/accounts**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === "GET") return route.fulfill({ json: [] });
    if (path.endsWith("/test/smtp")) return route.fulfill({ json: { ok: ++attempts > 1, detail: "Test connection" } });
    if (path.endsWith("/test/imap")) {
      checkedInbox = true;
      return route.fulfill({ json: { ok: true, detail: "Test connection" } });
    }
    if (req.method() === "POST") created++;
    expect(req.postDataJSON().smtp.host).toBe("smtp.gmail.com");
    return route.fulfill({ json: { ...req.postDataJSON(), id: 77 } });
  });
  await page.route("**/api/secrets/account_*", route => route.fulfill({ json: {} }));
  await page.getByLabel("Mailbox or app password").fill("dummy-password");
  await page.getByRole("button", { name: "Connect mailbox" }).click();
  await expect(page.getByText(/Could not connect for sending/)).toBeVisible();
  await page.getByLabel("Mailbox or app password").fill("another-dummy-password");
  await page.getByRole("button", { name: "Connect mailbox" }).click();
  await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
  expect(created).toBe(1);
  expect(checkedInbox).toBe(true);
});
