import { expect, test } from "@playwright/test";

test("Data separates encrypted accounts from copied preferences", async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, {__TAURI_INTERNALS__: {invoke: async (command: string, args: {code?: string}) => {
      if (command === "get_settings") return { sl_api_key_set: true, preferences: {check_on_open:false} };
      if (command === "get_accounts") return [{id:1,email:"me@example.org",imap:{enabled:false},smtp:{tls:"ssl"}}];
      if (command === "storage_usage") return {drafts:0,messages:0,database_bytes:0};
      if (command === "export_transfer") {
        if (args.code !== "example code") throw "Check the phone code.";
        return "AliasMail-example.aliasmail";
      }
      return [];
    }}});
  });
  await page.goto("/#/settings");
  await page.getByRole("button", {name:"Data",exact:true}).click();
  await page.getByRole("button", {name:"Transfer to phone"}).click();
  const field = page.getByLabel("One-time phone code");
  await expect(field).toHaveAttribute("type","password");
  await field.fill("invalid");
  await page.getByRole("button",{name:"Save encrypted file"}).click();
  await expect(page.getByText("Check the phone code.")).toBeVisible();
  await field.fill("example code");
  await page.getByRole("button",{name:"Save encrypted file"}).click();
  await expect(page.getByText("AliasMail-example.aliasmail")).toBeVisible();
  await expect(field).toHaveCount(0);
});

test("phone keeps the session during unfolding and verifies only after confirmation", async ({page}) => {
  await page.setViewportSize({width:360,height:740});
  await page.addInitScript(() => {
    Object.assign(window,{calls: [] as string[],__TAURI_INTERNALS__:{invoke: async (cmd:string, args:{file:string}) => {
      (window as any).calls.push(cmd);
      if (cmd === "get_settings") return {sl_api_key_set:false};
      if (cmd === "begin_transfer") return "0123456789ABCDEF0123456789ABCDEF0000";
      if (cmd === "import_transfer") {
        if (args.file !== "AliasMail-Setup-v1.example") throw "Damaged file";
        return 1;
      }
      return [];
    }}});
  });
  await page.goto("/");
  const start = page.getByRole("button",{name:"Import from desktop"});
  await start.click();
  await page.getByRole("button",{name:"Back to setup"}).click();
  await start.click();
  await expect(page.getByText("0123 4567 89AB")).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
  if (process.env.READER_OUT) await page.screenshot({path: process.env.READER_OUT+"/transfer.png"});
  await page.setViewportSize({width:750,height:760});
  const choose = (data:string) => page.locator('input[type=file]').setInputFiles({
    name:"example.aliasmail",mimeType:"application/octet-stream",buffer:Buffer.from(data)
  });
  const confirm = page.getByRole("button",{name:"Import accounts"});
  await choose("AliasMail-Setup-v1.invalid");
  expect(await page.evaluate(()=>(window as any).calls)).not.toContain("import_transfer");
  await confirm.click();
  await expect(page.getByText("Damaged file")).toBeVisible();
  await choose("AliasMail-Setup-v1.example");
  await confirm.click();
  await expect(page.getByText("Transfer complete")).toBeVisible();
  await expect(page.getByText("0123 4567 89AB")).toHaveCount(0);
  const calls: string[] = await page.evaluate(()=>(window as any).calls);
  expect(calls).toContain("cancel_transfer");
  expect(calls.filter(cmd=>cmd==="begin_transfer")).toHaveLength(2);
  expect(calls).not.toContain("sync_aliases");
  expect(calls).not.toContain("check_inbox");
});
