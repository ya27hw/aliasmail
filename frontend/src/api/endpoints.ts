import { invoke } from "@tauri-apps/api/core";
import { ApiError, isTauri, request } from "./client";
import type {
  Account,
  AccountBody,
  Alias,
  AliasSuggestion,
  CheckResult,
  Device,
  Draft,
  DraftInput,
  Folder,
  MailMessage,
  MailRow,
  Preferences,
  Resolved,
  Send,
  SendBody,
  SendResult,
  MoveResult,
  MoveTarget,
  Settings,
  StorageUsage,
  ThreadItem,
} from "./types";

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (err: unknown) {
    const raw = typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
    const slMatch = raw.match(/^SL_(\d+):\s*(.*)$/);
    if (slMatch) {
      throw new ApiError(parseInt(slMatch[1], 10), slMatch[2] || raw);
    }
    throw new ApiError(500, raw);
  }
}

// The HTTP backend keeps INBOX alone and has no stars or categories, so its rows come without a folder, a star and a
// category. They are read as INBOX, not starred, and primary.
type Missing = "folder" | "starred" | "category";
type HttpRow<T extends MailRow> = Omit<T, Missing> & Partial<Pick<T, Missing>>;

function withDefaults<T extends MailRow>(row: HttpRow<T>): T {
  return { ...row, folder: row.folder ?? "INBOX", starred: row.starred ?? false, category: row.category ?? "primary" } as T;
}

const DESKTOP_ONLY = "Folders can be chosen in the desktop app.";

// The calls that only the desktop app can answer. In the browser they fail the same way, with a 404 and this message, and
// nothing is sent.
const DESKTOP_APP_ONLY = "Available in the desktop app.";
const desktopAppOnly = <T>(): Promise<T> => Promise.reject(new ApiError(404, DESKTOP_APP_ONLY));

export const api = {
  session: () =>
    isTauri()
      ? tauriInvoke<{ authenticated: boolean }>("get_session")
      : request<{ authenticated: boolean }>("GET", "/api/session"),

  settings: () =>
    isTauri() ? tauriInvoke<Settings>("get_settings") : request<Settings>("GET", "/api/settings"),

  saveSettings: (body: Partial<{ sl_base_url: string; default_account_id: number | null; preferences: Preferences }>) =>
    isTauri() ? tauriInvoke<Settings>("save_settings", { body }) : request<Settings>("PUT", "/api/settings", body),

  putSecret: (name: string, value: string) =>
    isTauri()
      ? tauriInvoke<void>("put_secret", { name, value })
      : request<void>("PUT", `/api/secrets/${encodeURIComponent(name)}`, { value }),

  testSimpleLogin: () =>
    isTauri()
      ? tauriInvoke<{ ok: boolean; detail: string }>("test_simplelogin")
      : request<{ ok: boolean; detail: string }>("POST", "/api/test/simplelogin"),

  syncAliases: () =>
    isTauri()
      ? tauriInvoke<{ synced: number; disabled: number }>("sync_aliases")
      : request<{ synced: number; disabled: number }>("POST", "/api/aliases/sync"),

  aliases: () =>
    isTauri() ? tauriInvoke<Alias[]>("get_aliases") : request<Alias[]>("GET", "/api/aliases"),

  patchAlias: (id: number, enabled: boolean) =>
    isTauri()
      ? tauriInvoke<Alias>("patch_alias", { id, enabled })
      : request<Alias>("PATCH", `/api/aliases/${id}`, { enabled }),

  accounts: () =>
    isTauri() ? tauriInvoke<Account[]>("get_accounts") : request<Account[]>("GET", "/api/accounts"),

  createAccount: (body: AccountBody) =>
    isTauri() ? tauriInvoke<Account>("create_account", { body }) : request<Account>("POST", "/api/accounts", body),

  updateAccount: (id: number, body: Partial<AccountBody> & { is_default?: boolean }) =>
    isTauri()
      ? tauriInvoke<Account>("update_account", { id, body })
      : request<Account>("PATCH", `/api/accounts/${id}`, body),

  deleteAccount: (id: number) =>
    isTauri() ? tauriInvoke<void>("delete_account", { id }) : request<void>("DELETE", `/api/accounts/${id}`),

  testSmtp: (id: number) =>
    isTauri()
      ? tauriInvoke<{ ok: boolean; detail: string; warning: string }>("test_smtp", { id })
      : request<{ ok: boolean; detail: string; warning: string }>("POST", `/api/accounts/${id}/test/smtp`),

  testImap: (id: number) =>
    isTauri()
      ? tauriInvoke<{ ok: boolean; detail: string; warning: string; total_messages: number }>("test_imap", { id })
      : request<{ ok: boolean; detail: string; warning: string; total_messages: number }>(
          "POST",
          `/api/accounts/${id}/test/imap`,
        ),

  resolve: (slAliasId: number, address: string) =>
    isTauri()
      ? tauriInvoke<Resolved>("resolve_recipient", { sl_alias_id: slAliasId, address })
      : request<Resolved>("POST", "/api/recipients/resolve", { sl_alias_id: slAliasId, address }),

  send: (body: SendBody) =>
    isTauri() ? tauriInvoke<SendResult>("send_email", { body }) : request<SendResult>("POST", "/api/send", body),

  sends: (limit = 50) =>
    isTauri() ? tauriInvoke<Send[]>("get_sends", { limit }) : request<Send[]>("GET", `/api/sends?limit=${limit}`),

  inbox: (limit = 50) =>
    isTauri()
      ? tauriInvoke<MailRow[]>("get_inbox", { limit })
      : request<HttpRow<MailRow>[]>("GET", `/api/inbox?limit=${limit}`).then((rows) =>
          rows.map((row) => withDefaults<MailRow>(row)),
        ),

  message: (id: number) =>
    isTauri()
      ? tauriInvoke<MailMessage>("get_message", { id })
      : request<HttpRow<MailMessage>>("GET", `/api/inbox/${id}`).then((row) => withDefaults<MailMessage>(row)),

  setSeen: (id: number, seen: boolean) =>
    isTauri()
      ? tauriInvoke<{ id: number; seen: boolean }>("set_message_seen", { id, seen })
      : request<{ id: number; seen: boolean }>("PATCH", `/api/inbox/${id}`, { seen }),

  checkMail: () =>
    isTauri() ? tauriInvoke<CheckResult[]>("check_inbox") : request<CheckResult[]>("POST", "/api/inbox/check"),

  devices: () =>
    isTauri() ? tauriInvoke<Device[]>("get_devices") : request<Device[]>("GET", "/api/devices"),

  revokeDevice: (id: number) =>
    isTauri() ? tauriInvoke<void>("revoke_device", { id }) : request<void>("DELETE", `/api/devices/${id}`),

  // Folders are listed from the server, so only the desktop app can do it.
  listFolders: (accountId: number) =>
    isTauri() ? tauriInvoke<Folder[]>("list_folders", { accountId }) : Promise.reject(new ApiError(404, DESKTOP_ONLY)),

  setFolderChecked: (accountId: number, name: string, checked: boolean) =>
    isTauri()
      ? tauriInvoke<void>("set_folder_checked", { accountId, name, checked })
      : Promise.reject(new ApiError(404, DESKTOP_ONLY)),

  // --- Desktop app only. In the browser each of these fails with a 404 and "Available in the desktop app." ---

  // The enabled aliases to offer for a recipient, best first. The recipient may be an address or "Name <address>".
  aliasSuggestions: (recipient: string) =>
    isTauri() ? tauriInvoke<AliasSuggestion[]>("alias_suggestions", { recipient }) : desktopAppOnly<AliasSuggestion[]>(),

  // Creates a random alias with SimpleLogin, using the saved key. This is a live call. It is made only when this is called.
  createAlias: (note?: string | null) =>
    isTauri() ? tauriInvoke<Alias>("create_alias", { note: note ?? null }) : desktopAppOnly<Alias>(),

  listDrafts: () => (isTauri() ? tauriInvoke<Draft[]>("list_drafts") : desktopAppOnly<Draft[]>()),

  // No id makes a new draft. An id updates that draft, and fails if there is none.
  saveDraft: (input: DraftInput) =>
    isTauri() ? tauriInvoke<Draft>("save_draft", { draft: input }) : desktopAppOnly<Draft>(),

  deleteDraft: (id: number) => (isTauri() ? tauriInvoke<void>("delete_draft", { id }) : desktopAppOnly<void>()),

  // Stars or unstars a message on this computer only. The mail server is never told.
  setStarred: (id: number, starred: boolean) =>
    isTauri()
      ? tauriInvoke<{ id: number; starred: boolean }>("set_message_starred", { id, starred })
      : desktopAppOnly<{ id: number; starred: boolean }>(),

  // The conversation an inbox message belongs to, oldest first.
  getThread: (id: number) => (isTauri() ? tauriInvoke<ThreadItem[]>("get_thread", { id }) : desktopAppOnly<ThreadItem[]>()),

  storageUsage: () => (isTauri() ? tauriInvoke<StorageUsage>("storage_usage") : desktopAppOnly<StorageUsage>()),

  // Moves the message's copy on the mail server. The message leaves the Inbox, and it shows again when its new folder is
  // checked. Desktop app only.
  moveMessage: (id: number, target: MoveTarget) =>
    isTauri() ? tauriInvoke<MoveResult>("move_message", { id, target }) : desktopAppOnly<MoveResult>(),
};
