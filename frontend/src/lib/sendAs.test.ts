import { describe, expect, it } from "vitest";
import { makeAlias } from "../test/helpers";
import { defaultAliasId } from "./sendAs";

const aliases = [
  makeAlias({ sl_alias_id: 1, email: "first@sl.example" }),
  makeAlias({ sl_alias_id: 2, email: "last@sl.example" }),
  makeAlias({ sl_alias_id: 3, email: "off@sl.example", enabled: false }),
];

describe("defaultAliasId", () => {
  it("starts on the alias of the most recent send", () => {
    expect(defaultAliasId(aliases, [{ id: 9, sl_alias_id: 2 }, { id: 4, sl_alias_id: 1 }])).toBe(2);
  });

  it("finds the most recent send even when the list is not in order", () => {
    expect(defaultAliasId(aliases, [{ id: 4, sl_alias_id: 1 }, { id: 9, sl_alias_id: 2 }])).toBe(2);
  });

  it("starts on the first enabled alias when nothing was sent", () => {
    expect(defaultAliasId(aliases, [])).toBe(1);
  });

  it("does not start on a disabled alias", () => {
    expect(defaultAliasId(aliases, [{ id: 9, sl_alias_id: 3 }])).toBe(1);
  });

  it("does not start on an alias that no longer exists", () => {
    expect(defaultAliasId(aliases, [{ id: 9, sl_alias_id: 99 }])).toBe(1);
  });

  it("returns nothing when no alias is enabled", () => {
    expect(defaultAliasId([makeAlias({ enabled: false })], [])).toBeUndefined();
  });
});
