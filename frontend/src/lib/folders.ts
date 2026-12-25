// IMAP folder names are written in "modified UTF-7" (RFC 3501, section 5.1.3). This turns a name into the text to show.
// The name the server gave stays as it is, because EXAMINE and the stored folder both use it.
export function folderLabel(name: string): string {
  let shown = "";
  let index = 0;
  while (index < name.length) {
    if (name[index] !== "&") {
      shown += name[index];
      index += 1;
      continue;
    }
    const end = name.indexOf("-", index);
    if (end === -1) return shown + name.slice(index);
    const chunk = name.slice(index + 1, end);
    shown += chunk === "" ? "&" : (decodeChunk(chunk) ?? name.slice(index, end + 1));
    index = end + 1;
  }
  return shown;
}

// A chunk is UTF-16 in base64, with "," in place of "/". The bytes are read two at a time.
function decodeChunk(chunk: string): string | null {
  const base64 = chunk.replace(/,/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  let bytes: string;
  try {
    bytes = atob(padded);
  } catch {
    return null;
  }
  if (bytes.length % 2 !== 0) return null;
  let text = "";
  for (let index = 0; index < bytes.length; index += 2) {
    text += String.fromCharCode((bytes.charCodeAt(index) << 8) | bytes.charCodeAt(index + 1));
  }
  return text;
}

// The roles whose folders hold copies of messages from other folders. Gmail's All Mail and Starred are two examples.
// A message is stored once even when a copy of it is in two checked folders.
const COPY_ROLES = new Set(["All", "Flagged", "Important"]);

export function holdsCopies(specialUse: string): boolean {
  return COPY_ROLES.has(specialUse);
}
