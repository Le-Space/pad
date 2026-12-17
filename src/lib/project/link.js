/**
 * A link to a project, and to one sheet in it.
 *
 * `#pad=coral-valle-mar&sheet=k3x9p2mwq1`
 *
 * In the fragment, because the fragment is not sent to the server that
 * delivers the page. The three words are the project's name and all a second
 * browser needs to compute its address. They are a name, not a secret
 * (docs/threat-model.md).
 *
 * A private project has no words: its link names its database's address,
 *
 * `#db=zdpu…&sheet=k3x9p2mwq1`
 *
 * which is no secret either. What it holds is sealed; the address only says
 * where the ciphertext is.
 */
import { MnemonicError, normalizeSpanishMnemonic } from '../words/spanish-mnemonic.js';
import { isSheetId } from './entry.js';

/**
 * @typedef {object} PadLink
 * @property {string | null} words the project's three words, normalised
 * @property {string | null} address a private project's database, `zdpu…`
 * @property {string | null} sheet a sheet's id, if the link names one
 * @property {string | null} refused what stood after `pad=` when it was no valid name
 * @property {MnemonicError['code'] | 'address' | null} reason why it was refused
 */

/** An OrbitDB database's id as its address ends: a dag-cbor CID in base58btc. */
const DATABASE_ID = /^zdpu[1-9A-HJ-NP-Za-km-z]{40,60}$/;

/**
 * @param {string | null | undefined} hash `location.hash`, with or without `#`
 * @returns {PadLink}
 */
export function parseLink(hash) {
	const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
	const raw = params.get('pad');
	const db = params.get('db');
	const sheet = params.get('sheet');

	/** @type {PadLink} */
	const link = { words: null, address: null, sheet: null, refused: null, reason: null };

	if (raw == null && db != null) {
		if (DATABASE_ID.test(db)) link.address = db;
		else {
			link.refused = db;
			link.reason = 'address';
		}
	}

	if (raw != null) {
		try {
			link.words = normalizeSpanishMnemonic(raw);
		} catch (error) {
			link.refused = raw;
			link.reason = error instanceof MnemonicError ? error.code : 'empty';
		}
	}

	// A sheet without its project means nothing.
	if ((link.words || link.address) && isSheetId(sheet)) link.sheet = sheet;

	return link;
}

/**
 * @typedef {{ words: string | null, address?: string | null, sheet?: string | null }} LinkTarget
 *   an open project's words, or a private project's address (`zdpu…` or the whole `/orbitdb/zdpu…`)
 */

/**
 * @param {LinkTarget} target
 * @returns {string} the fragment, with its `#`
 */
export function buildHash({ words, address = null, sheet = null }) {
	const project = words ? `pad=${words}` : `db=${String(address).split('/').filter(Boolean).pop()}`;
	return `#${project}${sheet ? `&sheet=${sheet}` : ''}`;
}

/**
 * @param {LinkTarget} target
 * @param {{ origin: string, pathname: string }} [at] where the app is served
 * @returns {string} the whole address to hand to somebody
 */
export function buildLink(target, at = globalThis.location) {
	return `${at.origin}${at.pathname}${buildHash(target)}`;
}
