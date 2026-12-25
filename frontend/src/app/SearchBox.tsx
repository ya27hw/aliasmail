import { useState } from "react";
import { Search, X } from "lucide-react";
import { IconButton, Input } from "../components/ui";
import { useSearch } from "./search";

export function SearchBox({ route }: { route: string }) {
  const { query, setQuery } = useSearch();
  const [pending, setPending] = useState("");
  const inline = ["inbox", "sent", "not-sent"].includes(route);
  const value = inline ? query : pending;
  const update = inline ? setQuery : setPending;
  const clear = () => {
    update("");
    document.getElementById("mail-search")?.focus();
  };
  return (
    <div className="relative">
      <Input
        id="mail-search"
        type="search"
        aria-label="Search mail"
        title={inline ? "Search the loaded messages in this list" : "Press Enter to search the Inbox"}
        placeholder={inline ? "Search loaded mail" : "Search inbox ↵"}
        leadingIcon={Search}
        value={value}
        onChange={(event) => update(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") clear();
          if (!inline && event.key === "Enter" && pending.trim()) {
            setQuery(pending);
            setPending("");
            window.location.hash = "#/inbox";
          }
        }}
        className="min-w-0 pr-10 !rounded-full !bg-surface [&::-webkit-search-cancel-button]:appearance-none"
      />
      {value ? (
        <IconButton label="Clear search" icon={X} className="absolute right-1 top-1/2 -translate-y-1/2" onClick={clear} />
      ) : null}
    </div>
  );
}
