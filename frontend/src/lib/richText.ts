import type { JSONContent } from "@tiptap/react";

// The body of a message as Tiptap holds it. The editor makes and reads this shape, and the helpers below work on it
// without the editor, so they can be tested alone.
export type RichDoc = JSONContent;

// Node types that a plain-text message can show as they are. Anything else is formatting, and it sends an HTML part.
const PLAIN_NODES = new Set(["doc", "paragraph", "text", "hardBreak", "blockquote"]);

function paragraph(text: string): RichDoc {
  return text === "" ? { type: "paragraph" } : { type: "paragraph", content: [{ type: "text", text }] };
}

// Plain text as paragraphs, one per line. A run of lines that start with ">" becomes one blockquote, and the ">" goes.
export function textToDoc(text: string): RichDoc {
  const content: RichDoc[] = [];
  let quote: RichDoc[] | null = null;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (line.startsWith(">")) {
      quote ??= [];
      quote.push(paragraph(line.replace(/^>\s?/, "")));
      continue;
    }
    if (quote) {
      content.push({ type: "blockquote", content: quote });
      quote = null;
    }
    content.push(paragraph(line));
  }
  if (quote) content.push({ type: "blockquote", content: quote });
  return { type: "doc", content: content.length > 0 ? content : [paragraph("")] };
}

// The text of one line of inline content. A link shows its address after its words when the words are not the address.
function inlineText(node: RichDoc): string {
  if (node.type === "hardBreak") return "\n";
  if (node.type !== "text") return (node.content ?? []).map(inlineText).join("");
  const link = (node.marks ?? []).find((mark) => mark.type === "link");
  const href = typeof link?.attrs?.href === "string" ? link.attrs.href : "";
  const words = node.text ?? "";
  return href && href !== words ? `${words} (${href})` : words;
}

// The text lines of a block. A quote marks each line with "> ", and a list marks its items.
function blockLines(node: RichDoc): string[] {
  const children = node.content ?? [];
  switch (node.type) {
    case "blockquote":
      return children.flatMap(blockLines).map((line) => (line === "" ? ">" : `> ${line}`));
    case "bulletList":
      return children.flatMap((item) => itemLines(item, "- "));
    case "orderedList": {
      const start = typeof node.attrs?.start === "number" ? node.attrs.start : 1;
      return children.flatMap((item, index) => itemLines(item, `${start + index}. `));
    }
    default:
      return inlineText(node).split("\n");
  }
}

// One list item: its first line gets the marker, and its other lines are indented under it.
function itemLines(item: RichDoc, marker: string): string[] {
  const lines = (item.content ?? []).flatMap(blockLines);
  return lines.map((line, index) => (index === 0 ? `${marker}${line}` : `${" ".repeat(marker.length)}${line}`));
}

// The plain-text version of a message. It is what a reader that cannot show HTML sees, and what the checks read.
export function docToText(doc: RichDoc): string {
  return (doc.content ?? [])
    .flatMap(blockLines)
    .join("\n")
    .replace(/\n+$/, "");
}

// Whether the message has formatting that plain text cannot carry. A quote alone does not, because its "> " lines read well.
export function hasFormatting(doc: RichDoc): boolean {
  const walk = (node: RichDoc): boolean => {
    if ((node.marks ?? []).length > 0) return true;
    if (node.type && !PLAIN_NODES.has(node.type)) return true;
    return (node.content ?? []).some(walk);
  };
  return walk(doc);
}

// The size a node takes in the editor's positions, so that a cursor can be put after a run of blocks.
function nodeSize(node: RichDoc): number {
  if (node.type === "text") return (node.text ?? "").length;
  if (node.type === "hardBreak") return 1;
  const inside = (node.content ?? []).reduce((sum, child) => sum + nodeSize(child), 0);
  return node.type === "doc" ? inside : inside + 2;
}

// The editor position just after the first `count` blocks of the document.
export function positionAfterBlocks(doc: RichDoc, count: number): number {
  return (doc.content ?? []).slice(0, count).reduce((sum, node) => sum + nodeSize(node), 0);
}

// Replaces the first run of blocks equal to `before` with `after`. Null when the run is not in the document, so an edited
// signature is left alone.
export function replaceRun(doc: RichDoc, before: RichDoc[], after: RichDoc[]): RichDoc | null {
  if (before.length === 0) return null;
  const content = doc.content ?? [];
  const key = JSON.stringify(before);
  for (let start = 0; start + before.length <= content.length; start += 1) {
    if (JSON.stringify(content.slice(start, start + before.length)) === key) {
      return { ...doc, content: [...content.slice(0, start), ...after, ...content.slice(start + before.length)] };
    }
  }
  return null;
}
