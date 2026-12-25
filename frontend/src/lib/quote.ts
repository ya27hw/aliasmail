import type { QuoteStyle } from "../api/types";

// A received message as a reply or a forward quotes it.
export type QuotedMessage = { from: string; address: string; to: string; subject: string; body: string };

// Marks each line of the original as quoted. An empty line is marked too, so the quote stays one block.
export function quoteLines(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
    .join("\n");
}

// The starting text of a reply or forward that quotes: a blank line, then the quote. Empty when there is no quote.
export function quoteBlock(quote: string | undefined): string {
  return quote ? `\n\n${quote}` : "";
}

// A date as a quote shows it, in the reader's language and time zone.
export function longDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

// The quote for a reply, in the chosen style. "None" gives no quote at all.
export function replyQuote(style: QuoteStyle, message: QuotedMessage, when: string): string {
  if (style === "none") return "";
  const lines = quoteLines(message.body.trim());
  if (style === "prefix") return lines;
  const who = message.from.trim() || message.address;
  return `On ${when}, ${who} wrote:\n${lines}`;
}

// The text a forward starts with: a block with the headers of the original, then its body.
export function forwardText(message: QuotedMessage, when: string): string {
  const from = message.from.trim() ? `${message.from.trim()} <${message.address}>` : message.address;
  return [
    "---------- Forwarded message ----------",
    `From: ${from}`,
    `Date: ${when}`,
    `Subject: ${message.subject}`,
    `To: ${message.to}`,
    "",
    message.body.trim(),
  ].join("\n");
}

// The subject of a reply. A subject that already starts with "Re:", in any case, keeps it.
export function replySubject(subject: string): string {
  return /^re:/i.test(subject.trim()) ? subject : `Re: ${subject}`;
}

// The subject of a forward. A subject that already starts with "Fwd:" or "Fw:", in any case, keeps it.
export function forwardSubject(subject: string): string {
  return /^fwd?:/i.test(subject.trim()) ? subject : `Fwd: ${subject}`;
}
