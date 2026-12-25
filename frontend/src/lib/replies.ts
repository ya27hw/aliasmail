import type { Alias, MailMessage } from "../api/types";

const ADDRESS = /[^\s<>,;"']+@[^\s<>,;"']+/g;

// The alias a reply should be sent from. Mail the app sent records its alias, so a reply to it uses that alias.
// Forwarded mail names the alias it was sent to in its To header. A disabled alias is never chosen.
export function replyAliasId(message: Pick<MailMessage, "to_header" | "replying_to">, aliases: Alias[]): number | undefined {
  const usable = aliases.filter((alias) => alias.enabled);
  const sent = message.replying_to?.sl_alias_id;
  if (usable.some((alias) => alias.sl_alias_id === sent)) return sent;
  const addresses = (message.to_header.match(ADDRESS) ?? []).map((address) => address.toLowerCase());
  return usable.find((alias) => addresses.includes(alias.email.toLowerCase()))?.sl_alias_id;
}

// The people a reply to all also writes to: everyone on the original To line, except the sender, this account and its
// aliases. Each address is listed once, in the order it appears.
export function replyAllCc(message: Pick<MailMessage, "to_header" | "from_address">, own: string[]): string[] {
  const skip = new Set([message.from_address, ...own].map((address) => address.toLowerCase()));
  const seen = new Set<string>();
  const people: string[] = [];
  for (const address of message.to_header.match(ADDRESS) ?? []) {
    const key = address.toLowerCase();
    if (skip.has(key) || seen.has(key)) continue;
    seen.add(key);
    people.push(address);
  }
  return people;
}
