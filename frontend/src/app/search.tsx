import { createContext, useContext, useState, type ReactNode } from "react";

type SearchContextValue = { query: string; setQuery: (query: string) => void };

const SearchContext = createContext<SearchContextValue>({ query: "", setQuery: () => undefined });

export function SearchProvider({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState("");
  return <SearchContext.Provider value={{ query, setQuery }}>{children}</SearchContext.Provider>;
}

export function useSearch() {
  return useContext(SearchContext);
}

// True when the text contains every word of the query, ignoring case.
export function matches(query: string, ...fields: string[]): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fields.join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
}
