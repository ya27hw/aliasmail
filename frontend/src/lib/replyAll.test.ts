import { describe, expect, it } from "vitest";
import { replyAllCc } from "./replies";

describe("reply all", () => {
  it("copies everyone on the To line except the sender and this account", () => {
    const message = { from_address: "ana@example.org", to_header: "Me <me@example.net>, Bo <bo@example.com>, ana@example.org" };
    expect(replyAllCc(message, ["me@example.net"])).toEqual(["bo@example.com"]);
  });

  it("lists each address once, in its first place, whatever its case", () => {
    const message = { from_address: "ana@example.org", to_header: "bo@example.com, BO@example.com, cy@example.com" };
    expect(replyAllCc(message, [])).toEqual(["bo@example.com", "cy@example.com"]);
  });

  it("is empty when the message was sent to this account alone", () => {
    expect(replyAllCc({ from_address: "ana@example.org", to_header: "me@example.net" }, ["me@example.net"])).toEqual([]);
  });
});
