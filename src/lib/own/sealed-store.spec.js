import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDeviceStore } from './sealed-store.js';
import { forgetSession, sealedRecords } from '../storage/session-store.js';
import {
	OWN_STORE_DATABASE,
	setPersistentStorageEnabled,
	wipePersistentStorage
} from '../storage/storage-mode.js';

/** Two passkeys' PRF outputs, made up. */
const ALICE = new Uint8Array(32).fill(7);
const BOB = new Uint8Array(32).fill(8);

/** What a pairing keeps, as the library writes it: strings, numbers, bytes, a gap. */
const GRANT = {
	grantId: 'grant-of-the-address-book',
	secretHex: 'c0ffee'.repeat(10),
	scopes: ['contacts:app:read'],
	addresses: [{ peerId: '12D3KooWExample', provedAt: 1798600000000 }],
	proof: new Uint8Array([1, 2, 3]),
	expiresAt: 0,
	label: undefined
};
const KEPT = {
	grantId: GRANT.grantId,
	secretHex: GRANT.secretHex,
	scopes: GRANT.scopes,
	addresses: GRANT.addresses,
	proof: GRANT.proof,
	expiresAt: 0
};

/** @type {import('./sealed-store.js').DeviceStore[]} */
const open = [];

/**
 * @param {Uint8Array} prfOutput
 * @param {boolean} persistent
 */
async function storeOf(prfOutput, persistent) {
	const store = await openDeviceStore(prfOutput, { persistent });
	open.push(store);
	return store;
}

/** @returns {Promise<any[]>} the records as somebody reads them who has the device */
function onDisk() {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(OWN_STORE_DATABASE);
		request.onerror = () => reject(request.error);
		request.onsuccess = () => {
			const database = request.result;
			const all = database.transaction('records').objectStore('records').getAll();
			all.onsuccess = () => {
				database.close();
				resolve(all.result);
			};
		};
	});
}

/** @param {(records: IDBObjectStore) => void} change */
function changeOnDisk(change) {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(OWN_STORE_DATABASE);
		request.onerror = () => reject(request.error);
		request.onsuccess = () => {
			const database = request.result;
			const transaction = database.transaction('records', 'readwrite');
			change(transaction.objectStore('records'));
			transaction.oncomplete = () => {
				database.close();
				resolve(undefined);
			};
		};
	});
}

const databaseNames = async () => (await indexedDB.databases()).map(({ name }) => name);

/** @param {any} records every byte and letter of them, as text */
const asText = (records) =>
	JSON.stringify(records, (_, value) =>
		value instanceof Uint8Array ? new TextDecoder('latin1').decode(value) : value
	);

async function startOver() {
	await Promise.all(open.splice(0).map((store) => store.close()));
	await wipePersistentStorage();
}

beforeEach(startOver);
afterEach(startOver);

describe.each([
	['kept in this browser', true],
	['in this tab only', false]
])('the store of this device, %s', (_, persistent) => {
	it('gives back what was put in, and nothing for a name nobody used', async () => {
		const grants = (await storeOf(ALICE, persistent)).shelf('ucep/grants');
		expect(await grants.get('one')).toBeUndefined();
		expect(await grants.values()).toEqual([]);

		await grants.set('one', GRANT);
		await grants.set('two', 'a word');
		expect(await grants.get('one')).toEqual(KEPT);
		expect(await grants.get('two')).toBe('a word');
		expect(await grants.values()).toHaveLength(2);

		await grants.delete('one');
		await grants.delete('never there');
		expect(await grants.get('one')).toBeUndefined();
		expect(await grants.values()).toEqual(['a word']);
	});

	it('keeps its shelves apart', async () => {
		const store = await storeOf(ALICE, persistent);
		await store.shelf('grants').set('same name', 1);
		await store.shelf('statements').set('same name', 2);
		expect(await store.shelf('grants').values()).toEqual([1]);
		expect(await store.shelf('statements').values()).toEqual([2]);
	});

	it('shows one passkey nothing of another', async () => {
		await (await storeOf(ALICE, persistent)).shelf('grants').set('one', GRANT);
		const bobs = (await storeOf(BOB, persistent)).shelf('grants');
		expect(await bobs.get('one')).toBeUndefined();
		expect(await bobs.values()).toEqual([]);
	});

	it('ends with the last of several writes nobody waited for', async () => {
		const shelf = (await storeOf(ALICE, persistent)).shelf('grants');
		const large = { step: 1, padding: 'x'.repeat(200_000) };
		const writes = [shelf.set('one', large), shelf.set('one', { step: 2 })];
		expect(await shelf.get('one')).toEqual({ step: 2 });
		await Promise.all(writes);
	});

	it('keeps a value as it was when it was handed over', async () => {
		const shelf = (await storeOf(ALICE, persistent)).shelf('grants');
		const value = { scopes: ['read'] };
		const written = shelf.set('one', value);
		value.scopes.push('write');
		await written;
		const read = await shelf.get('one');
		read.scopes.push('delete');
		expect(await shelf.get('one')).toEqual({ scopes: ['read'] });
	});

	it('goes on after a value it cannot keep', async () => {
		const shelf = (await storeOf(ALICE, persistent)).shelf('grants');
		await expect(shelf.set('one', () => {})).rejects.toThrow();
		await shelf.set('one', 'kept');
		expect(await shelf.get('one')).toBe('kept');
	});
});

describe('the store on the device', () => {
	it('is there for the same passkey in the next session', async () => {
		const first = await storeOf(ALICE, true);
		await first.shelf('grants').set('one', GRANT);
		expect(await first.outlivesPage()).toBe(true);
		await first.close();
		expect(await (await storeOf(ALICE, true)).shelf('grants').get('one')).toEqual(KEPT);
	});

	it('shows the device neither a value, nor a name, nor a shelf', async () => {
		await (await storeOf(ALICE, true)).shelf('ucep/grants').set('sign-in|peer|contacts', GRANT);
		const records = await onDisk();
		expect(records).toHaveLength(1);
		expect(Object.keys(records[0]).sort()).toEqual(['ct', 'id', 'iv', 'shelf']);
		const text = asText(records);
		for (const word of [GRANT.secretHex, GRANT.grantId, 'secretHex', 'ucep', 'sign-in', 'contacts'])
			expect(text).not.toContain(word);
	});

	it('takes a record that was damaged, or moved to another name, for not there', async () => {
		const shelf = (await storeOf(ALICE, true)).shelf('grants');
		await shelf.set('good', 1);
		const [good] = await onDisk();
		await shelf.set('damaged', 2);
		await shelf.set('moved', 3);
		const others = (await onDisk()).filter(({ id }) => id !== good.id);
		await changeOnDisk((records) => {
			const [first, second] = others;
			records.put({ ...first, ct: first.ct.map((/** @type {number} */ byte) => byte ^ 1) });
			records.put({ ...good, id: second.id });
		});
		expect(await shelf.get('damaged')).toBeUndefined();
		expect(await shelf.get('moved')).toBeUndefined();
		expect(await shelf.values()).toEqual([1]);
	});

	it('goes with "keep nothing", also while a session has it open, which then keeps to its tab', async () => {
		const store = await storeOf(ALICE, true);
		await store.shelf('grants').set('one', GRANT);
		const { deleted } = await wipePersistentStorage();
		expect(deleted).toContain(OWN_STORE_DATABASE);

		await store.shelf('grants').set('two', 'still needed');
		expect(await store.shelf('grants').values()).toEqual(['still needed']);
		expect(await store.outlivesPage()).toBe(false);
		expect(await databaseNames()).not.toContain(OWN_STORE_DATABASE);
	});

	it('makes no database before it is used', async () => {
		await storeOf(ALICE, true);
		expect(await databaseNames()).not.toContain(OWN_STORE_DATABASE);
	});
});

describe('the store in the tab', () => {
	it('writes nothing to the device, and is as sealed as there', async () => {
		const store = await storeOf(ALICE, false);
		await store.shelf('grants').set('one', GRANT);
		expect(await store.outlivesPage()).toBe(false);
		expect(await databaseNames()).not.toContain(OWN_STORE_DATABASE);
		const held = [...sealedRecords].map(([shelf, records]) => [shelf, ...records]);
		expect(held).toHaveLength(1);
		expect(asText(held)).not.toContain(GRANT.secretHex);
	});

	it('is empty once the session is forgotten', async () => {
		const shelf = (await storeOf(ALICE, false)).shelf('grants');
		await shelf.set('one', GRANT);
		forgetSession();
		expect(await shelf.values()).toEqual([]);
	});

	it('is where things go when the browser refuses a database', async () => {
		const original = indexedDB.open;
		indexedDB.open = () => {
			throw new Error('denied');
		};
		try {
			const store = await storeOf(ALICE, true);
			await store.shelf('grants').set('one', GRANT);
			expect(await store.shelf('grants').get('one')).toEqual(KEPT);
			expect(await store.outlivesPage()).toBe(false);
		} finally {
			indexedDB.open = original;
		}
	});

	it('follows the choice on the start card when nothing else is said', async () => {
		setPersistentStorageEnabled(true);
		const kept = await openDeviceStore(ALICE);
		open.push(kept);
		expect(await kept.outlivesPage()).toBe(true);
		setPersistentStorageEnabled(false);
		const dropped = await openDeviceStore(ALICE);
		open.push(dropped);
		expect(await dropped.outlivesPage()).toBe(false);
	});
});
