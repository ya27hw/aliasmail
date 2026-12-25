import { useQuery } from "@tanstack/react-query";
import { api } from "./endpoints";

export const keys = {
  settings: ["settings"],
  accounts: ["accounts"],
  aliases: ["aliases"],
  inbox: ["inbox"],
  sends: ["sends"],
  message: (id: number) => ["message", id],
  devices: ["devices"],
  folders: (accountId: number) => ["folders", accountId] as const,
  aliasSuggestions: (recipient: string) => ["alias-suggestions", recipient] as const,
  drafts: ["drafts"],
  thread: (id: number) => ["thread", id] as const,
  storage: ["storage"],
} as const;

export function useSettingsQuery(enabled = true) {
  return useQuery({ queryKey: keys.settings, queryFn: api.settings, enabled });
}

export function useAccountsQuery(enabled = true) {
  return useQuery({ queryKey: keys.accounts, queryFn: api.accounts, enabled });
}

export function useAliasesQuery(enabled = true) {
  return useQuery({ queryKey: keys.aliases, queryFn: api.aliases, enabled });
}

export function useInboxQuery(enabled = true) {
  return useQuery({ queryKey: keys.inbox, queryFn: () => api.inbox(), enabled });
}

export function useSendsQuery(enabled = true) {
  return useQuery({ queryKey: keys.sends, queryFn: () => api.sends(), enabled });
}

export function useMessageQuery(id: number | null) {
  return useQuery({
    queryKey: keys.message(id ?? 0),
    queryFn: () => api.message(id as number),
    enabled: id !== null,
  });
}

// Folders come from the server, so a listing is kept for a minute rather than fetched again on every visit to Settings.
export function useFoldersQuery(accountId: number) {
  return useQuery({ queryKey: keys.folders(accountId), queryFn: () => api.listFolders(accountId), staleTime: 60_000 });
}

export function useDevicesQuery(enabled = true) {
  return useQuery({ queryKey: keys.devices, queryFn: api.devices, enabled });
}

// The aliases to offer for a recipient. Nothing is asked until there is a recipient. Desktop app only.
export function useAliasSuggestionsQuery(recipient: string) {
  const address = recipient.trim();
  return useQuery({
    queryKey: keys.aliasSuggestions(address),
    queryFn: () => api.aliasSuggestions(address),
    enabled: address !== "",
  });
}

export function useDraftsQuery(enabled = true) {
  return useQuery({ queryKey: keys.drafts, queryFn: api.listDrafts, enabled });
}

// The conversation an inbox message belongs to. Nothing is asked while no message is open.
export function useThreadQuery(id: number | null, enabled = true) {
  return useQuery({
    queryKey: keys.thread(id ?? 0),
    queryFn: () => api.getThread(id as number),
    enabled: id !== null && enabled,
  });
}

export function useStorageQuery(enabled = true) {
  return useQuery({ queryKey: keys.storage, queryFn: api.storageUsage, enabled });
}
