import { expect, test, type Page } from "@playwright/test";

const tiny = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const destination = "https://news.example.org/details?a=1&b=2";
const html = `<table width="760" style="width:760px"><tr><td>
  <a href="https://news.example.org/details?a=1&amp;b=2"><strong>See details</strong></a>
  <a href="javascript:void(0)">Inactive</a>
  <a href="mailto:studio@example.org?bcc=someone@example.net">Write to studio</a>
  <a href="//news.example.org/logo"><img width="720" alt="Logo" src="//images.example.org/logo.png"></a>
  <img alt="Inline" src="data:image/png;base64,${tiny}">
  <img alt="Responsive" srcset="https://images.example.org/small.png 1x, https://images.example.org/big.png 2x">
  </td></tr></table>${"<p>A long newsletter.</p>".repeat(85)}<p>Last paragraph</p>`;

async function mailbox(page: Page, desktop = true) {
  const pictures: string[] = [];
  await page.route("https://images.example.org/**", async route => {
    pictures.push(route.request().url());
    await route.fulfill({ contentType: "image/png", body: Buffer.from(tiny, "base64") });
  });
  const rows = Array.from({ length: 40 }, (_, id) => ({
    id: id + 1, from_name: "Sam", from_address: "sam@example.org", account_id: 1, account_email: "me@example.org",
    folder: "INBOX", category: "primary", subject: id === 0 ? "December issue" : id === 1 ? "Plain letter" : "Issue " + (id + 1),
    snippet: "Studio", seen: true, date: "2026-12-12T10:00:00Z", received_at: "2026-12-12T10:00:00Z",
    to_header: "me@example.org", body_text: "Visit " + destination + ".", body_html: id === 1 ? "" : id === 3 ? html + '<img src="cid:sketch" alt="Sketch">' : html,
  }));
  const settings = { sl_api_key_set: true, preferences: { check_on_open: false, check_every_minutes: 0 } };
  const accounts = [{ id: 1, email: "me@example.org", is_default: true, imap: { enabled: true }, smtp: { tls: "ssl" } }];
  if (desktop) {
    await page.addInitScript(({ rows, settings, accounts, tiny }) => {
      Object.assign(window, { __TAURI_INTERNALS__: { invoke: async (cmd: string, args: { id: number; url: string }) => {
        if (cmd === "get_settings") return settings;
        if (cmd === "get_accounts") return accounts;
        if (cmd === "get_aliases") return [{ sl_alias_id: 7, email: "work@example.org", enabled: true }];
        if (cmd === "get_inbox") return rows;
        if (cmd === "get_message") return rows[args.id - 1];
        if (cmd === "restore_inline_images") return rows[args.id - 1].body_html.replace("cid:sketch", "data:image/png;base64," + tiny);
        if (cmd === "open_mail_link") { document.title = args.url; return; }
        if (cmd === "storage_usage") return { drafts: 0, database_bytes: 100, messages: rows.length };
        return [];
      } } });
    }, { rows, settings, accounts, tiny });
  } else {
    await page.route("**/api/**", route => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({ json: path === "/api/settings" ? settings : path === "/api/accounts" ? accounts :
        path === "/api/inbox" ? rows : path === "/api/inbox/1" ? rows[0] : [] });
    });
  }
  await page.goto("/");
  await page.getByText("December issue", { exact: true }).click();
  await expect(page.frameLocator("iframe").getByText("See details")).toBeVisible();
  return pictures;
}

test("pictures need per-message consent, inline pictures display and linked images work", async ({ page }) => {
  const requests = await mailbox(page);
  const frame = page.frameLocator("iframe");
  const decoded = (name: string) => frame.locator('img[alt="' + name + '"]').evaluate(img => (img as HTMLImageElement).naturalWidth);
  await expect.poll(() => decoded("Inline")).toBe(1);
  expect(requests).toEqual([]);
  await page.getByRole("button", { name: "Load pictures" }).click();
  await expect.poll(() => decoded("Logo")).toBe(1);
  await expect.poll(() => decoded("Responsive")).toBe(1);
  await expect(page.getByRole("link", { name: "Logo" })).toBeVisible();
  const logo = await frame.getByAltText("Logo").boundingBox();
  expect(logo).toBeTruthy();
  await page.mouse.click(logo!.x + logo!.width / 2, logo!.y + logo!.height / 2);
  await expect(page.getByRole("dialog")).toContainText("https://news.example.org/logo");
  await page.keyboard.press("Escape");
  await page.getByText("Issue 3", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Load pictures" })).toBeVisible();
});

test("HTML and plain text open only the reviewed destination, by mouse and keyboard", async ({ page }) => {
  await mailbox(page);
  const frame = page.frameLocator("iframe");
  await expect(page.getByRole("link", { name: "Inactive" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "See details" })).toBeVisible();
  const details = await frame.getByText("See details").boundingBox();
  await page.mouse.click(details!.x + 10, details!.y + 6);
  await expect(page.getByRole("dialog")).toContainText(destination);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("link", { name: "See details" }).press("Enter");
  await page.getByRole("button", { name: "Open in browser" }).click();
  await expect(page).toHaveTitle(destination);
  await page.getByText("Plain letter", { exact: true }).click();
  await page.getByRole("link", { name: destination, exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText(destination);
});

for (const width of [390, 800, 1100, 1440]) {
  test(`scroll stays in the reader and list at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 800 ? 560 : 750 });
    await mailbox(page);
    const pane = page.getByRole("region", { name: "Reading pane" });
    await expect(page.locator("html")).toHaveCSS("overscroll-behavior-y", "none");
    await expect.poll(() => page.locator("iframe").evaluate(el => el.clientHeight)).toBeGreaterThan(1500);
    expect(await pane.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.frameLocator("iframe").locator("html").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.locator("iframe").evaluate((el: HTMLIFrameElement) =>
      el.contentDocument!.documentElement.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
    if (process.env.READER_OUT) await page.screenshot({ path: process.env.READER_OUT + "/" + width + ".png" });
    await page.mouse.move(width - 75, width === 800 ? 520 : 650);
    await page.mouse.wheel(0, 500);
    await expect.poll(() => pane.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await page.mouse.wheel(0, 15000);
    await expect(page.frameLocator("iframe").getByText("Last paragraph")).toBeInViewport();
    await page.mouse.wheel(0, 2000);
    if (width > 768) {
      const list = page.getByRole("region", { name: "Messages" });
      expect(await list.evaluate(el => el.scrollTop)).toBe(0);
      await list.hover();
      await page.mouse.wheel(0, 500);
      await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    }
    expect(await page.evaluate(() => [scrollX, scrollY, document.querySelector("header")!.getBoundingClientRect().top])).toEqual([0, 0, 0]);
  });
}

test("browser opens a separate tab without sharing the mailbox window", async ({ page, context }) => {
  await context.route("https://news.example.org/**", route => route.fulfill({ body: "Sample site" }));
  await mailbox(page, false);
  await page.getByRole("link", { name: "See details" }).click();
  const opened = context.waitForEvent("page");
  await page.getByRole("button", { name: "Open in browser" }).click();
  const tab = await opened;
  await expect(tab).toHaveURL(destination);
  expect(await tab.evaluate(() => window.opener === null)).toBe(true);
  await expect(page.locator("iframe")).toBeVisible();
});

test("an older email can recover embedded pictures without loading remote content", async ({ page }) => {
  const requests = await mailbox(page);
  await page.getByText("Issue 4", { exact: true }).click();
  await page.getByRole("button", { name: "Retrieve embedded pictures" }).click();
  await expect.poll(() => page.frameLocator("iframe").getByAltText("Sketch").evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(1);
  await expect(page.getByRole("button", { name: "Load pictures" })).toBeVisible();
  expect(requests).toEqual([]);
});

test("the link prompt works with accessibility activation while remote images are pending", async ({ page }) => {
  await mailbox(page);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("https://images.example.org/**", async route => {
    await pending;
    await route.abort();
  });
  try {
    await page.getByRole("button", { name: "Load pictures" }).click();
    const frame = page.frameLocator("iframe");
    await expect(frame.getByAltText("Logo")).toHaveCount(1);
    await expect.poll(() => page.locator("iframe").evaluate(el => el.clientHeight)).toBeGreaterThan(1500);
    await page.getByRole("link", { name: "See details" }).dispatchEvent("click");
    await expect(page.getByRole("dialog")).toContainText(destination);
  } finally {
    release();
  }
});

test("a mailto link prepares just the reviewed recipient and never sends", async ({ page }) => {
  await mailbox(page);
  await page.getByRole("link", { name: "Write to studio" }).click();
  const review = page.getByRole("dialog");
  await expect(review).toContainText("studio@example.org");
  await expect(review).not.toContainText("someone@example.net");
  await review.getByRole("button", { name: "New message" }).click();
  const compose = page.getByRole("region", { name: "New message" });
  await expect(compose).toContainText("studio@example.org");
  await expect(compose).not.toContainText("someone@example.net");
  await expect(compose.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();
});

test("revisiting cached messages resets the reader without duplicating recipient details", async ({ page }) => {
  await mailbox(page);
  for (const subject of ["Plain letter", "December issue", "Plain letter", "December issue"]) {
    await page.getByText(subject, { exact: true }).click();
    await expect(page.getByRole("heading", { name: subject })).toBeVisible();
    await expect(page.locator("article summary")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Reply", exact: true })).toBeInViewport();
  }
});

test("rendered text remains clickable through pane resizing in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await mailbox(page);
  const split = page.getByRole("separator", { name: "Resize message list" });
  for (const width of [1100, 800, 1440, 390]) {
    await page.setViewportSize({ width, height: 750 });
    if (width >= 800) await split.press("ArrowRight");
    const actualText = page.frameLocator("iframe").getByText("See details");
    const link = page.getByRole("link", { name: "See details" });
    await expect.poll(async () => {
      const rect = await actualText.boundingBox();
      const target = await link.boundingBox();
      return !!rect && !!target && Math.abs(target.x - rect.x) < 2 && Math.abs(target.y - rect.y) < 3;
    }).toBe(true);
    const box = (await actualText.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByRole("dialog")).toContainText(destination);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});

test("a browser launch failure leaves the address available and the inbox usable", async ({ page }) => {
  await mailbox(page);
  await page.evaluate(() => {
    const bridge = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: object) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = (cmd, args) => cmd === "open_mail_link" ? Promise.reject("Unavailable") : invoke(cmd, args);
  });
  await page.getByRole("link", { name: "See details" }).click();
  await page.getByRole("button", { name: "Open in browser" }).click();
  await expect(page.getByRole("alert")).toContainText("Copy the address");
  await expect(page.getByRole("dialog")).toContainText(destination);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByText("Plain letter", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Plain letter" })).toBeVisible();
});
