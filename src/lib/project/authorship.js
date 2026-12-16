/**
 * Whose text is whose: from the client IDs Yjs writes under to the passkey
 * that signed them.
 *
 * Yjs marks every character with the client ID of the document it was typed
 * in, a random 32-bit number each browser picks per sheet and session. That
 * number is not signed. Anyone can write an entry, under their own valid
 * signature, that inserts under somebody else's client ID.
 *
 * So a client ID belongs to an author only while every entry that wrote under
 * it was signed by that one author. Once two authors have written under it,
 * it belongs to nobody, and its text has no colour (decided for milestone 3:
 * "contested means nobody's"). A forger can take an author's colour away,
 * but cannot put it on text of their own.
 *
 * The rule looks only at which entries exist, not at the order they came in,
 * so every browser that holds the same entries shows the same colours.
 *
 * An author is a passkey's DID. An entry without a passkey has an author too,
 * named by its identity document, and it counts: it can make a client ID
 * contested, and it is never coloured.
 */
import { parseUpdateMeta } from 'yjs';

/**
 * The client IDs an update writes under. Deletions are not writing: anyone
 * may delete anyone's text, and it leaves no text to colour.
 *
 * @param {Uint8Array} update
 * @returns {number[]} empty for bytes that are no update
 */
export function writersOf(update) {
	try {
		return Array.from(parseUpdateMeta(update).from.keys());
	} catch {
		return [];
	}
}

/**
 * @typedef {(identityHash: string) => { did: string | null } | undefined} Resolve
 *   what is known of an identity document so far: its passkey's DID, null
 *   for no passkey, undefined while it has not been read
 */

export function createAuthorship() {
	/**
	 * Per sheet, per client ID: the identity documents of every entry that
	 * wrote under it.
	 *
	 * @type {Map<string, Map<number, Set<string>>>}
	 */
	const sheets = new Map();

	/**
	 * Note that an entry signed under `identityHash` wrote `update` on `sheet`.
	 *
	 * @param {string} sheet
	 * @param {Uint8Array} update
	 * @param {string} identityHash
	 */
	function record(sheet, update, identityHash) {
		let clients = sheets.get(sheet);
		if (!clients) {
			clients = new Map();
			sheets.set(sheet, clients);
		}
		for (const client of writersOf(update)) {
			const signers = clients.get(client) ?? new Set();
			signers.add(identityHash);
			clients.set(client, signers);
		}
	}

	/**
	 * Who owns a client ID on a sheet.
	 *
	 * @param {string} sheet
	 * @param {number} client
	 * @param {Resolve} resolve
	 * @returns {string | null | undefined} the owner's DID; null when nobody owns
	 *   it -- contested, or written without a passkey; undefined while it cannot
	 *   be told yet, or when no entry wrote under it
	 */
	function ownerOf(sheet, client, resolve) {
		const signers = sheets.get(sheet)?.get(client);
		if (!signers) return undefined;

		/** @type {Set<string>} */
		const authors = new Set();
		let unknown = false;
		for (const identityHash of signers) {
			const known = resolve(identityHash);
			if (known === undefined) {
				unknown = true;
				continue;
			}
			// One passkey writes under several identity documents, one per
			// session; it is one author. Without a passkey, each document is
			// an author of its own.
			authors.add(known.did ?? `no passkey: ${identityHash}`);
		}
		// Two authors are enough to say "nobody's", whatever is still unread.
		if (authors.size > 1) return null;
		if (unknown) return undefined;
		const [author] = authors;
		return author.startsWith('did:') ? author : null;
	}

	/**
	 * The identity documents that wrote on a sheet, to be read.
	 *
	 * @param {string} sheet
	 * @returns {Set<string>}
	 */
	function signersOn(sheet) {
		const all = new Set();
		for (const signers of sheets.get(sheet)?.values() ?? []) {
			for (const identityHash of signers) all.add(identityHash);
		}
		return all;
	}

	return { record, ownerOf, signersOn };
}
