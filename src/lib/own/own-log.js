/**
 * The log `shared-store.js` keeps its records in: an OrbitDB database that
 * one passkey's devices, and nobody else, write to.
 *
 * It has a writer of its own. Entries in a project are signed as the passkey's
 * DID; signed that way here, the database would name the DID to everyone who
 * sees its address, and a browser that only reads would be announced by it
 * (docs/threat-model.md, "Being announced by reading"). So the key that signs
 * here is derived from the passkey's PRF output and names nobody. That takes
 * an OrbitDB of its own, on the same node: one instance writes as one identity.
 *
 * Every device derives the same key, name and controller, and so opens the
 * same address without having been told it.
 */
import { IPFSAccessController, createOrbitDB } from '@orbitdb/core';
import { createMemoryIdentities } from '../storage/memory-identities.js';
import { keepLogsWhereTheChoiceSays } from '../storage/keep-logs-in-memory.js';
import { getPersistentStorageEnabled, PERSISTENT_STORAGE_PATHS } from '../storage/storage-mode.js';

/** What the key is filed under in a keystore that holds nothing else. */
const WRITER = 'own-log';

/**
 * @param {any} helia
 * @param {{ name: string, signingKey: Uint8Array }} keys
 * @returns {Promise<import('./shared-store.js').OwnLog>}
 */
export async function openOwnLog(helia, { name, signingKey }) {
	const identities = await createMemoryIdentities(helia);
	const { keystore } = identities;
	await keystore.addKey(WRITER, { privateKey: signingKey });
	// OrbitDB signs the identity with one key and the entries with another,
	// filed under the identity's id, which it makes up when it finds none. Both
	// are this key, so every device has the very same identity document and none
	// has to fetch it from another.
	const id = await publicKeyHex(keystore);
	await keystore.addKey(id, { privateKey: signingKey });
	const identity = await identities.createIdentity({ id: WRITER });

	const orbitdb = keepLogsWhereTheChoiceSays(
		await createOrbitDB({
			ipfs: helia,
			// @ts-expect-error `identities` is a documented option the bundled types omit
			identities,
			identity,
			...(getPersistentStorageEnabled() ? { directory: PERSISTENT_STORAGE_PATHS.orbitdb } : {})
		})
	);

	/** @type {any} */
	let db;
	try {
		db = await orbitdb.open(name, {
			type: 'events',
			create: true,
			sync: true,
			AccessController: IPFSAccessController({ write: [identity.id] })
		});
	} catch (error) {
		await orbitdb.stop();
		throw error;
	}

	let answered = false;
	/** @type {Set<() => void>} */
	const waiting = new Set();
	db.events.on('join', () => {
		answered = true;
		for (const tell of waiting) tell();
	});

	return {
		append: (value) => db.add(value),
		entries: async () => {
			const entries = [];
			for await (const { hash, payload } of db.log.iterator())
				entries.push({ hash, value: payload.value });
			return entries;
		},
		onEntry: (listener) => void db.events.on('update', listener),
		heard: (timeoutMs) => {
			if (answered) return Promise.resolve(true);
			return new Promise((resolve) => {
				const done = () => {
					clearTimeout(timer);
					waiting.delete(done);
					resolve(answered);
				};
				const timer = setTimeout(done, timeoutMs);
				waiting.add(done);
			});
		},
		describe: async () => ({
			address: String(db.address),
			writers: [...db.access.write],
			heads: (await db.log.heads()).map((/** @type {{ hash: string }} */ { hash }) => hash)
		}),
		close: async () => {
			for (const tell of waiting) tell();
			// Closes the database too. The node stays: the project runs on it.
			await orbitdb.stop();
		}
	};
}

/** @param {any} keystore */
async function publicKeyHex(keystore) {
	const { raw } = (await keystore.getKey(WRITER)).publicKey;
	return Array.from(raw, (/** @type {number} */ byte) => byte.toString(16).padStart(2, '0')).join(
		''
	);
}
