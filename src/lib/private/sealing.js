/**
 * Sealing a private project's entries, and handing its key to a member.
 *
 * A private project has one key at a time, its project key, for one epoch.
 * Every entry is sealed with it before it reaches the log:
 *
 *     { v: 1, sealed: { epoch: 0, iv: Uint8Array(12), ct: Uint8Array } }
 *
 * `ct` is AES-GCM over the entry an open project would carry (`entry.js`),
 * encoded as dag-cbor. The additional data names the project and the epoch,
 * so a sealed entry copied into another project, or relabelled with another
 * epoch, does not open.
 *
 * The key reaches a member as a grant, an entry of its own that is not sealed:
 *
 *     { v: 1, grant: { epoch: 0, to: 'did:key:…', envelope: { v: 2, kem: 'x-wing', enc, ct },
 *                      publicKey: Uint8Array(1216) } }
 *
 * The envelope is the provider's hand-over (`./vault/handover`, HPKE with
 * X-Wing, decided in Le-Space/orbitdb-identity-provider-webauthn-did#113),
 * sealed to the member's agreement key and bound to this project, this epoch
 * and this member. The member's agreement key comes from their passkey's PRF
 * output, so it is never stored: every session derives it again (decided for
 * milestone 4: private projects only with a passkey that has PRF).
 *
 * `publicKey` is the member's agreement key, the one the envelope is sealed
 * to. It is public, and it is kept so that the creator can seal the key of a
 * later epoch to the same member without asking them again (step 3). Grants
 * written before step 2 have none.
 *
 * What stays readable, to a relay and to anyone with the address: that an
 * entry is sealed, its epoch, its size, who signed it and when; and for a
 * grant, whose it is.
 */
import * as dagCbor from '@ipld/dag-cbor';
import {
	deriveAgreementKey,
	openSealed,
	sealFor
} from '@le-space/orbitdb-identity-provider-webauthn-did/vault/handover';
import { MAX_UPDATE_BYTES } from '../project/entry.js';

export const SEALED_VERSION = 1;

/** What a passkey's agreement key for pad is derived under. Changing it locks every member out. */
export const AGREEMENT_INFO = 'pad/project-key-agreement/v2';

/** What a grant's envelope is sealed under; the slot names project, epoch and member. */
const GRANT_LABEL = 'pad/project-key/v1';

const KEY_BYTES = 32;

/** The public half of an X-Wing key: ML-KEM-768's 1184 bytes and X25519's 32. */
export const AGREEMENT_PUBLIC_KEY_BYTES = 1216;
const IV_BYTES = 12;

/** The most a sealed entry's ciphertext may carry: an entry's update, its fields, the tag. */
export const MAX_SEALED_BYTES = MAX_UPDATE_BYTES + 4096;

/** Bytes an envelope's base64url fields may reach; X-Wing's `enc` alone is 1494 characters. */
const MAX_ENVELOPE_CHARS = 8192;

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/**
 * WebCrypto's types want an ArrayBuffer-backed view; the bytes here are.
 *
 * @param {Uint8Array} bytes
 * @returns {BufferSource}
 */
const buffer = (bytes) => /** @type {BufferSource} */ (bytes);
const DID = /^did:[a-z0-9]+:[A-Za-z0-9._:%-]{8,200}$/;

/**
 * The agreement key this passkey gives for pad: its public half is what grants
 * are sealed to, its private half opens them. Deterministic for one passkey.
 *
 * @param {Uint8Array} prfOutput
 */
export function ownAgreementKey(prfOutput) {
	return deriveAgreementKey(prfOutput, AGREEMENT_INFO);
}

/**
 * The part of an OrbitDB address that names the database: `zdpu…`.
 *
 * @param {string} address
 */
export function databaseId(address) {
	return String(address).split('/').filter(Boolean).pop() ?? '';
}

/**
 * @param {Uint8Array} raw 32 bytes
 * @returns {Promise<CryptoKey>} for sealing and opening, never to be exported
 */
export function importProjectKey(raw) {
	if (!(raw instanceof Uint8Array) || raw.length !== KEY_BYTES) {
		throw new TypeError(`A project key is ${KEY_BYTES} bytes.`);
	}
	return crypto.subtle.importKey('raw', buffer(raw), { name: 'AES-GCM' }, false, [
		'encrypt',
		'decrypt'
	]);
}

/**
 * A new project key: its bytes, to be sealed into grants and then wiped, and
 * the key that seals entries.
 */
export async function newProjectKey() {
	const raw = crypto.getRandomValues(new Uint8Array(KEY_BYTES));
	return { raw, key: await importProjectKey(raw) };
}

/**
 * @param {string} address
 * @param {number} epoch
 */
function additionalData(address, epoch) {
	return new TextEncoder().encode(`pad/sealed-entry/v1\n${databaseId(address)}\n${epoch}`);
}

/** @param {unknown} epoch @returns {epoch is number} */
function isEpoch(epoch) {
	return Number.isSafeInteger(epoch) && /** @type {number} */ (epoch) >= 0;
}

/**
 * Seal one entry's value.
 *
 * @param {unknown} value what an open project's entry would carry
 * @param {CryptoKey} key the project key of `epoch`
 * @param {{ address: string, epoch: number }} where
 */
export async function seal(value, key, { address, epoch }) {
	if (!isEpoch(epoch)) throw new TypeError(`Not an epoch: ${String(epoch)}`);
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const ct = new Uint8Array(
		await crypto.subtle.encrypt(
			{ name: 'AES-GCM', iv, additionalData: additionalData(address, epoch) },
			key,
			buffer(dagCbor.encode(value))
		)
	);
	return { v: SEALED_VERSION, sealed: { epoch, iv, ct } };
}

/**
 * @param {unknown} value what a log entry carries
 * @returns {{ epoch: number, iv: Uint8Array, ct: Uint8Array } | null} null for anything that is not a sealed entry
 */
export function readSealed(value) {
	if (value == null || typeof value !== 'object') return null;
	const { v, sealed } = /** @type {Record<string, any>} */ (value);
	if (v !== SEALED_VERSION || sealed == null || typeof sealed !== 'object') return null;
	const { epoch, iv, ct } = sealed;
	if (!isEpoch(epoch)) return null;
	if (!(iv instanceof Uint8Array) || iv.length !== IV_BYTES) return null;
	if (!(ct instanceof Uint8Array) || ct.length <= 16 || ct.length > MAX_SEALED_BYTES) return null;
	return { epoch, iv, ct };
}

/**
 * Open a sealed entry. Throws when the key, the project or the epoch is not
 * the one it was sealed with, or when a byte changed.
 *
 * @param {{ epoch: number, iv: Uint8Array, ct: Uint8Array }} sealed from `readSealed`
 * @param {CryptoKey} key
 * @param {{ address: string }} where
 * @returns {Promise<unknown>} the value an open project's entry would carry
 */
export async function unseal({ epoch, iv, ct }, key, { address }) {
	const plain = await crypto.subtle.decrypt(
		{ name: 'AES-GCM', iv: buffer(iv), additionalData: additionalData(address, epoch) },
		key,
		buffer(ct)
	);
	return dagCbor.decode(new Uint8Array(plain));
}

/**
 * @param {string} address
 * @param {number} epoch
 * @param {string} to
 */
function grantPlace(address, epoch, to) {
	return { label: GRANT_LABEL, slot: `${databaseId(address)}/${epoch}/${to}` };
}

/**
 * A grant: the project key of one epoch, sealed for one member.
 *
 * @param {Uint8Array} raw the project key's bytes
 * @param {{ address: string, epoch: number, to: string, publicKey: Uint8Array }} recipient
 *   the member's DID and the public half of their agreement key
 */
export async function makeGrant(raw, { address, epoch, to, publicKey }) {
	if (!isEpoch(epoch)) throw new TypeError(`Not an epoch: ${String(epoch)}`);
	if (!DID.test(to)) throw new TypeError(`Not a DID: ${String(to)}`);
	if (!(publicKey instanceof Uint8Array) || publicKey.length !== AGREEMENT_PUBLIC_KEY_BYTES) {
		throw new TypeError(`An agreement key's public half is ${AGREEMENT_PUBLIC_KEY_BYTES} bytes.`);
	}
	const envelope = await sealFor(raw, publicKey, grantPlace(address, epoch, to));
	return { v: SEALED_VERSION, grant: { epoch, to, envelope, publicKey } };
}

/**
 * @param {unknown} value what a log entry carries
 * @returns {{ epoch: number, to: string, envelope: { v: 2, kem: 'x-wing', enc: string, ct: string }, publicKey: Uint8Array | null } | null}
 */
export function readGrant(value) {
	if (value == null || typeof value !== 'object') return null;
	const { v, grant } = /** @type {Record<string, any>} */ (value);
	if (v !== SEALED_VERSION || grant == null || typeof grant !== 'object') return null;
	const { epoch, to, envelope, publicKey = null } = grant;
	if (!isEpoch(epoch) || typeof to !== 'string' || !DID.test(to)) return null;
	if (
		publicKey !== null &&
		!(publicKey instanceof Uint8Array && publicKey.length === AGREEMENT_PUBLIC_KEY_BYTES)
	) {
		return null;
	}
	const checked = readEnvelope(envelope);
	if (!checked) return null;
	return { epoch, to, envelope: checked, publicKey };
}

/**
 * A hand-over envelope as the provider writes it, or null for anything else.
 *
 * @param {unknown} envelope
 * @returns {{ v: 2, kem: 'x-wing', enc: string, ct: string } | null}
 */
export function readEnvelope(envelope) {
	if (envelope == null || typeof envelope !== 'object') return null;
	const { v: version, kem, enc, ct } = /** @type {Record<string, unknown>} */ (envelope);
	if (version !== 2 || kem !== 'x-wing') return null;
	for (const field of [enc, ct]) {
		if (typeof field !== 'string' || field.length > MAX_ENVELOPE_CHARS || !BASE64URL.test(field)) {
			return null;
		}
	}
	return { v: 2, kem: 'x-wing', enc: /** @type {string} */ (enc), ct: /** @type {string} */ (ct) };
}

/** Whether a string is a DID as grants and requests name one. @param {unknown} value */
export function isDid(value) {
	return typeof value === 'string' && DID.test(value);
}

/**
 * Open a grant made for this member, to its key's bytes. The caller wipes
 * them. Throws when it was not made for this member, or was made for another
 * project, epoch or member.
 *
 * @param {{ epoch: number, to: string, envelope: any }} grant from `readGrant`
 * @param {{ privateKey: CryptoKey }} agreementKey this member's
 * @param {{ address: string }} where
 * @returns {Promise<Uint8Array>} the project key of the grant's epoch, 32 bytes
 */
export async function openGrantBytes({ epoch, to, envelope }, agreementKey, { address }) {
	const raw = await openSealed(envelope, agreementKey.privateKey, grantPlace(address, epoch, to));
	if (raw.length !== KEY_BYTES) {
		raw.fill(0);
		throw new TypeError(`A project key is ${KEY_BYTES} bytes.`);
	}
	return raw;
}

/**
 * Open a grant made for this member, to a key that cannot be exported.
 *
 * @param {{ epoch: number, to: string, envelope: any }} grant from `readGrant`
 * @param {{ privateKey: CryptoKey }} agreementKey this member's
 * @param {{ address: string }} where
 * @returns {Promise<CryptoKey>} the project key of the grant's epoch
 */
export async function openGrant(grant, agreementKey, where) {
	const raw = await openGrantBytes(grant, agreementKey, where);
	try {
		return await importProjectKey(raw);
	} finally {
		raw.fill(0);
	}
}
