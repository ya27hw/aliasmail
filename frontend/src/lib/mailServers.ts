import type { Tls } from "../api/types";

// The part of the address that a provider takes as the sign-in name. Most take the whole address.
export type LoginName = "address" | "local-part";

export type ProviderServers = {
  smtp: { host: string; port: number; tls: Tls };
  imap: { host: string; port: number; security: Tls };
};

export type Provider = {
  id: string;
  label: string;
  // The domains that mean this provider. An address in one of them picks the provider.
  domains: string[];
  // Null when the owner has to enter the servers.
  servers: ProviderServers | null;
  login: LoginName;
  // Shown under the picker. It says what the owner must do before signing in.
  note: string;
};

// The servers for an address or a chosen provider.
// "provider": from the list below. "guess": built from an unknown domain, so check them.
// "manual": the owner types the servers in, because the provider runs its own local server.
export type MailServers = ProviderServers & {
  providerId: string;
  source: "provider" | "guess" | "manual";
  login: LoginName;
  note: string;
};

const SENDING_STARTTLS = { port: 587, tls: "starttls" } as const;
const SENDING_SSL = { port: 465, tls: "ssl" } as const;
const RECEIVING_SSL = { port: 993, security: "ssl" } as const;

// The providers the picker offers, most used first. The servers are the providers' own published settings, as
// recorded in docs/design/mail-client-settings.md. Where a source was a third-party guide, the note says so.
export const PROVIDERS: Provider[] = [
  {
    id: "gmail",
    label: "Gmail",
    domains: ["gmail.com", "googlemail.com"],
    servers: { smtp: { host: "smtp.gmail.com", ...SENDING_STARTTLS }, imap: { host: "imap.gmail.com", ...RECEIVING_SSL } },
    login: "address",
    note: "Gmail needs an app password when 2-step verification is on.",
  },
  {
    id: "outlook",
    label: "Outlook.com, Hotmail or Live",
    domains: ["outlook.com", "hotmail.com", "live.com", "msn.com"],
    servers: {
      smtp: { host: "smtp-mail.outlook.com", ...SENDING_STARTTLS },
      imap: { host: "outlook.office365.com", ...RECEIVING_SSL },
    },
    login: "address",
    note: "Microsoft asks Outlook.com accounts to sign in with OAuth. This app cannot do that yet, so a password may be refused.",
  },
  {
    id: "microsoft-365",
    label: "Microsoft 365 (work or school)",
    domains: [],
    servers: {
      smtp: { host: "smtp.office365.com", ...SENDING_STARTTLS },
      imap: { host: "outlook.office365.com", ...RECEIVING_SSL },
    },
    login: "address",
    note: "Your administrator may have turned off password sign-in. Ask them if sign-in is refused.",
  },
  {
    id: "yahoo",
    label: "Yahoo Mail",
    domains: ["yahoo.com"],
    servers: { smtp: { host: "smtp.mail.yahoo.com", ...SENDING_STARTTLS }, imap: { host: "imap.mail.yahoo.com", ...RECEIVING_SSL } },
    login: "address",
    note: "Yahoo needs an app password.",
  },
  {
    id: "icloud",
    label: "iCloud Mail",
    domains: ["icloud.com", "me.com", "mac.com"],
    servers: { smtp: { host: "smtp.mail.me.com", ...SENDING_STARTTLS }, imap: { host: "imap.mail.me.com", ...RECEIVING_SSL } },
    login: "address",
    note: "iCloud needs an app-specific password.",
  },
  {
    id: "aol",
    label: "AOL Mail",
    domains: ["aol.com"],
    servers: { smtp: { host: "smtp.aol.com", ...SENDING_SSL }, imap: { host: "imap.aol.com", ...RECEIVING_SSL } },
    login: "address",
    note: "AOL needs an app password when 2-step verification is on. These settings come from third-party guides, so check AOL's help if sign-in fails.",
  },
  {
    id: "gmx",
    label: "GMX",
    domains: ["gmx.com"],
    servers: { smtp: { host: "mail.gmx.com", ...SENDING_STARTTLS }, imap: { host: "imap.gmx.com", ...RECEIVING_SSL } },
    login: "address",
    note: "GMX needs TLS 1.2 or later. If sign-in is refused, check that IMAP access is turned on in GMX's settings. These servers are for gmx.com addresses.",
  },
  {
    id: "zoho",
    label: "Zoho Mail",
    domains: ["zoho.com"],
    servers: { smtp: { host: "smtp.zoho.com", ...SENDING_SSL }, imap: { host: "imap.zoho.com", ...RECEIVING_SSL } },
    login: "address",
    note: "Zoho uses your account password here. If sign-in is refused, check that IMAP and SMTP access are turned on in Zoho Mail's settings.",
  },
  {
    id: "yandex",
    label: "Yandex Mail",
    domains: ["yandex.com"],
    servers: { smtp: { host: "smtp.yandex.com", ...SENDING_SSL }, imap: { host: "imap.yandex.com", ...RECEIVING_SSL } },
    login: "local-part",
    note: "Yandex signs in with the part before the @. Create an app password in Yandex ID (type Mail), and turn on IMAP and app passwords in Yandex Mail's client settings.",
  },
  {
    id: "fastmail",
    label: "Fastmail",
    domains: ["fastmail.com", "fastmail.fm"],
    servers: {
      smtp: { host: "smtp.fastmail.com", ...SENDING_STARTTLS },
      imap: { host: "imap.fastmail.com", ...RECEIVING_SSL },
    },
    login: "address",
    note: "If sign-in is refused, use a Fastmail app password.",
  },
  {
    id: "mailbox",
    label: "mailbox.org",
    domains: ["mailbox.org"],
    servers: { smtp: { host: "smtp.mailbox.org", ...SENDING_SSL }, imap: { host: "imap.mailbox.org", ...RECEIVING_SSL } },
    login: "address",
    note: "With 2-step verification on, create an application password under All settings, then Security.",
  },
  {
    id: "disroot",
    label: "Disroot",
    domains: ["disroot.org"],
    servers: { smtp: { host: "disroot.org", ...SENDING_STARTTLS }, imap: { host: "disroot.org", ...RECEIVING_SSL } },
    login: "address",
    note: "",
  },
  {
    id: "proton",
    label: "Proton Mail (with Bridge)",
    domains: ["proton.me", "protonmail.com", "pm.me"],
    servers: null,
    login: "address",
    note: "Proton Mail needs Proton Bridge running on this computer. Enter the server settings that Bridge shows.",
  },
];

export const OTHER_PROVIDER: Provider = {
  id: "other",
  label: "Other",
  domains: [],
  servers: null,
  login: "address",
  note: "Enter the servers your provider gives you.",
};

// The picker's choices, in order. "Other" is last.
export const PROVIDER_OPTIONS = [...PROVIDERS, OTHER_PROVIDER].map((provider) => ({
  value: provider.id,
  label: provider.label,
}));

export function providerById(id: string): Provider | undefined {
  return id === OTHER_PROVIDER.id ? OTHER_PROVIDER : PROVIDERS.find((provider) => provider.id === id);
}

// The lower-cased domain of an address, or null when the address has no name or no domain with a dot.
function domainOf(address: string): string | null {
  const trimmed = address.trim();
  const at = trimmed.lastIndexOf("@");
  if (at < 1 || at === trimmed.length - 1) return null;
  const domain = trimmed.slice(at + 1).toLowerCase();
  return domain.includes(".") ? domain : null;
}

// The provider whose domain the address uses, if there is one.
export function providerForAddress(address: string): Provider | null {
  const domain = domainOf(address);
  if (!domain) return null;
  return PROVIDERS.find((provider) => provider.domains.includes(domain)) ?? null;
}

// The sign-in name for an address: the whole address, or only the part before the @.
export function loginFor(address: string, login: LoginName): string {
  const trimmed = address.trim();
  if (login === "address") return trimmed;
  const at = trimmed.lastIndexOf("@");
  return at > 0 ? trimmed.slice(0, at) : trimmed;
}

// The servers a provider uses. A provider whose servers the owner enters gets blank hosts.
export function serversOfProvider(provider: Provider): MailServers {
  const servers: ProviderServers = provider.servers ?? {
    smtp: { host: "", ...SENDING_STARTTLS },
    imap: { host: "", ...RECEIVING_SSL },
  };
  return {
    providerId: provider.id,
    source: provider.servers ? "provider" : "manual",
    login: provider.login,
    note: provider.note,
    smtp: { ...servers.smtp },
    imap: { ...servers.imap },
  };
}

// The servers for an address, or null while the address has no name and a domain with a dot.
export function serversFor(address: string): MailServers | null {
  const domain = domainOf(address);
  if (!domain) return null;
  const provider = providerForAddress(address);
  if (provider) return serversOfProvider(provider);
  return {
    providerId: OTHER_PROVIDER.id,
    source: "guess",
    login: "address",
    smtp: { host: `smtp.${domain}`, port: 587, tls: "starttls" },
    imap: { host: `imap.${domain}`, port: 993, security: "ssl" },
    note: "These settings are guessed from the domain. Check them against your provider's help page.",
  };
}

// The hint shown under the address once its servers have been filled in. A provider's note is shown by the picker.
export function fillHint(servers: MailServers): string {
  if (servers.source === "guess") return servers.note;
  if (servers.source === "manual") return "Enter the servers below.";
  return "Filled in from this address. Check the servers below.";
}
