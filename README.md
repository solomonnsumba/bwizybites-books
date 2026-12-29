# Bwizy Bites Books

Bookkeeping for a small bakery: invoices, receipts, expenses, cash accounts and reports. It is a static web app with no server and no dependencies.

## Where the data lives

- Books are saved in the browser on each device. Devices do not sync. Use **Settings > Download backup** often.
- `docs/starter.enc` holds the starting books, encrypted with an access code (PBKDF2-SHA256, AES-256-GCM). The code is not in this repository.
- The code protects the published file. On a device that is already set up, the lock screen only hides the books, so keep the device itself locked.

## Work on it

    npm test
    npm start      # http://localhost:8123

`docs/core.js` is the accounting engine, `docs/app.js` the interface and `docs/vault.js` the encryption.

To publish new starting books or change the code, edit the files in `private/` (gitignored), run `node tools/lock-starter.mjs`, then commit `docs/starter.enc`. This does not change books already open on a device. Old versions stay in git history and still open with the old code.
