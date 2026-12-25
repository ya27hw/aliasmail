import type { Preferences } from "../api/types";
import { SIGNATURE_LIMIT } from "./preferences";

// The text a signature adds to a message: a blank line, then the usual "-- " line if the setting asks for it, then the
// signature itself.
export function signatureBlock(text: string, separator: boolean): string {
  return `\n\n${separator ? "-- \n" : ""}${text.trim()}`;
}

// The signature of an account, or an empty string when it has none.
export function signatureFor(preferences: Pick<Preferences, "signatures">, accountId: number | undefined): string {
  if (accountId === undefined) return "";
  return preferences.signatures[String(accountId)] ?? "";
}

// Whether a signature goes into a new message, a reply or a forward, under the settings.
export function signatureWanted(
  preferences: Pick<Preferences, "signature_on_new" | "signature_on_reply" | "signature_on_forward">,
  kind: "new" | "reply" | "forward",
): boolean {
  if (kind === "new") return preferences.signature_on_new;
  if (kind === "reply") return preferences.signature_on_reply;
  return preferences.signature_on_forward;
}

// The signatures with one account's text replaced. Blank text removes the account's signature.
export function withSignature(signatures: Record<string, string>, accountId: number, text: string): Record<string, string> {
  const next = { ...signatures };
  const key = String(accountId);
  if (text.trim() === "") delete next[key];
  else next[key] = text.slice(0, SIGNATURE_LIMIT);
  return next;
}
