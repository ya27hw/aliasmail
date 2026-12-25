import { useAndroidBack } from "../app/useAndroidBack";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { isTauri } from "../api/client";
import { StorageFoot } from "../components/StorageFoot";
import { useQueryClient } from "@tanstack/react-query";
import {
  FileText,
  Inbox,
  Keyboard,
  KeyRound,
  Mail,
  MailWarning,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
  Settings,
  SquarePen,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { api } from "../api/endpoints";
import { keys, useAccountsQuery, useInboxQuery, useSendsQuery, useStorageQuery } from "../api/queries";
import { Avatar, Button, IconButton, trapTab, useToast } from "../components/ui";
import { useCompose } from "./compose";
import { SearchBox } from "./SearchBox";
import { ShortcutSheet } from "../components/ShortcutSheet";
import { UndoSendBar } from "../components/UndoSendBar";
import { isTypingTarget, OPEN_SHORTCUTS_EVENT, sendShortcut } from "../lib/shortcuts";
import { usePreferences } from "./usePreferences";

type NavItem = { route: string; label: string; icon: LucideIcon; count: number; countWord: string; tone: "accent" | "danger" };

const APP_NAME = "AliasMail";

// The name of each page, for the window title.
const PAGE_NAMES: Record<string, string> = {
  inbox: "Inbox",
  drafts: "Drafts",
  sent: "Sent",
  "not-sent": "Not sent",
  accounts: "Accounts",
  simplelogin: "Aliases",
  settings: "Settings",
  setup: "Setup",
};

export function AppShell({ route, children }: { route: string; children: ReactNode }) {
  const accounts = useAccountsQuery();
  const inbox = useInboxQuery();
  const sends = useSendsQuery();
  const storage = useStorageQuery(isTauri());
  const { compose, openCompose } = useCompose();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { preferences, change } = usePreferences();
  const refreshed = useRef(false);
  const [navOpen, setNavOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);
  // On a wide window the sidebar can fold down to its icons. The choice is kept with the other settings.
  const collapsed = preferences.sidebar_collapsed;

  // Aliases refresh by themselves once per page load, so nobody has to press Sync now.
  useEffect(() => {
    if (refreshed.current) return;
    refreshed.current = true;
    api
      .syncAliases()
      .then(() => queryClient.invalidateQueries({ queryKey: keys.aliases }))
      .catch(() => toast("Couldn't refresh aliases from SimpleLogin. Sync now will try again.", "error"));
  }, [queryClient, toast]);

  const closeNav = () => {
    setNavOpen(false);
    document.getElementById("open-navigation")?.focus();
  };

  useAndroidBack("drawer", navOpen, closeNav);

  // A drawer opened on a narrow window closes once the window is wide enough to show the sidebar again.
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 1024px)");
    const onChange = () => {
      if (wide.matches) setNavOpen(false);
    };
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, []);

  // The drawer below 1024 px: focus its first link on open, close on Escape, and keep Tab inside it.
  useEffect(() => {
    if (!navOpen) return;
    const panel = navRef.current;
    panel?.querySelector<HTMLElement>("a")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeNav();
      if (event.key === "Tab" && panel) trapTab(event, panel);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen]);

  // The keys for the whole app. They wait while text is typed, while a message is being written and while a dialog is
  // open, so the letters still type normally there. The Inbox acts on the list and reader keys (see lib/shortcuts.ts).
  useEffect(() => {
    if (!preferences.shortcuts) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target) || compose !== null || document.querySelector('[role="dialog"]')) return;
      let handled = true;
      switch (event.key.toLowerCase()) {
        case "c":
        case "n":
          openCompose();
          break;
        case "/":
          // A page's own search field comes first, so Settings and Aliases keep theirs. The top bar's is the fallback.
          (document.querySelector<HTMLInputElement>('main input[type="search"]') ?? document.querySelector<HTMLInputElement>('input[type="search"]'))?.focus();
          break;
        case "?":
          setHelpOpen(true);
          break;
        case "[":
          void change((current) => ({ sidebar_collapsed: !current.sidebar_collapsed }));
          break;
        case "j":
          sendShortcut("next");
          break;
        case "k":
          sendShortcut("previous");
          break;
        case "r":
          sendShortcut("reply");
          break;
        case "u":
          sendShortcut("unread");
          break;
        case "escape":
          sendShortcut("close");
          break;
        default:
          handled = false;
      }
      // The search box takes focus during the key, so the slash must not also be typed into it.
      if (handled) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preferences.shortcuts, compose, openCompose, change]);

  useEffect(() => {
    const open = () => setHelpOpen(true);
    window.addEventListener(OPEN_SHORTCUTS_EVENT, open);
    return () => window.removeEventListener(OPEN_SHORTCUTS_EVENT, open);
  }, []);

  const unread = inbox.data?.filter((message) => !message.seen).length ?? 0;
  const notSent = sends.data?.filter((send) => send.status === "failed").length ?? 0;
  const owner = accounts.data?.find((account) => account.is_default) ?? accounts.data?.[0];

  // The window title names the page and the unread count, so the window switcher and the taskbar show them too.
  useEffect(() => {
    const name = PAGE_NAMES[route];
    const base = name ? `${name} · ${APP_NAME}` : APP_NAME;
    document.title = unread > 0 ? `(${unread}) ${base}` : base;
  }, [route, unread]);

  // New mail is checked by a timer while the app is open, at the interval the settings choose. The timer pauses while
  // the window is hidden, so a minimised app does not keep the mail server busy.
  useEffect(() => {
    const minutes = preferences.check_every_minutes;
    if (minutes === 0) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      api
        .checkMail()
        .then((results) => {
          const news = results.reduce((total, result) => total + result.new_count, 0);
          if (news === 0) return;
          void queryClient.invalidateQueries({ queryKey: keys.inbox });
          if (preferences.notify_new_mail) toast(`${news} new ${news === 1 ? "message" : "messages"}.`, "success");
        })
        .catch(() => undefined);
    }, minutes * 60_000);
    return () => window.clearInterval(timer);
  }, [preferences.check_every_minutes, preferences.notify_new_mail, queryClient, toast]);

  const mail: NavItem[] = [
    { route: "inbox", label: "Inbox", icon: Inbox, count: unread, countWord: "unread", tone: "accent" },
    // Drafts are kept in the desktop app only, so the browser has no Drafts item.
    ...(isTauri() ? [{ route: "drafts", label: "Drafts", icon: FileText, count: storage.data?.drafts ?? 0, countWord: "saved", tone: "accent" as const }] : []),
    { route: "sent", label: "Sent", icon: Send, count: 0, countWord: "", tone: "accent" },
    { route: "not-sent", label: "Not sent", icon: MailWarning, count: notSent, countWord: "failed", tone: "danger" },
  ];
  const setup: NavItem[] = [
    { route: "accounts", label: "Accounts", icon: UserRound, count: 0, countWord: "", tone: "accent" },
    { route: "simplelogin", label: "Aliases", icon: KeyRound, count: 0, countWord: "", tone: "accent" },
  ];

  const link = (item: NavItem) => {
    const active = item.route === route;
    const Icon = item.icon;
    // A folded sidebar shows only the icon, so the name and the count move into the tooltip.
    const tooltip = item.count > 0 ? `${item.label}, ${item.count} ${item.countWord}` : item.label;
    return (
      <a
        key={item.route}
        href={`#/${item.route}`}
        aria-current={active ? "page" : undefined}
        title={collapsed ? tooltip : undefined}
        onClick={() => closeNav()}
        className={`nav-item flex items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors duration-120 ease-standard max-md:min-h-11 ${
          collapsed ? "lg:justify-center lg:px-0" : ""
        } ${active ? "bg-accent-subtle font-semibold text-accent-text" : "text-fg-muted hover:bg-neutral-subtle hover:text-fg"}`}
      >
        <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
        <span className={collapsed ? "lg:sr-only" : undefined}>{item.label}</span>
        {item.count > 0 ? (
          <>
            <span
              aria-hidden="true"
              className={`ml-auto text-xs font-semibold tabular-nums ${collapsed ? "lg:sr-only" : ""} ${
                item.tone === "danger" ? "text-danger" : "text-accent-text"
              }`}
            >
              {item.count}
            </span>
            <span className="sr-only">{`, ${item.count} ${item.countWord}`}</span>
          </>
        ) : null}
      </a>
    );
  };

  return (
    <div className="fixed inset-0 flex h-dvh flex-col overflow-hidden">
      <a
        href="#main"
        onClick={(event) => { event.preventDefault(); document.getElementById("main")?.focus(); }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-8 focus:left-8 focus:z-[70] focus:rounded-md focus:bg-surface-raised focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-fg focus:shadow-e2"
      >
        Skip to content
      </a>
      <header className="mail-header flex h-14 shrink-0 items-center gap-2 bg-canvas px-3 md:gap-3 md:px-4 lg:px-3">
        <IconButton
          id="open-navigation"
          label="Open navigation"
          icon={Menu}
          className="lg:hidden"
          aria-expanded={navOpen}
          aria-controls="app-nav"
          onClick={() => setNavOpen(true)}
        />
        <IconButton
          label={collapsed ? "Show sidebar" : "Hide sidebar"}
          icon={collapsed ? PanelLeftOpen : PanelLeftClose}
          className="max-lg:hidden"
          aria-expanded={!collapsed}
          aria-controls="app-nav"
          onClick={() => void change({ sidebar_collapsed: !collapsed })}
        />
        <div className="flex shrink-0 items-center gap-2.5 lg:pl-1">
          <span aria-hidden="true" className="grid size-7 place-items-center rounded-md bg-accent text-accent-fg max-sm:hidden">
            <Mail size={16} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <h1 className="text-reading font-semibold whitespace-nowrap text-fg max-lg:sr-only">
            AliasMail
          </h1>
        </div>
        <Button
          variant="primary"
          icon={SquarePen}
          size="md"
          aria-label="New message"
          className="shrink-0 font-semibold"
          onClick={() => openCompose()}
        >
          <span className="max-sm:sr-only">New message</span>
          {preferences.shortcuts ? <kbd aria-hidden="true" className="ml-1 rounded border border-accent-fg/40 px-1.5 font-mono text-xs max-md:hidden">
            N
          </kbd> : null}
        </Button>
        <div className="mx-auto min-w-0 flex-1 max-w-[560px]">
          <SearchBox route={route} />
        </div>
        <IconButton label="Keyboard shortcuts" icon={Keyboard} className="max-md:hidden" onClick={() => setHelpOpen(true)} />
        <IconButton
          label="Settings"
          icon={Settings}
          pressed={route === "settings"}
          onClick={() => {
            window.location.hash = "#/settings";
          }}
        />
        <a
          href="#/accounts"
          aria-label={owner ? `Manage accounts, default account ${owner.email}` : "Manage accounts"}
          title={owner ? `Default account: ${owner.email}` : "Manage accounts"}
          className="flex shrink-0 items-center gap-2 rounded-full max-sm:hidden lg:pr-1"
        >
          <span className="max-w-40 truncate text-small text-fg-muted max-xl:sr-only">{owner?.email}</span>
          <Avatar text={owner ? owner.email.slice(0, 2).toUpperCase() : ""} />
        </a>
      </header>
      {navOpen ? <div className="fixed inset-0 z-30 bg-scrim lg:hidden" onClick={() => closeNav()} /> : null}
      <div className="flex min-h-0 flex-1">
        <div
          id="app-nav"
          ref={navRef}
          role={navOpen ? "dialog" : undefined}
          aria-modal={navOpen ? true : undefined}
          aria-label={navOpen ? "Navigation" : undefined}
          className={`flex shrink-0 flex-col gap-3 overflow-y-auto bg-canvas p-3 lg:static ${
            navOpen
              ? "fixed inset-y-0 left-0 z-40 w-[280px] bg-surface-raised shadow-e3 lg:bg-canvas lg:shadow-none"
              : "w-[212px] max-lg:hidden"
          } ${collapsed ? "lg:w-[64px] lg:px-2" : "lg:w-[212px]"}`}
        >
          {navOpen ? <IconButton label="Close navigation" icon={X} className="self-end lg:hidden" onClick={() => closeNav()} /> : null}
          <nav aria-label="Mail" className="grid gap-1">
            {mail.map(link)}
          </nav>
          <p
            className={`px-3 pt-3 text-xs font-semibold tracking-[0.04em] text-fg-muted uppercase ${
              collapsed ? "lg:sr-only" : ""
            }`}
          >
            Manage
          </p>
          <nav aria-label="Setup" className="grid gap-1">
            {setup.map(link)}
          </nav>
          {isTauri() && !collapsed ? <StorageFoot /> : null}
        </div>
        <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col overflow-hidden bg-surface outline-none md:mr-3 md:mb-3 md:rounded-2xl md:shadow-e1 max-lg:md:ml-3">
          {children}
        </main>
      </div>
      <UndoSendBar />
      <ShortcutSheet open={helpOpen} enabled={preferences.shortcuts} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
