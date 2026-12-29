// Encrypts the starter books with the access code: PBKDF2-SHA256 then AES-256-GCM.
// The encrypted file is public, so the code must be long and random.
const ROUNDS = 1_000_000;
const clean = code => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
async function key(code, salt, use) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(clean(code)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, raw, { name: 'AES-GCM', length: 256 }, false, [use]);
}
export async function lock(text, code) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(code, salt, 'encrypt'), new TextEncoder().encode(text)));
  const out = new Uint8Array(28 + body.length);
  out.set(salt); out.set(iv, 16); out.set(body, 28);
  return out;
}
export async function unlock(bytes, code) {
  const k = await key(code, bytes.slice(0, 16), 'decrypt');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(16, 28) }, k, bytes.slice(28)));
}
