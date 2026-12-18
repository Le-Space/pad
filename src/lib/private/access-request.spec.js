import { describe, expect, it } from 'vitest';
import { Identities, KeyStore, MemoryStorage } from '@orbitdb/core';
import * as dagCbor from '@ipld/dag-cbor';
import { base58btc } from 'multiformats/bases/base58';
import {
	ACCESS_CODE_CHARS,
	MAX_REQUEST_BYTES,
	accessCode,
	makeRequest,
	readRequest,
	requestTopic
} from './access-request.js';
import { AGREEMENT_PUBLIC_KEY_BYTES } from './sealing.js';
import { fileIdentityBlock } from '../identity/identity-documents.js';

const ADDRESS = '/orbitdb/zdpuAoFkC5QhuWmNNnszhYpYYq3rWmcEcjqn9ZR9HjAYuUXoU';
const OTHER = '/orbitdb/zdpuB2X9tq8jqhrA1Y4xGUzMSp6U9pQ5ftZXsTuC7mRWNi4e3';

/** A public agreement key: its bytes only have to be the right number. */
const publicKeyOf = (/** @type {number} */ seed) =>
	new Uint8Array(AGREEMENT_PUBLIC_KEY_BYTES).fill(seed);

/** One browser's identities, as OrbitDB gives them, with a document store of their own. */
async function browser() {
	const storage = await MemoryStorage();
	const identities = await Identities({
		keystore: await KeyStore({ storage: await MemoryStorage() }),
		storage
	});
	/** @type {Map<string, Uint8Array>} */
	const blocks = new Map();
	const blockstore = {
		has: async (/** @type {any} */ cid) => blocks.has(String(cid)),
		put: async (/** @type {any} */ cid, /** @type {Uint8Array} */ bytes) => {
			blocks.set(String(cid), bytes);
		}
	};
	/**
	 * Filed where `getIdentity` finds it, as Helia's blockstore is for a node.
	 *
	 * @param {Uint8Array} document
	 */
	const file = async (document) => {
		const cid = await fileIdentityBlock(blockstore, document);
		if (!cid) return null;
		const hash = cid.toString(base58btc);
		await storage.put(hash, document);
		return hash;
	};
	return { identities, file };
}

/** The checks a creator's browser makes; any identity may ask in these tests. */
async function creator() {
	const { identities, file } = await browser();
	return {
		/** @param {unknown} bytes @param {string} [address] */
		read: (bytes, address = ADDRESS) =>
			readRequest(bytes, { address, identities, file, accept: () => true })
	};
}

async function asker(/** @type {string} */ id) {
	const { identities } = await browser();
	return identities.createIdentity({ id });
}

describe('a request to be let in', () => {
	it('travels on a topic of the project, which no relay reads as a database', () => {
		expect(requestTopic(ADDRESS)).toBe(
			'pad/requests/v1/zdpuAoFkC5QhuWmNNnszhYpYYq3rWmcEcjqn9ZR9HjAYuUXoU'
		);
		expect(requestTopic(OTHER)).not.toBe(requestTopic(ADDRESS));
		expect(requestTopic(ADDRESS).startsWith('/orbitdb/')).toBe(false);
	});

	it('reaches the creator as who asked, under which name, with which key', async () => {
		const bob = await asker('bob');
		const bytes = await makeRequest({
			address: ADDRESS,
			identity: bob,
			name: 'Bob',
			publicKey: publicKeyOf(2),
			at: 1765700000000
		});

		expect(await (await creator()).read(bytes)).toEqual({
			did: bob.id,
			name: 'Bob',
			publicKey: publicKeyOf(2),
			at: 1765700000000
		});
	});

	it('is refused for another project', async () => {
		const bob = await asker('bob');
		const bytes = await makeRequest({
			address: OTHER,
			identity: bob,
			name: 'Bob',
			publicKey: publicKeyOf(2)
		});

		expect(await (await creator()).read(bytes)).toBeNull();
	});

	it('is refused when anything signed was changed: name, key, DID, time', async () => {
		const bob = await asker('bob');
		const mallory = await asker('mallory');
		const bytes = await makeRequest({
			address: ADDRESS,
			identity: bob,
			name: 'Bob',
			publicKey: publicKeyOf(2),
			at: 1765700000000
		});
		const value = /** @type {any} */ (dagCbor.decode(bytes));
		const changed = (/** @type {Record<string, unknown>} */ fields) =>
			dagCbor.encode({ ...value, request: { ...value.request, ...fields } });
		const reader = await creator();

		expect(await reader.read(changed({ name: 'Alice' }))).toBeNull();
		expect(await reader.read(changed({ publicKey: publicKeyOf(6) }))).toBeNull();
		expect(await reader.read(changed({ at: 1765700000001 }))).toBeNull();
		// Bob's signature, under Mallory's identity document.
		expect(
			await reader.read(
				dagCbor.encode({
					...value,
					request: { ...value.request, did: mallory.id },
					identity: mallory.bytes
				})
			)
		).toBeNull();
	});

	it('is refused when signed by an identity other than the one it carries', async () => {
		const bob = await asker('bob');
		const mallory = await asker('mallory');
		// Mallory signs a request that names Bob and carries Bob's document.
		const forged = await makeRequest({
			address: ADDRESS,
			identity: {
				id: bob.id,
				bytes: bob.bytes,
				sign: (/** @type {any} */ _, /** @type {Uint8Array} */ data) => mallory.sign(mallory, data)
			},
			name: 'Bob',
			publicKey: publicKeyOf(6)
		});

		expect(await (await creator()).read(forged)).toBeNull();
	});

	it('is refused from an identity the creator does not accept, such as one without a passkey', async () => {
		const bob = await asker('bob');
		const { identities, file } = await browser();
		const bytes = await makeRequest({
			address: ADDRESS,
			identity: bob,
			name: 'Bob',
			publicKey: publicKeyOf(2)
		});

		// The default accepts passkey identities only; this test identity is not one.
		expect(await readRequest(bytes, { address: ADDRESS, identities, file })).toBeNull();
	});

	it('refuses anything malformed or oversized, without throwing', async () => {
		const reader = await creator();
		const bob = await asker('bob');
		const bytes = await makeRequest({
			address: ADDRESS,
			identity: bob,
			name: 'Bob',
			publicKey: publicKeyOf(2)
		});
		const value = /** @type {any} */ (dagCbor.decode(bytes));

		expect(await reader.read(new Uint8Array([1, 2, 3]))).toBeNull();
		expect(await reader.read('not bytes')).toBeNull();
		expect(await reader.read(new Uint8Array(MAX_REQUEST_BYTES + 1))).toBeNull();
		expect(await reader.read(dagCbor.encode({ ...value, v: 2 }))).toBeNull();
		expect(await reader.read(dagCbor.encode({ ...value, signature: 'not hex' }))).toBeNull();
		expect(await reader.read(dagCbor.encode({ ...value, identity: 'no bytes' }))).toBeNull();
		expect(
			await reader.read(
				dagCbor.encode({ ...value, request: { ...value.request, publicKey: new Uint8Array(32) } })
			)
		).toBeNull();
		// A name that cleaning would change was not written by `makeRequest`.
		expect(
			await reader.read(dagCbor.encode({ ...value, request: { ...value.request, name: ' Bob‮ ' } }))
		).toBeNull();
		await expect(
			makeRequest({ address: ADDRESS, identity: bob, name: 'Bob', publicKey: new Uint8Array(32) })
		).rejects.toThrow();
	});

	it('carries the name cleaned, and no name as null', async () => {
		const bob = await asker('bob');
		const reader = await creator();

		const named = await makeRequest({
			address: ADDRESS,
			identity: bob,
			name: '  Bob \n the builder ',
			publicKey: publicKeyOf(2)
		});
		const nameless = await makeRequest({
			address: ADDRESS,
			identity: bob,
			name: null,
			publicKey: publicKeyOf(2)
		});

		expect((await reader.read(named))?.name).toBe('Bob the builder');
		expect((await reader.read(nameless))?.name).toBeNull();
	});
});

describe('the code both screens show', () => {
	it('is the end of the DID, in groups of four, ending in what the author colours show', () => {
		const did = 'did:key:zDnaeWzqv7Gk3kq3tS2bQ8LmXwYk1Rk9nHq4TzJ5f6P1vRdA';
		expect(accessCode(did)).toBe('nHq4 TzJ5 f6P1 vRdA');
		expect(accessCode(did).replaceAll(' ', '')).toBe(did.slice(-ACCESS_CODE_CHARS));
		expect(accessCode(did).split(' ')).toHaveLength(ACCESS_CODE_CHARS / 4);
		expect(accessCode(did).replaceAll(' ', '').endsWith(did.slice(-8))).toBe(true);
	});
});
