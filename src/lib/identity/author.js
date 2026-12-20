/**
 * Who wrote an entry, as far as a reader can tell.
 *
 * Two things say it, and only one of them is checked:
 *
 * - the identity that signed the entry. With a passkey that is a DID, the
 *   passkey's own key, and OrbitDB checks the signature against it before the
 *   entry is taken into the log. With a Nostr key it is `did:nostr:` and the
 *   key, checked the same way (`nostr.js`). Without either it is a key this
 *   browser made up, and nothing ties it to a person.
 * - a name in the entry, which its author typed. Anyone can type any name,
 *   so it is shown as what it is: what the author says.
 */

import { IDENTITY_TYPE as NOSTR, npubFromId } from '@le-space/orbitdb-identity-provider-nostr';

/** The most a name may hold, in characters. Longer is cut, not refused. */
export const MAX_NAME_CHARS = 64;

/**
 * A name as it may stand in an entry and on screen: no control characters,
 * no runs of white space, no more than `MAX_NAME_CHARS`. Empty is no name.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function cleanName(value) {
	if (typeof value !== 'string') return null;
	const cleaned = Array.from(
		value
			// Line breaks, tabs and other white space become one space first:
			// most of them are control characters too.
			.replace(/[\s\p{Zl}\p{Zp}]+/gu, ' ')
			// Then the control characters left, and the format characters that
			// turn text around or hide it (bidi overrides, zero-width joiners).
			.replace(/[\p{Cc}\p{Cf}]/gu, '')
			.trim()
	)
		.slice(0, MAX_NAME_CHARS)
		.join('')
		.trim();
	return cleaned.length > 0 ? cleaned : null;
}

/**
 * How many characters of a DID the screen shows. Eight base58 characters
 * are about 47 bits: finding a key whose DID ends the same way is a large
 * computation, not an impossible one. The whole DID is one hover away.
 */
export const SHORT_DID_CHARS = 8;

/**
 * How many characters of an `npub` the screen shows. Bech32 carries five bits
 * a character, so ten are 50 bits: no less than the passkey's eight.
 */
export const SHORT_NPUB_CHARS = 10;

/**
 * @param {string} did
 * @returns {string} the end of the DID, which is where it differs; for a
 *   Nostr key, the end of its `npub`, the form people know it by
 */
export function shortDid(did) {
	if (isNostrDid(did)) return npubFromId(did).slice(-SHORT_NPUB_CHARS);
	return String(did).slice(-SHORT_DID_CHARS);
}

/**
 * @param {string} did
 * @returns {string} the DID as people know it: a Nostr key as its `npub`
 */
export function longDid(did) {
	return isNostrDid(did) ? npubFromId(did) : did;
}

/**
 * @param {string} did
 * @returns {'passkey' | 'Nostr key'} what signed for it, in words
 */
export function keyKind(did) {
	return isNostrDid(did) ? 'Nostr key' : 'passkey';
}

/**
 * @param {unknown} did
 * @returns {did is string}
 */
export function isNostrDid(did) {
	return typeof did === 'string' && did.startsWith('did:nostr:');
}

/**
 * A colour for an identity, the same in every browser: a hue from a hash of
 * the DID. Not a security feature -- 360 hues collide all the time -- only a
 * help to tell authors apart at a glance.
 *
 * @param {string} did
 * @returns {number} a hue, 0 to 359
 */
export function authorHue(did) {
	// FNV-1a, 32 bits.
	let hash = 0x811c9dc5;
	for (const char of String(did)) {
		hash ^= char.codePointAt(0) ?? 0;
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash % 360;
}

/**
 * @param {unknown} identity what OrbitDB resolved for an entry
 * @returns {identity is { id: string, type: 'webauthn' }}
 */
export function isPasskeyIdentity(identity) {
	return (
		identity != null &&
		typeof identity === 'object' &&
		/** @type {any} */ (identity).type === 'webauthn' &&
		typeof (/** @type {any} */ (identity).id) === 'string' &&
		/** @type {any} */ (identity).id.startsWith('did:')
	);
}

/**
 * @param {unknown} identity what OrbitDB resolved for an entry
 * @returns {identity is { id: string, type: 'nostr' }}
 */
export function isNostrIdentity(identity) {
	return (
		identity != null &&
		typeof identity === 'object' &&
		/** @type {any} */ (identity).type === NOSTR &&
		isNostrDid(/** @type {any} */ (identity).id)
	);
}

/**
 * The DID a reader can name an entry's author by: a passkey's or a Nostr
 * key's. A key a browser made up names nobody.
 *
 * @param {unknown} identity what OrbitDB resolved for an entry
 * @returns {string | null}
 */
export function authorDid(identity) {
	return isPasskeyIdentity(identity) || isNostrIdentity(identity) ? identity.id : null;
}
