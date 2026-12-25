import { describe, expect, it } from "vitest";
import { linkTarget } from "./RichEditor";

describe("the address of a link", () => {
  it("is a web address, or an email address, and anything else is refused", () => {
    expect(linkTarget("example.org")).toBe("https://example.org");
    expect(linkTarget("https://example.org/menu")).toBe("https://example.org/menu");
    expect(linkTarget("HTTP://example.org")).toBe("HTTP://example.org");
    expect(linkTarget("me@example.org")).toBe("mailto:me@example.org");
    expect(linkTarget("mailto:me@example.org")).toBe("mailto:me@example.org");
    expect(linkTarget("")).toBeNull();
    expect(linkTarget("javascript:alert(1)")).toBeNull();
    expect(linkTarget("data:text/html,<b>x</b>")).toBeNull();
    expect(linkTarget("ftp://example.org")).toBeNull();
  });
});
