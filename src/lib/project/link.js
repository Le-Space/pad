/**
 * A link to a project, and to one sheet in it.
 *
 * `#pad=coral-valle-mar&sheet=k3x9p2mwq1`
 *
 * In the fragment, because the fragment is not sent to the server that
 * delivers the page. The three words are the project's name and all a second
 * browser needs to compute its address. They are a name, not a secret
 * (docs/threat-model.md).
 */
import { MnemonicError, normalizeSpanishMnemonic } from '../words/spanish-mnemonic.js';
import { isSheetId } from './entry.js';

/**
 * @typedef {object} PadLink
 * @property {string | null} words the project's three words, normalised
 * @property {string | null} sheet a sheet's id, if the link names one
 * @property {string | null} refused what stood after `pad=` when it was no valid name
 * @property {MnemonicError['code'] | null} reason why it was refused
 */

/**
 * @param {string | null | undefined} hash `location.hash`, with or without `#`
 * @returns {PadLink}
 */
export function parseLink(hash) {
	const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
	const raw = params.get('pad');
	const sheet = params.get('sheet');

	/** @type {PadLink} */
	const link = { words: null, sheet: null, refused: null, reason: null };

	if (raw != null) {
		try {
			link.words = normalizeSpanishMnemonic(raw);
		} catch (error) {
			link.refused = raw;
			link.reason = error instanceof MnemonicError ? error.code : 'empty';
		}
	}

	// A sheet without its project means nothing.
	if (link.words && isSheetId(sheet)) link.sheet = sheet;

	return link;
}

/**
 * @param {{ words: string, sheet?: string | null }} target
 * @returns {string} the fragment, with its `#`
 */
export function buildHash({ words, sheet = null }) {
	return `#pad=${words}${sheet ? `&sheet=${sheet}` : ''}`;
}

/**
 * @param {{ words: string, sheet?: string | null }} target
 * @param {{ origin: string, pathname: string }} [at] where the app is served
 * @returns {string} the whole address to hand to somebody
 */
export function buildLink(target, at = globalThis.location) {
	return `${at.origin}${at.pathname}${buildHash(target)}`;
}
