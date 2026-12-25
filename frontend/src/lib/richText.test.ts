import { describe, expect, it } from "vitest";
import { docToText, hasFormatting, positionAfterBlocks, replaceRun, textToDoc } from "./richText";

const bold = (text: string) => ({ type: "text", text, marks: [{ type: "bold" }] });

describe("plain text and documents", () => {
  it("makes one paragraph per line and keeps blank lines", () => {
    const doc = textToDoc("Hello\n\nWorld");
    expect(doc.content).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "Hello" }] },
      { type: "paragraph" },
      { type: "paragraph", content: [{ type: "text", text: "World" }] },
    ]);
    expect(docToText(doc)).toBe("Hello\n\nWorld");
  });

  it("turns a run of quoted lines into one blockquote and writes the quote marks back", () => {
    const text = "\n\nOn Monday, Ana wrote:\n> First line\n>\n> Second line";
    const doc = textToDoc(text);
    expect(doc.content?.[3]?.type).toBe("blockquote");
    expect(doc.content?.[3]?.content).toHaveLength(3);
    expect(docToText(doc)).toBe(text.replace(/^\n+/, "\n\n"));
  });

  it("writes bullet and numbered items with their markers", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Milk" }] }] }] },
        {
          type: "orderedList",
          attrs: { start: 1 },
          content: [
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Bread" }] }] },
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Eggs" }] }] },
          ],
        },
      ],
    };
    expect(docToText(doc)).toBe("- Milk\n1. Bread\n2. Eggs");
  });

  it("shows a link's address after its words, but not when the words are the address", () => {
    const link = (text: string, href: string) => ({ type: "text", text, marks: [{ type: "link", attrs: { href } }] });
    const doc = { type: "doc", content: [{ type: "paragraph", content: [link("the menu", "https://example.org/menu"), { type: "text", text: " and " }, link("https://example.net", "https://example.net")] }] };
    expect(docToText(doc)).toBe("the menu (https://example.org/menu) and https://example.net");
  });

  it("keeps a hard break as a new line", () => {
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "a" }, { type: "hardBreak" }, { type: "text", text: "b" }] }] };
    expect(docToText(doc)).toBe("a\nb");
  });
});

describe("formatting", () => {
  it("is absent in plain text and in a quote", () => {
    expect(hasFormatting(textToDoc("Hello\n> quoted"))).toBe(false);
  });

  it("is present for a mark, a heading or a list", () => {
    expect(hasFormatting({ type: "doc", content: [{ type: "paragraph", content: [bold("Hi")] }] })).toBe(true);
    expect(hasFormatting({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Title" }] }] })).toBe(true);
    expect(hasFormatting({ type: "doc", content: [{ type: "bulletList", content: [] }] })).toBe(true);
  });
});

describe("positions and runs", () => {
  it("puts a position after a run of blocks", () => {
    const doc = textToDoc("a\nb");
    expect(positionAfterBlocks(doc, 0)).toBe(0);
    expect(positionAfterBlocks(doc, 1)).toBe(3);
    expect(positionAfterBlocks(doc, 2)).toBe(6);
  });

  it("replaces the first matching run and leaves a changed run alone", () => {
    const doc = textToDoc("Hi\n-- \nOld signature");
    const old = textToDoc("-- \nOld signature").content ?? [];
    const next = textToDoc("-- \nNew signature").content ?? [];
    expect(docToText(replaceRun(doc, old, next) ?? textToDoc(""))).toBe("Hi\n-- \nNew signature");
    const edited = textToDoc("Hi\n-- \nOld signature, edited");
    expect(replaceRun(edited, old, next)).toBeNull();
    expect(replaceRun(doc, [], next)).toBeNull();
  });
});
