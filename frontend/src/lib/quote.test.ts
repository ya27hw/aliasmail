import { describe, expect, it } from "vitest";
import { forwardSubject, forwardText, quoteBlock, quoteLines, replyQuote, replySubject } from "./quote";

const message = {
  from: "Ana Example",
  address: "ana@example.org",
  to: "me@example.org",
  subject: "Lunch",
  body: "Friday works.\n\nSee you there.",
};

describe("quoteLines", () => {
  it("marks every line, including the empty ones", () => {
    expect(quoteLines("one\n\ntwo")).toBe("> one\n>\n> two");
  });

  it("reads Windows line endings as lines", () => {
    expect(quoteLines("one\r\ntwo")).toBe("> one\n> two");
  });
});

describe("quoteBlock", () => {
  it("gives a blank line and the quote, or nothing without a quote", () => {
    expect(quoteBlock("> one")).toBe("\n\n> one");
    expect(quoteBlock(undefined)).toBe("");
    expect(quoteBlock("")).toBe("");
  });
});

describe("replyQuote", () => {
  it("gives no quote when the style is none", () => {
    expect(replyQuote("none", message, "22 Oct 2026")).toBe("");
  });

  it("marks each line when the style is prefix", () => {
    expect(replyQuote("prefix", message, "22 Oct 2026")).toBe("> Friday works.\n>\n> See you there.");
  });

  it("starts with a line that says who wrote it, when the style is attribution", () => {
    expect(replyQuote("attribution", message, "22 Oct 2026")).toBe(
      "On 22 Oct 2026, Ana Example wrote:\n> Friday works.\n>\n> See you there.",
    );
  });

  it("names the address when the sender has no name", () => {
    expect(replyQuote("attribution", { ...message, from: " " }, "22 Oct 2026")).toContain("On 22 Oct 2026, ana@example.org wrote:");
  });
});

describe("forwardText", () => {
  it("puts the headers of the original above its body", () => {
    expect(forwardText(message, "22 Oct 2026")).toBe(
      [
        "---------- Forwarded message ----------",
        "From: Ana Example <ana@example.org>",
        "Date: 22 Oct 2026",
        "Subject: Lunch",
        "To: me@example.org",
        "",
        "Friday works.\n\nSee you there.",
      ].join("\n"),
    );
  });
});

describe("subjects", () => {
  it("adds Re: once, whatever the case of the existing one", () => {
    expect(replySubject("Lunch")).toBe("Re: Lunch");
    expect(replySubject("RE: Lunch")).toBe("RE: Lunch");
    expect(replySubject("re: Lunch")).toBe("re: Lunch");
  });

  it("adds Fwd: once, and keeps Fw: and Fwd:", () => {
    expect(forwardSubject("Lunch")).toBe("Fwd: Lunch");
    expect(forwardSubject("FWD: Lunch")).toBe("FWD: Lunch");
    expect(forwardSubject("Fw: Lunch")).toBe("Fw: Lunch");
  });
});
