/**
 * Asking a private project's creator to be let in (milestone 4, step 2).
 *
 * Decided for milestone 4: whoever has the link asks, and the creator lets
 * them in with one click. Only the creator does. A request travels live only:
 * over gossipsub, from the asking browser to the creator's, while both have
 * the project open, and nothing of it is kept at the relay. What the creator
 * answers is kept -- a grant in the log and a write permission in the access
 * controller -- so whoever asked gets in even if they come back days later.
 *
 * A request, as dag-cbor:
 *
 *     { v: 1,
 *       request: { project: 'zdpu…', did, name, publicKey: Uint8Array(1216), at },
 *       identity: <the asking session's identity document>,
 *       signature: '<hex>' }
 *
 * It is signed with the asking session's OrbitDB identity, and that identity's
 * document travels with it. The creator checks the document (the passkey's
 * proof, strictly, as for any entry) and the signature over the request. So
 * the agreement key in a request is the one the DID's passkey asked with, and
 * a grant sealed to it opens for that passkey alone. The name is what they
 * typed, like an entry's name: a claim, not a fact.
 *
 * What a request does not prove is that the DID belongs to the person the
 * creator has in mind. Both screens show the same code, the end of the DID,
 * for the two of them to compare over another channel.
 */
import * as dagCbor from '@ipld/dag-cbor';
import { cleanName, isPasskeyIdentity } from '../identity/author.js';
import { AGREEMENT_PUBLIC_KEY_BYTES, databaseId } from './sealing.js';

export const REQUEST_VERSION = 1;

/** What a request's signature covers, besides its fields. */
const REQUEST_LABEL = 'pad/access-request/v1';

/** A request is a few KiB: the agreement key, an identity document, a signature. */
export const MAX_REQUEST_BYTES = 16 * 1024;

const MAX_SIGNATURE_CHARS = 512;
const HEX = /^[0-9a-f]+$/;

/** How many characters of the DID both screens show, to be compared before letting someone in. */
export const ACCESS_CODE_CHARS = 16;

/**
 * The topic a project's requests travel on. Not under `/orbitdb/`: a relay
 * reads such a topic as the name of a database to open.
 *
 * @param {string} address the project's OrbitDB address
 */
export function requestTopic(address) {
	return `pad/requests/v1/${databaseId(address)}`;
}

/**
 * The code both screens show for a DID: its last characters, in groups of
 * four. Sixteen base58 characters are about 94 bits, more than anyone can
 * search for a passkey whose DID ends the same way. The author colours show
 * eight (`shortDid`), which are the last eight of these.
 *
 * @param {string} did
 */
export function accessCode(did) {
	const end = String(did).slice(-ACCESS_CODE_CHARS);
	return end.match(/.{1,4}/g)?.join(' ') ?? '';
}

/**
 * @param {{ project: string, did: string, name: string | null, publicKey: Uint8Array, at: number }} fields
 */
function signedBytes({ project, did, name, publicKey, at }) {
	return dagCbor.encode({ label: REQUEST_LABEL, project, did, name, publicKey, at });
}

/**
 * A request from this session to the creator of the project at `address`.
 *
 * @param {{
 *   address: string,
 *   identity: { id: string, bytes: Uint8Array, sign: (identity: any, data: Uint8Array) => Promise<string> },
 *   name: string | null,
 *   publicKey: Uint8Array,
 *   at?: number
 * }} asking this session's identity, the name it writes with, the public
 *   half of its agreement key
 * @returns {Promise<Uint8Array>} what goes on the topic
 */
export async function makeRequest({ address, identity, name, publicKey, at = Date.now() }) {
	if (!(publicKey instanceof Uint8Array) || publicKey.length !== AGREEMENT_PUBLIC_KEY_BYTES) {
		throw new TypeError(`An agreement key's public half is ${AGREEMENT_PUBLIC_KEY_BYTES} bytes.`);
	}
	const request = {
		project: databaseId(address),
		did: identity.id,
		name: cleanName(name),
		publicKey,
		at
	};
	const signature = await identity.sign(identity, signedBytes(request));
	return dagCbor.encode({
		v: REQUEST_VERSION,
		request,
		identity: identity.bytes,
		signature
	});
}

/**
 * A verified request, or null for anything else: malformed, for another
 * project, from an identity that does not check out, or signed by anyone but
 * the identity it names.
 *
 * @param {unknown} bytes as heard on the topic
 * @param {{
 *   address: string,
 *   identities: {
 *     getIdentity: (hash: string) => Promise<any>,
 *     verifyIdentity: (identity: any) => Promise<boolean>,
 *     verify: (signature: string, publicKey: string, data: Uint8Array) => Promise<boolean>
 *   },
 *   file: (document: Uint8Array) => Promise<string | null>,
 *   accept?: (identity: unknown) => boolean
 * }} reader this project's address; the session's identities; how an
 *   identity document is filed where `getIdentity` finds it, returning its
 *   hash; which identities may ask at all (passkeys)
 * @returns {Promise<{ did: string, name: string | null, publicKey: Uint8Array, at: number } | null>}
 */
export async function readRequest(
	bytes,
	{ address, identities, file, accept = isPasskeyIdentity }
) {
	if (!(bytes instanceof Uint8Array) || bytes.length > MAX_REQUEST_BYTES) return null;
	let value;
	try {
		value = dagCbor.decode(bytes);
	} catch {
		return null;
	}
	if (value == null || typeof value !== 'object') return null;
	const { v, request, identity: document, signature } = /** @type {Record<string, any>} */ (value);
	if (v !== REQUEST_VERSION || request == null || typeof request !== 'object') return null;
	if (!(document instanceof Uint8Array)) return null;
	if (
		typeof signature !== 'string' ||
		signature.length > MAX_SIGNATURE_CHARS ||
		!HEX.test(signature)
	) {
		return null;
	}
	const { project, did, name, publicKey, at } = request;
	if (project !== databaseId(address)) return null;
	if (typeof did !== 'string' || did.length === 0 || did.length > 256) return null;
	if (name !== null && typeof name !== 'string') return null;
	if (name !== null && cleanName(name) !== name) return null;
	if (!(publicKey instanceof Uint8Array) || publicKey.length !== AGREEMENT_PUBLIC_KEY_BYTES) {
		return null;
	}
	if (!Number.isSafeInteger(at) || at < 0) return null;

	try {
		const hash = await file(document);
		if (!hash) return null;
		const identity = await identities.getIdentity(hash);
		if (!identity || identity.id !== did || !accept(identity)) return null;
		if (!(await identities.verifyIdentity(identity))) return null;
		const signed = signedBytes({ project, did, name, publicKey, at });
		if (!(await identities.verify(signature, identity.publicKey, signed))) return null;
	} catch {
		return null;
	}
	return { did, name, publicKey, at };
}
