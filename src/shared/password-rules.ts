// Used by the page, which shows the rules, and by the server, which enforces them.
const RULES: [text: string, ok: (password: string, username: string) => boolean][] = [
  ['At least 10 characters', (p) => p.length >= 10],
  ['Lowercase and uppercase English letters', (p) => /[a-z]/.test(p) && /[A-Z]/.test(p)],
  ['A digit', (p) => /\d/.test(p)],
  ['A symbol, such as ! or #', (p) => /[^\p{L}\p{N}\s]/u.test(p)],
  ['Not the username, and not a few characters repeated', (p, username) => new Set(p).size >= 6 && !(username && p.toLowerCase().includes(username.toLowerCase()))],
];

export const passwordRules = (password: string, username: string) => RULES.map(([text, ok]) => ({ text, ok: ok(password, username) }));
export const isStrongPassword = (password: string, username: string) => RULES.every(([, ok]) => ok(password, username));

// Without look-alikes such as 0 and O or 1 and l.
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!#$%&*+-=?@_';

/** 16 random characters, about 97 bits. Draws again until every rule holds, so no position is predictable. */
export function generatePassword(username: string): string {
  for (;;) {
    let password = '';
    while (password.length < 16) {
      const n = crypto.getRandomValues(new Uint8Array(1))[0];
      // Higher bytes are dropped; a plain remainder would favour the first characters.
      if (n < 256 - (256 % ALPHABET.length)) password += ALPHABET[n % ALPHABET.length];
    }
    if (isStrongPassword(password, username)) return password;
  }
}
