// The shared database (Firestore). One document per record, plus records/meta.
// Every save is one transaction that checks and raises meta.rev, so a save made from
// out-of-date books is redone on the latest ones instead of overwriting them.
import { initializeApp } from './vendor/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged, connectAuthEmulator } from './vendor/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator, collection, doc,
  getDoc, getDocFromServer, onSnapshot, runTransaction, serverTimestamp, updateDoc, terminate, clearIndexedDbPersistence } from './vendor/firebase-firestore.js';
import { config, emulator } from './config.js';
import { toRecords, fromRecords, changes, newState, uid } from './core.js';

const app = initializeApp(config);
const auth = getAuth(app);
const db = initializeFirestore(app, { ignoreUndefinedProperties: true, localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
if (emulator) {
  connectAuthEmulator(auth, emulator.auth, { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', emulator.firestore);
}
const META = doc(db, 'records', 'meta');
const email = () => auth.currentUser.email.toLowerCase();

let current = null; // { state, rev, revs }, where revs says which save last wrote each record
// A device can receive a save in pieces. meta holds the number of records and the sum of
// their revs, so a half-arrived set is recognised and skipped until the rest comes.
const tally = revs => ({ count: revs.size, sum: [...revs.values()].reduce((a, b) => a + b, 0) });
let waiting = [];
let stop = () => {};

// report(status, info): signed-out | loading | ready | empty | denied | error
export function start(report) {
  onAuthStateChanged(auth, user => {
    stop(); current = null;
    if (!user) return report('signed-out');
    report('loading');
    stop = onSnapshot(collection(db, 'records'), { includeMetadataChanges: true }, snap => {
      const offline = snap.metadata.fromCache;
      const docs = new Map(snap.docs.map(d => [d.id, d.data()]));
      const rev = docs.get('meta')?.rev || 0;
      if (!rev) {
        if (offline) return report('loading', { offline });
        if (current?.rev) return; // an older snapshot, just after the first save
        current = { state: newState(), rev: 0, revs: new Map() };
        return report('empty');
      }
      const changed = !current || rev > current.rev;
      if (changed) {
        const revs = new Map([...docs].filter(([id]) => id !== 'meta').map(([id, d]) => [id, d.rev]));
        const { count, sum } = docs.get('meta'), got = tally(revs);
        if (got.count !== count || got.sum !== sum) return current?.rev ? undefined : report('loading', { offline });
        current = { state: fromRecords(docs), rev, revs };
      }
      waiting = waiting.filter(w => !(rev >= w.rev && (w.done(), true)));
      report('ready', { state: current.state, changed, offline });
    }, e => report(e.code === 'permission-denied' ? 'denied' : 'error', { email: user.email, message: e.message }));
  });
}

export const signIn = () => {
  const p = new GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, p);
};
export async function leave() {
  stop();
  await signOut(auth);
  await terminate(db);
  await clearIndexedDbPersistence(db).catch(() => {}); // fails only while another tab is open
  location.reload();
}

const timeout = (ms, message) => new Promise((_, no) => setTimeout(() => no(new Error(message)), ms));
const caughtUp = rev => new Promise(done => (current.rev >= rev ? done() : waiting.push({ rev, done })));

export async function commit(change) {
  if (!navigator.onLine) throw new Error('You are offline. Connect to the internet to save.');
  if (!current) throw new Error('The books are still loading.');
  const op = uid(); // marks this save, so a retry after a lost reply is not saved twice
  let mine = null;
  const attempt = async () => {
    for (let i = 0; i < 6; i++) {
      const base = current;
      const state = structuredClone(base.state);
      const result = change(state);
      const { set, remove } = changes(base.rev ? toRecords(base.state) : new Map(), toRecords(state)); // the first save writes everything
      const stamp = { rev: base.rev + 1, by: email(), at: serverTimestamp() };
      const revs = new Map(base.revs);
      for (const [id] of set) if (id !== 'meta') revs.set(id, stamp.rev);
      for (const id of remove) revs.delete(id);
      const seen = await runTransaction(db, async tx => {
        const m = (await tx.get(META)).data();
        if (m?.op === op) return 'saved';
        if ((m?.rev || 0) !== base.rev) return m?.rev || 0;
        for (const [id, data] of set) if (id !== 'meta') tx.set(doc(db, 'records', id), { ...data, ...stamp });
        for (const id of remove) tx.delete(doc(db, 'records', id));
        tx.set(META, { ...toRecords(state).get('meta'), ...tally(revs), op, ...stamp });
        mine = { state, rev: stamp.rev, revs, result };
        return 'saved';
      }).catch(async e => {
        // Losing a race is also refused by the rules, because the rev is no longer the next one.
        if (e.code !== 'permission-denied') throw e;
        const rev = (await getDocFromServer(META)).data()?.rev || 0;
        if (rev === base.rev) throw e;
        return rev;
      });
      if (seen === 'saved') {
        if (mine.rev > current.rev) current = { state: mine.state, rev: mine.rev, revs: mine.revs };
        return { state: current.state, result: mine.result };
      }
      await caughtUp(seen); // someone else saved first: redo the change on their version
    }
    throw new Error('The books are busy. Try again.');
  };
  try {
    return await Promise.race([attempt(), timeout(25000, 'The connection is slow. Check whether this was saved before you try again.')]);
  } catch (e) {
    if (e.code === 'unavailable') throw new Error('Could not reach the database. Check your internet connection.');
    if (e.code === 'permission-denied') throw new Error('Your account is not allowed to save.');
    throw e;
  }
}

export const starter = async () => JSON.parse((await getDoc(doc(db, 'starter', 'main'))).data()?.json || 'null');
export async function people() {
  const a = (await getDoc(doc(db, 'access', 'main'))).data();
  return { ...a, me: email(), isOwner: a.owner === email() };
}
export const setPeople = emails => updateDoc(doc(db, 'access', 'main'), { emails });
