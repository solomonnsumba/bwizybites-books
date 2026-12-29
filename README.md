# Bwizy Bites Books

Bookkeeping for a small bakery: invoices, receipts, expenses, cash accounts and reports. A static web app on GitHub Pages with a Firebase (Firestore) database.

## Where the data lives

- The books are in Firestore, shared by everyone who has access. Each device keeps a copy for reading offline. Saving needs the internet.
- People sign in with Google. `firestore.rules` lets in only the addresses listed in the database, which the owner manages under **Settings > Who can open the books**.
- The values in `docs/config.js` identify the project. They are public by design and give no access on their own.
- The free Firebase plan has no automatic backups. Use **Settings > Download backup**.

## Work on it

    npm test
    npm start      # http://localhost:8123

Sign-in works only on the live address, because localhost is not an authorised domain.

- `docs/core.js`: accounting engine
- `docs/cloud.js`: database and sign-in
- `docs/app.js`: interface
- `docs/pdf.js`: the PDF that is shared on WhatsApp
- `docs/vendor/`: Firebase web SDK 13.5.1 (only its import paths changed), jsPDF 4.2.1, and a subset of Noto Sans (SIL Open Font License)

Every save is a transaction that raises `records/meta.rev` by one. This keeps invoice numbers unique and stops devices overwriting each other. The rules enforce it. `firestore.rules` is not deployed by a push: publish changes in the Firebase console under Firestore > Rules.
