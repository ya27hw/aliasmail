import { describe, expect, it } from "vitest";
import { isTypingTarget } from "./shortcuts";

function element(tag: string, type?: string): HTMLElement {
  const created = document.createElement(tag);
  if (type && created instanceof HTMLInputElement) created.type = type;
  return created;
}

describe("isTypingTarget", () => {
  it("is true for the fields that take typed text", () => {
    expect(isTypingTarget(element("input", "text"))).toBe(true);
    expect(isTypingTarget(element("input", "search"))).toBe(true);
    expect(isTypingTarget(element("textarea"))).toBe(true);
    expect(isTypingTarget(element("select"))).toBe(true);
  });

  it("is false for buttons, checkboxes and the page itself", () => {
    expect(isTypingTarget(element("input", "checkbox"))).toBe(false);
    expect(isTypingTarget(element("button"))).toBe(false);
    expect(isTypingTarget(document.body)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it("is true for text that is edited in place", () => {
    const editable = element("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(isTypingTarget(editable)).toBe(true);
  });
});
