/**
 * How a record of a passkey's own store is sealed and named.
 *
 * Used twice: for the store on this device (`sealed-store.js`) and for the one
 * all devices of the passkey share (`shared-store.js`). Each derives its own
 * keys, so a record of one never opens in the other.
 */
import * as dagCbor from '@ipld/dag-cbor';
import { base64url } from 'multiformats/bases/base64';
import { deriveSubkey } from '@le-space/orbitdb-identity-provider-webauthn-did/vault';

const IV_BYTES = 12;

/** @typedef {{ iv: Uint8Array, ct: Uint8Array }} SealedRecord */

/**
 * One shelf: names and values, in the shape `@le-space/ucep` takes as a store.
 *
 * @template T
 * @typedef {{
 *   get: (name: string) => Promise<T | undefined>,
 *   set: (name: string, value: T) => Promise<void>,
 *   delete: (name: string) => Promise<void>,
 *   values: () => Promise<T[]>
 * }} Shelf
 */

/**
 * WebCrypto's types want an ArrayBuffer-backed view; the bytes here are.
 *
 * @param {Uint8Array} bytes
 * @returns {BufferSource}
 */
const buffer = (bytes) => /** @type {BufferSource} */ (bytes);

const utf8 = new TextEncoder();

/**
 * The key shelves and records are named with.
 *
 * @param {Uint8Array} prfOutput
 * @param {string} info
 */
export async function deriveNameKey(prfOutput, info) {
	const raw = await deriveSubkey(prfOutput, info);
	try {
		return await crypto.subtle.importKey(
			'raw',
			buffer(raw),
			{ name: 'HMAC', hash: 'SHA-256' },
			false,
			['sign']
		);
	} finally {
		raw.fill(0);
	}
}

/**
 * What a name looks like to whoever has no key: 43 letters that say nothing.
 *
 * @param {CryptoKey} nameKey
 * @param {string} text
 */
export async function hidden(nameKey, text) {
	const mac = await crypto.subtle.sign('HMAC', nameKey, buffer(utf8.encode(text)));
	return base64url.baseEncode(new Uint8Array(mac));
}

/**
 * The hidden names of a shelf and of the records on it.
 *
 * @param {CryptoKey} nameKey
 * @param {string} name
 */
export function shelfNames(nameKey, name) {
	const shelf = hidden(nameKey, `shelf\n${name}`);
	return {
		shelf,
		/** @param {string} key */
		id: async (key) => hidden(nameKey, `record\n${await shelf}\n${key}`)
	};
}

/**
 * @param {any} content
 * @param {CryptoKey} key
 * @param {string} place what the record is sealed for: one moved elsewhere does not open there
 * @returns {Promise<SealedRecord>}
 */
export async function seal(content, key, place) {
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const ct = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv, additionalData: buffer(utf8.encode(place)) },
		key,
		buffer(dagCbor.encode(content))
	);
	return { iv, ct: new Uint8Array(ct) };
}

/**
 * @param {SealedRecord} record
 * @param {CryptoKey} key
 * @param {string} place
 * @returns {Promise<any>} undefined for a record that was damaged or moved: it
 *   counts as not there, and the others still open
 */
export async function unseal(record, key, place) {
	try {
		const plain = await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: buffer(record.iv), additionalData: buffer(utf8.encode(place)) },
			key,
			buffer(record.ct)
		);
		return dagCbor.decode(new Uint8Array(plain));
	} catch {
		return undefined;
	}
}

/**
 * A value as it is now, and as it will be read again: later changes to the
 * object it came from do not reach it. Throws for what cannot be kept.
 *
 * @param {any} value
 * @returns {any}
 */
export const copyOf = (value) => dagCbor.decode(dagCbor.encode(withoutUndefined(value)));

/**
 * @param {any} a
 * @param {any} b both from `copyOf` or `unseal`
 */
export function sameContent(a, b) {
	const [one, other] = [dagCbor.encode(a), dagCbor.encode(b)];
	return one.length === other.length && one.every((byte, i) => byte === other[i]);
}

/**
 * dag-cbor has no `undefined`; a field that has none is a field left out.
 *
 * @param {any} value
 * @returns {any}
 */
function withoutUndefined(value) {
	if (Array.isArray(value)) return value.map(withoutUndefined);
	if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
	return Object.fromEntries(
		Object.entries(value)
			.filter(([, field]) => field !== undefined)
			.map(([name, field]) => [name, withoutUndefined(field)])
	);
}

/**
 * One thing after the other: sealing takes a moment, and two writes of one
 * name would otherwise land in the order their sealing finished.
 */
export function createTurns() {
	/** @type {Promise<unknown>} */
	let last = Promise.resolve();
	/**
	 * @template R
	 * @param {() => Promise<R>} work
	 * @returns {Promise<R>}
	 */
	return (work) => {
		const turn = last.then(work);
		last = turn.catch(() => {});
		return turn;
	};
}
