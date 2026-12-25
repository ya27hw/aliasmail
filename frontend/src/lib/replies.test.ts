import { describe, expect, it } from "vitest";
import { makeAlias } from "../test/helpers";
import { replyAliasId } from "./replies";

const aliases = [
  makeAlias({ sl_alias_id: 1, email: "equran@example.net" }),
  makeAlias({ sl_alias_id: 2, email: "pex@example.net" }),
  makeAlias({ sl_alias_id: 3, email: "old@example.net", enabled: false }),
];
const sent = { send_id: 9, subject: "Hello", created_at: "2026-10-21T09:00:00+00:00", sl_alias_id: 1 };

describe("replyAliasId", () => {
  it("uses the alias of the send when the mail replies to something the app sent", () => {
    expect(replyAliasId({ to_header: "pex@example.net", replying_to: sent }, aliases)).toBe(1);
  });

  it("falls back to the To header when the send's alias is disabled", () => {
    expect(replyAliasId({ to_header: "pex@example.net", replying_to: { ...sent, sl_alias_id: 3 } }, aliases)).toBe(2);
  });

  it("uses the alias named in To for forwarded mail, ignoring case and display names", () => {
    expect(replyAliasId({ to_header: "Sam <PEX@example.net>", replying_to: null }, aliases)).toBe(2);
  });

  it("finds the alias among several recipients", () => {
    expect(replyAliasId({ to_header: "Team <team@example.org>, pex@example.net", replying_to: null }, aliases)).toBe(2);
  });

  it("never chooses a disabled alias", () => {
    expect(replyAliasId({ to_header: "old@example.net", replying_to: null }, aliases)).toBeUndefined();
  });

  it("returns nothing when no alias is named", () => {
    expect(replyAliasId({ to_header: "other@example.org", replying_to: null }, aliases)).toBeUndefined();
  });
});
