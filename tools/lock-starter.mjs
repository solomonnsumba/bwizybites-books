// Encrypts private/BwizyBites-starter.json into docs/starter.enc using private/access-code.txt.
// Makes a random 100-bit code if there is none. Both private files are gitignored.
import fs from 'node:fs';
import { randomInt } from 'node:crypto';
import { lock, unlock } from '../docs/vault.js';
const at = p => new URL('../' + p, import.meta.url);
if (!fs.existsSync(at('private/access-code.txt'))) {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code = Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => abc[randomInt(32)]).join('')).join('-');
  fs.writeFileSync(at('private/access-code.txt'), code + '\n', { mode: 0o600 });
}
const code = fs.readFileSync(at('private/access-code.txt'), 'utf8').trim();
if (code.replace(/[^A-Za-z0-9]/g, '').length < 16) throw new Error('Use a random code of at least 16 letters and digits.');
const text = JSON.stringify(JSON.parse(fs.readFileSync(at('private/BwizyBites-starter.json'), 'utf8')));
const out = await lock(text, code);
if (await unlock(out, code) !== text) throw new Error('Check failed.');
fs.writeFileSync(at('docs/starter.enc'), out);
console.log('Wrote docs/starter.enc');
