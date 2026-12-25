import { describe, expect, it } from "vitest";
import { folderLabel, holdsCopies } from "./folders";

describe("folderLabel", () => {
  it("shows names with plain characters as they are", () => {
    expect(folderLabel("INBOX")).toBe("INBOX");
    expect(folderLabel("[Gmail]/Sent Mail")).toBe("[Gmail]/Sent Mail");
  });

  it("decodes the modified UTF-7 the server uses for other letters", () => {
    expect(folderLabel("Entw&APw-rfe")).toBe("Entwürfe");
  });

  it("reads && as one ampersand", () => {
    expect(folderLabel("Tom &- Jerry")).toBe("Tom & Jerry");
  });

  it("keeps a name it cannot read as the server gave it", () => {
    expect(folderLabel("Bad &AB")).toBe("Bad &AB");
  });
});

describe("holdsCopies", () => {
  it("is true for the roles that hold copies of other folders' messages", () => {
    expect(holdsCopies("All")).toBe(true);
    expect(holdsCopies("Flagged")).toBe(true);
    expect(holdsCopies("Important")).toBe(true);
  });

  it("is false for an archive and for a folder with no role", () => {
    expect(holdsCopies("Archive")).toBe(false);
    expect(holdsCopies("")).toBe(false);
  });
});
