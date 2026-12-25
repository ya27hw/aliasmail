import { describe, expect, it } from "vitest";
import { DEFAULT_PREFERENCES, SIGNATURE_LIMIT } from "./preferences";
import { signatureBlock, signatureFor, signatureWanted, withSignature } from "./signatures";

describe("signatureBlock", () => {
  it("adds a blank line, the two-dash line, and the signature", () => {
    expect(signatureBlock("Ana Example\nExample Ltd\n", true)).toBe("\n\n-- \nAna Example\nExample Ltd");
  });

  it("leaves the two-dash line out when the setting does", () => {
    expect(signatureBlock("Ana", false)).toBe("\n\nAna");
  });
});

describe("signatureFor", () => {
  it("gives the signature of the account, and nothing for an account without one", () => {
    const preferences = { signatures: { "1": "Ana", "2": "Work" } };
    expect(signatureFor(preferences, 2)).toBe("Work");
    expect(signatureFor(preferences, 3)).toBe("");
    expect(signatureFor(preferences, undefined)).toBe("");
  });
});

describe("signatureWanted", () => {
  it("follows the setting for each kind of message", () => {
    const preferences = { ...DEFAULT_PREFERENCES, signature_on_new: true, signature_on_reply: false, signature_on_forward: true };
    expect(signatureWanted(preferences, "new")).toBe(true);
    expect(signatureWanted(preferences, "reply")).toBe(false);
    expect(signatureWanted(preferences, "forward")).toBe(true);
  });
});

describe("withSignature", () => {
  it("replaces one account's text and keeps the others", () => {
    expect(withSignature({ "1": "Old", "2": "Other" }, 1, "New")).toEqual({ "1": "New", "2": "Other" });
  });

  it("removes an account's signature when the text is blank", () => {
    expect(withSignature({ "1": "Old", "2": "Other" }, 1, "   ")).toEqual({ "2": "Other" });
  });

  it("keeps the text within the length limit", () => {
    const long = "x".repeat(SIGNATURE_LIMIT + 50);
    expect(withSignature({}, 1, long)["1"]).toHaveLength(SIGNATURE_LIMIT);
  });
});
