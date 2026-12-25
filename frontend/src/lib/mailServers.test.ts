import { describe, expect, it } from "vitest";
import {
  fillHint,
  loginFor,
  PROVIDER_OPTIONS,
  PROVIDERS,
  providerById,
  providerForAddress,
  serversFor,
  serversOfProvider,
} from "./mailServers";

describe("serversFor", () => {
  it("uses the settings the owner already works with for Disroot", () => {
    expect(serversFor("me@disroot.org")).toEqual({
      providerId: "disroot",
      source: "provider",
      login: "address",
      smtp: { host: "disroot.org", port: 587, tls: "starttls" },
      imap: { host: "disroot.org", port: 993, security: "ssl" },
      note: "",
    });
  });

  it("ignores case and spaces, and treats googlemail.com as Gmail", () => {
    const gmail = serversFor("  Me@GoogleMail.com ");
    expect(gmail?.providerId).toBe("gmail");
    expect(gmail?.source).toBe("provider");
    expect(gmail?.smtp.host).toBe("smtp.gmail.com");
    expect(gmail?.imap.host).toBe("imap.gmail.com");
    expect(gmail?.note).toContain("app password");
  });

  it("uses Microsoft's IMAP host for Outlook, and warns that OAuth may be needed", () => {
    const outlook = serversFor("me@hotmail.com");
    expect(outlook?.smtp.host).toBe("smtp-mail.outlook.com");
    expect(outlook?.imap.host).toBe("outlook.office365.com");
    expect(outlook?.note).toContain("OAuth");
  });

  it("picks the provider for each well-known domain", () => {
    expect(serversFor("me@aol.com")).toMatchObject({ providerId: "aol", smtp: { host: "smtp.aol.com", port: 465, tls: "ssl" } });
    expect(serversFor("me@gmx.com")).toMatchObject({ providerId: "gmx", smtp: { host: "mail.gmx.com", port: 587 } });
    expect(serversFor("me@zoho.com")).toMatchObject({ providerId: "zoho", smtp: { host: "smtp.zoho.com", port: 465, tls: "ssl" } });
    expect(serversFor("me@mailbox.org")).toMatchObject({ providerId: "mailbox", imap: { host: "imap.mailbox.org", port: 993 } });
  });

  it("uses the part before the @ as the sign-in name for Yandex", () => {
    expect(serversFor("jane@yandex.com")).toMatchObject({ providerId: "yandex", login: "local-part" });
    expect(serversFor("jane@gmail.com")?.login).toBe("address");
  });

  it("does not pick Microsoft 365 from a domain, because it has no domain of its own", () => {
    expect(serversFor("me@contoso.example")?.source).toBe("guess");
  });

  it("guesses from an unknown domain and says so", () => {
    const guess = serversFor("me@example.org");
    expect(guess?.source).toBe("guess");
    expect(guess?.providerId).toBe("other");
    expect(guess?.smtp).toEqual({ host: "smtp.example.org", port: 587, tls: "starttls" });
    expect(guess?.imap).toEqual({ host: "imap.example.org", port: 993, security: "ssl" });
    expect(guess?.note).toContain("guessed");
  });

  it("asks for Proton Bridge instead of guessing a host", () => {
    const proton = serversFor("me@proton.me");
    expect(proton?.source).toBe("manual");
    expect(proton?.providerId).toBe("proton");
    expect(proton?.smtp.host).toBe("");
    expect(proton?.imap.host).toBe("");
    expect(proton?.note).toContain("Proton Bridge");
  });

  it("returns nothing until the address has a name and a domain with a dot", () => {
    for (const partial of ["", "me", "me@", "@example.org", "me@localhost", "me@example"]) {
      expect(serversFor(partial)).toBeNull();
    }
  });
});

describe("serversOfProvider", () => {
  it("gives the chosen provider's servers", () => {
    expect(serversOfProvider(providerById("yandex")!)).toMatchObject({
      providerId: "yandex",
      source: "provider",
      login: "local-part",
      smtp: { host: "smtp.yandex.com", port: 465, tls: "ssl" },
      imap: { host: "imap.yandex.com", port: 993, security: "ssl" },
    });
  });

  it("gives blank hosts for a provider whose servers the owner enters", () => {
    expect(serversOfProvider(providerById("other")!)).toMatchObject({ source: "manual", smtp: { host: "" } });
    expect(serversOfProvider(providerById("proton")!)).toMatchObject({ source: "manual", imap: { host: "" } });
  });
});

describe("loginFor", () => {
  it("gives the whole address, or only the part before the @", () => {
    expect(loginFor(" Jane@Yandex.com ", "address")).toBe("Jane@Yandex.com");
    expect(loginFor("jane@yandex.com", "local-part")).toBe("jane");
    expect(loginFor("jane", "local-part")).toBe("jane");
  });
});

describe("providers", () => {
  it("offers every provider in order, with Other last", () => {
    const values = PROVIDER_OPTIONS.map((option) => option.value);
    expect(values[0]).toBe("gmail");
    expect(values[values.length - 1]).toBe("other");
    expect(new Set(values).size).toBe(values.length);
  });

  it("lists each domain under one provider only", () => {
    const domains = PROVIDERS.flatMap((provider) => provider.domains);
    expect(new Set(domains).size).toBe(domains.length);
  });

  it("finds the provider for an address", () => {
    expect(providerForAddress("me@icloud.com")?.id).toBe("icloud");
    expect(providerForAddress("me@unknown.example")).toBeNull();
  });
});

describe("fillHint", () => {
  it("says the settings were filled in from the address", () => {
    expect(fillHint(serversFor("me@gmail.com")!)).toBe("Filled in from this address. Check the servers below.");
    expect(fillHint(serversFor("me@disroot.org")!)).toBe("Filled in from this address. Check the servers below.");
  });

  it("asks for the servers to be entered for a provider that needs them", () => {
    expect(fillHint(serversFor("me@proton.me")!)).toBe("Enter the servers below.");
  });

  it("shows the guess note as it is for an unknown domain", () => {
    expect(fillHint(serversFor("me@example.org")!)).toContain("guessed from the domain");
  });
});
