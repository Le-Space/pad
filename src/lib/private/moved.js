/**
 * Where a private project went when a member was removed (milestone 4, step 3).
 *
 * Removing a member moves the project: a new one, with a new key, that the
 * remaining members are let into. The project left behind says so in one
 * entry of its creator's, not sealed with the project key -- the removed
 * member holds that key -- but sealed again for each remaining member:
 *
 *     { v: 1, moved: { at: 1765700000000,
 *                      to: [{ did: 'did:key:…', envelope: { v: 2, kem: 'x-wing', enc, ct } }, …] } }
 *
 * Each envelope holds the new project's database id, sealed to that member's
 * agreement key (the provider's hand-over, as a grant is) and bound to this
 * project and this member. The removed member finds no envelope of their own:
 * they learn that the project was closed and not where it went (decided for
 * milestone 4: the hint is for the remaining members only).
 *
 * What stays readable, to a relay and to anyone with the address: that the
 * project moved, when by its creator's clock, and to whom the hint went.
 *
 * Only an entry the creator signed counts (`key-ring.js`), as with grants.
 */
import {
	openSealed,
	sealFor
} from '@le-space/orbitdb-identity-provider-webauthn-did/vault/handover';
import { isDatabaseId } from '../project/entry.js';
import { AGREEMENT_PUBLIC_KEY_BYTES, databaseId, isDid, readEnvelope } from './sealing.js';

export const MOVED_VERSION = 1;

/** What a hint's envelope is sealed under; the slot names the project left and the member. */
const MOVED_LABEL = 'pad/moved/v1';

/** More members than a project has; a bound on what a reader walks through. */
const MAX_RECIPIENTS = 256;

/**
 * @param {string} from the project left behind
 * @param {string} did the member the envelope is for
 */
function movedPlace(from, did) {
	return { label: MOVED_LABEL, slot: `${databaseId(from)}/${did}` };
}

/**
 * The hint a project leaves behind when it moves.
 *
 * @param {string} to the new project's address
 * @param {{ did: string, publicKey: Uint8Array }[]} recipients every member who moves along, the creator among them
 * @param {{ address: string, at?: number }} from the project left behind; when, by this browser's clock
 */
export async function makeMoved(to, recipients, { address, at = Date.now() }) {
	const id = databaseId(to);
	if (!isDatabaseId(id)) throw new TypeError(`Not a project's address: ${String(to)}`);
	const target = new TextEncoder().encode(id);
	if (recipients.length === 0 || recipients.length > MAX_RECIPIENTS) {
		throw new RangeError(`A hint goes to between 1 and ${MAX_RECIPIENTS} members.`);
	}
	const sealed = [];
	for (const { did, publicKey } of recipients) {
		if (!isDid(did)) throw new TypeError(`Not a DID: ${String(did)}`);
		if (!(publicKey instanceof Uint8Array) || publicKey.length !== AGREEMENT_PUBLIC_KEY_BYTES) {
			throw new TypeError(`An agreement key's public half is ${AGREEMENT_PUBLIC_KEY_BYTES} bytes.`);
		}
		sealed.push({ did, envelope: await sealFor(target, publicKey, movedPlace(address, did)) });
	}
	return { v: MOVED_VERSION, moved: { at, to: sealed } };
}

/**
 * @param {unknown} value what a log entry carries
 * @returns {{ at: number, to: { did: string, envelope: { v: 2, kem: 'x-wing', enc: string, ct: string } }[] } | null}
 *   null for anything that is not such a hint
 */
export function readMoved(value) {
	if (value == null || typeof value !== 'object') return null;
	const { v, moved } = /** @type {Record<string, any>} */ (value);
	if (v !== MOVED_VERSION || moved == null || typeof moved !== 'object') return null;
	const { at, to } = moved;
	if (typeof at !== 'number' || !Number.isFinite(at)) return null;
	if (!Array.isArray(to) || to.length === 0 || to.length > MAX_RECIPIENTS) return null;
	const recipients = [];
	for (const recipient of to) {
		if (recipient == null || typeof recipient !== 'object' || !isDid(recipient.did)) return null;
		const envelope = readEnvelope(recipient.envelope);
		if (!envelope) return null;
		recipients.push({ did: recipient.did, envelope });
	}
	return { at, to: recipients };
}

/**
 * Where the project went, if the hint holds an envelope for this member.
 *
 * @param {NonNullable<ReturnType<typeof readMoved>>} moved
 * @param {{ did: string | null, agreementKey: { privateKey: CryptoKey } | null }} member
 * @param {{ address: string }} from the project left behind
 * @returns {Promise<string | null>} the new project's database id (`zdpu…`); null for
 *   a member the hint was not sealed for, or one it does not open for
 */
export async function openMoved(moved, { did, agreementKey }, { address }) {
	const mine = did ? moved.to.find((recipient) => recipient.did === did) : undefined;
	if (!mine || !agreementKey) return null;
	const bytes = await openSealed(
		mine.envelope,
		agreementKey.privateKey,
		movedPlace(address, mine.did)
	);
	const id = new TextDecoder().decode(bytes);
	return isDatabaseId(id) ? id : null;
}
