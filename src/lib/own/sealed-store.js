/**
 * What pad keeps for one person on this device, sealed under their passkey.
 *
 * A project belongs to everyone who has its link. This store belongs to one
 * passkey on one device: nothing in it is replicated, and no other browser or
 * relay is asked for it. What all devices of the passkey are to have goes into
 * `shared-store.js` instead.
 *
 * Where it lives follows the choice on the start card, like everything else:
 *
 * - **Kept in this browser**: IndexedDB, in a database of its own.
 * - **Keep nothing**: this tab. A reload starts with an empty store.
 *
 * Both hold the same sealed records, so neither has the plain text. A record
 * is `{ iv, ct }` under a shelf and a name, and both of those are HMACs: who
 * reads the database sees how many records there are, how large each one is
 * and which lie on one shelf, but not what a shelf or a record is called, nor
 * whose it is. The keys come from the passkey's PRF output, so every session
 * derives them again and none of them is stored.
 *
 * What this does not do: notice a record that was put back to an older state,
 * or taken away, by somebody who can write to this browser's profile. And
 * deleting a record tells the browser to drop it; when the bytes leave the
 * disk is the browser's business.
 */
import { deriveAesKey } from '@le-space/orbitdb-identity-provider-webauthn-did/vault';
import { sealedRecords } from '../storage/session-store.js';
import { getPersistentStorageEnabled, OWN_STORE_DATABASE } from '../storage/storage-mode.js';
import { copyOf, createTurns, deriveNameKey, seal, shelfNames, unseal } from './sealing.js';

/** What the two keys are derived under. Changing either one empties every store. */
const SEAL_INFO = 'pad/own-store/seal/v1';
const NAME_INFO = 'pad/own-store/name/v1';

const RECORDS = 'records';

/** @typedef {import('./sealing.js').SealedRecord} SealedRecord */

/**
 * Where sealed records lie. `shelf` and `id` are HMACs already.
 *
 * @typedef {{
 *   get: (shelf: string, id: string) => Promise<SealedRecord | undefined>,
 *   put: (shelf: string, id: string, record: SealedRecord) => Promise<void>,
 *   remove: (shelf: string, id: string) => Promise<void>,
 *   all: (shelf: string) => Promise<{ id: string, record: SealedRecord }[]>
 * }} Records
 */

/**
 * @typedef {{
 *   shelf: <T = any>(name: string) => import('./sealing.js').Shelf<T>,
 *   outlivesPage: () => Promise<boolean>,
 *   close: () => Promise<void>
 * }} DeviceStore `outlivesPage` says whether what is written is there after a
 *   reload: no when nothing is to be kept, and no when the browser refused
 */

/**
 * @param {string} shelf
 * @param {string} id
 */
const placeOf = (shelf, id) => `pad/own-store/v1\n${shelf}\n${id}`;

/**
 * Open the store of the passkey that gave `prfOutput`. The bytes are not kept;
 * the caller wipes them once this has resolved. Nothing is written, and no
 * database is made, before the store is first used.
 *
 * @param {Uint8Array} prfOutput
 * @param {{ persistent?: boolean }} [options] what the start card was answered with
 * @returns {Promise<DeviceStore>}
 */
export async function openDeviceStore(
	prfOutput,
	{ persistent = getPersistentStorageEnabled() } = {}
) {
	const [sealKey, nameKey] = await Promise.all([
		deriveAesKey(prfOutput, SEAL_INFO),
		deriveNameKey(prfOutput, NAME_INFO)
	]);

	/** @type {Promise<{ records: Records, kept: boolean, close: () => void }> | null} */
	let opened = null;
	const place = () => (opened ??= persistent ? onDevice() : Promise.resolve(inTab()));
	const inTurn = createTurns();

	return {
		shelf: (name) => {
			const names = shelfNames(nameKey, name);
			const find = (/** @type {string} */ key) =>
				Promise.all([place(), names.shelf, names.id(key)]);

			return {
				get: (key) =>
					inTurn(async () => {
						const [{ records }, shelf, id] = await find(key);
						const record = await records.get(shelf, id);
						return record && (await unseal(record, sealKey, placeOf(shelf, id)))?.value;
					}),
				// `async`, so that a value that cannot be kept is a rejection. It is
				// copied before the first wait: what counts is the value as it was
				// when it was handed over.
				set: async (key, value) => {
					const content = copyOf({ value });
					return inTurn(async () => {
						const [{ records }, shelf, id] = await find(key);
						await records.put(shelf, id, await seal(content, sealKey, placeOf(shelf, id)));
					});
				},
				delete: (key) =>
					inTurn(async () => {
						const [{ records }, shelf, id] = await find(key);
						await records.remove(shelf, id);
					}),
				values: () =>
					inTurn(async () => {
						const [{ records }, shelf] = await Promise.all([place(), names.shelf]);
						const all = await Promise.all(
							(await records.all(shelf)).map(({ id, record }) =>
								unseal(record, sealKey, placeOf(shelf, id))
							)
						);
						return all.filter((one) => one !== undefined).map(({ value }) => value);
					})
			};
		},
		outlivesPage: async () => persistent && (await place()).kept,
		close: () =>
			inTurn(async () => {
				if (opened) (await opened).close();
			})
	};
}

/** Records that die with the tab, or with `forgetSession()`. */
function inTab() {
	/** @param {string} shelf */
	const on = (shelf) => {
		const there = sealedRecords.get(shelf) ?? new Map();
		sealedRecords.set(shelf, there);
		return there;
	};
	return {
		kept: false,
		close: () => {},
		/** @type {Records} */
		records: {
			get: async (shelf, id) => on(shelf).get(id),
			put: async (shelf, id, record) => void on(shelf).set(id, record),
			remove: async (shelf, id) => void on(shelf).delete(id),
			all: async (shelf) => [...on(shelf)].map(([id, record]) => ({ id, record }))
		}
	};
}

/**
 * Records in this browser's IndexedDB. Falls back to the tab where the
 * browser refuses (some private modes do), as `remember()` does.
 */
async function onDevice() {
	/** @type {IDBDatabase} */
	let database;
	try {
		database = await openDatabase();
	} catch {
		return inTab();
	}

	const tab = inTab();
	const place = {
		kept: true,
		close: () => database.close(),
		/** @type {Records} */
		records: {
			get: (shelf, id) => run('readonly', (store) => store.get([shelf, id])),
			put: (shelf, id, { iv, ct }) =>
				run('readwrite', (store) => store.put({ shelf, id, iv, ct })).then(() => {}),
			remove: (shelf, id) => run('readwrite', (store) => store.delete([shelf, id])),
			all: async (shelf) =>
				// An array sorts after every string: all of this shelf, nothing else.
				(
					await run('readonly', (store) => store.getAll(IDBKeyRange.bound([shelf], [shelf, []])))
				).map((/** @type {SealedRecord & { id: string }} */ { id, iv, ct }) => ({
					id,
					record: { iv, ct }
				}))
		}
	};

	/**
	 * @param {IDBTransactionMode} mode
	 * @param {(store: IDBObjectStore) => IDBRequest} ask
	 * @returns {Promise<any>} the answer, once the transaction is through
	 */
	function run(mode, ask) {
		return new Promise((resolve, reject) => {
			const transaction = database.transaction(RECORDS, mode, { durability: 'strict' });
			const request = ask(transaction.objectStore(RECORDS));
			transaction.oncomplete = () => resolve(request.result);
			transaction.onerror = () => reject(transaction.error);
			transaction.onabort = () => reject(transaction.error);
		});
	}

	// Another tab was told to keep nothing and deletes what was written. Let go
	// at once, or the deletion waits for this tab; and do not write it again:
	// what this session still needs stays in the tab.
	database.onversionchange = () => {
		database.close();
		place.kept = false;
		place.records = tab.records;
	};

	return place;
}

/** @returns {Promise<IDBDatabase>} */
function openDatabase() {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(OWN_STORE_DATABASE, 1);
		request.onupgradeneeded = () =>
			request.result.createObjectStore(RECORDS, { keyPath: ['shelf', 'id'] });
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}
