import type { Alias, Send } from "../api/types";

// Send as starts on the alias of the most recent send, while that alias is enabled. Otherwise it starts on the first
// enabled alias.
export function defaultAliasId(aliases: Alias[], sends: Pick<Send, "id" | "sl_alias_id">[]): number | undefined {
  const usable = aliases.filter((alias) => alias.enabled);
  const newest = [...sends].sort((a, b) => b.id - a.id)[0];
  if (newest && usable.some((alias) => alias.sl_alias_id === newest.sl_alias_id)) return newest.sl_alias_id;
  return usable[0]?.sl_alias_id;
}
