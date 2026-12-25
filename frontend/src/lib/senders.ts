// SimpleLogin writes the real sender into the From name as "Name - sender(a)domain", or as "sender(a)domain" when the
// sender has no name. The From address is a reverse alias whose local part starts with the sender's address, so both
// must hold before the name is trusted. Mail sent directly cannot pose as a SimpleLogin sender this way.
const WITH_NAME = /^(.*\S)\s+-\s+(\S+\(a\)\S+)$/;
const ALONE = /^\S+\(a\)\S+$/;

export type Sender = { name: string; address: string };

export function senderOf(fromName: string, fromAddress: string): Sender {
  const name = fromName.trim();
  const withName = WITH_NAME.exec(name);
  const encoded = withName ? withName[2] : name;
  if (ALONE.test(encoded)) {
    const address = encoded.replace(/\(a\)/g, "@");
    if (isReverseAliasOf(address, fromAddress)) {
      return { name: withName ? withName[1] : address, address };
    }
  }
  return { name: name || fromAddress, address: fromAddress };
}

// SimpleLogin's reverse alias starts with the sender's address, with "@" and "." turned into "_".
function isReverseAliasOf(address: string, fromAddress: string): boolean {
  const prefix = address.replace("@", "_at_").replace(/\./g, "_").toLowerCase();
  return fromAddress.split("@", 1)[0].toLowerCase().startsWith(prefix);
}
