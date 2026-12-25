export type ChipState = "creating" | "ready" | "reused" | "refused" | "invalid";

export type Chip = {
  id: string;
  text: string;
  name: string;
  address: string;
  state: ChipState;
  reverse?: string;
  reason?: string;
};

// Mirrors the server's parse: "Name <address>" or a bare address. Anything else is not an address.
export function parseEntry(text: string): { name: string; address: string } | null {
  const trimmed = text.trim();
  const angled = /^(.*)<([^<>\s]+@[^<>\s]+)>$/.exec(trimmed);
  if (angled) {
    return { name: angled[1].trim().replace(/^"|"$/g, ""), address: angled[2].toLowerCase() };
  }
  if (/^[^\s@<>]+@[^\s@<>]+$/.test(trimmed)) {
    return { name: "", address: trimmed.toLowerCase() };
  }
  return null;
}

export function isSendable(chip: Chip): boolean {
  return chip.state === "ready" || chip.state === "reused";
}

export function blockedChips(chips: Chip[]): Chip[] {
  return chips.filter((chip) => !isSendable(chip));
}

export function chipLabel(chip: Chip): string {
  return chip.name ? `${chip.name} <${chip.address}>` : chip.address;
}

// The addresses a saved draft keeps, one to a line, become the list a window opens with.
export function addressesOf(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}
