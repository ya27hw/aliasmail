import { describe, expect, it } from "vitest";
import { senderOf } from "./senders";

describe("senderOf", () => {
  it("reads the real sender from a forwarded name written with (a)", () => {
    expect(senderOf("billing(a)example.org", "billing_at_example_org_x@simplelogin.co")).toEqual({
      name: "billing@example.org",
      address: "billing@example.org",
    });
  });

  it("keeps the name and decodes the address when both are in the From name", () => {
    expect(senderOf("Example Admin - info(a)example.com", "info_at_example_com_x@simplelogin.co")).toEqual({
      name: "Example Admin",
      address: "info@example.com",
    });
  });

  it("takes the sender from the end of the name, not from an address the name starts with", () => {
    expect(senderOf("boss@example.net - info(a)example.com", "info_at_example_com_x@simplelogin.co")).toEqual({
      name: "boss@example.net",
      address: "info@example.com",
    });
  });

  it("does not trust a name on mail that did not come through SimpleLogin", () => {
    expect(senderOf("Bank - security(a)example.net", "attacker@example.net")).toEqual({
      name: "Bank - security(a)example.net",
      address: "attacker@example.net",
    });
  });

  it("does not trust a reverse alias that belongs to someone else", () => {
    expect(senderOf("Bank - security(a)example.net", "info_at_example_com_x@simplelogin.co")).toEqual({
      name: "Bank - security(a)example.net",
      address: "info_at_example_com_x@simplelogin.co",
    });
  });

  it("uses the name and the address for direct mail", () => {
    expect(senderOf("Sam", "sam@example.com")).toEqual({ name: "Sam", address: "sam@example.com" });
  });

  it("falls back to the address when there is no name", () => {
    expect(senderOf("", "noreply@example.org")).toEqual({ name: "noreply@example.org", address: "noreply@example.org" });
  });

  it("shows an address-only name once", () => {
    expect(senderOf("no-reply@notify.proton.me", "no-reply@notify.proton.me")).toEqual({
      name: "no-reply@notify.proton.me",
      address: "no-reply@notify.proton.me",
    });
  });
});
