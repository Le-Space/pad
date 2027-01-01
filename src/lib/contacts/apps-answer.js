/**
 * The apps an address book says its cards show, checked before anything is
 * done with them (Le-Space/ucep-spec, extensions/contacts.md, "apps").
 *
 * Two people stand behind an entry, and neither is pad: the contact who wrote
 * the label and the link, and the address book that handed them over. So an
 * entry is a candidate, not a fact, and one that breaks a rule is left out.
 */
import { parseProviderInput } from '@le-space/ucep';

/** The most entries an answer holds; pad asks for as many. */
export const APPS_PER_ANSWER = 20;

const REF = /^[A-Za-z0-9_-]{1,64}$/;
const PRINTABLE = /^[\x21-\x7e]{1,1000}$/;
/** Control characters, line ends, and what turns text around or hides it. */
const UNSHOWABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/**
 * An app a contact shows.
 *
 * @typedef {{
 *   ref: string,
 *   name: string,
 *   label: string,
 *   link: string,
 *   peerId: string,
 *   extensions: string[]
 * }} ContactApp `ref` names the contact's card, `name` is the contact, `label` what the contact calls the app
 */

/**
 * @param {unknown} value
 * @param {number} most characters
 * @returns {string | null}
 */
function line(value, most) {
	if (typeof value !== 'string' || UNSHOWABLE.test(value)) return null;
	const text = value.normalize('NFC').trim();
	return text !== '' && Array.from(text).length <= most ? text : null;
}

/**
 * @param {any} entry
 * @returns {ContactApp | null}
 */
function appOf(entry) {
	const name = line(entry?.name, 200);
	const label = line(entry?.label, 60);
	const { ref, link } = entry ?? {};
	if (!name || !label || typeof ref !== 'string' || !REF.test(ref)) return null;
	// The link in its own form, not wrapped in the address of some website.
	if (typeof link !== 'string' || !PRINTABLE.test(link) || !link.startsWith('web+ucep:peer?')) {
		return null;
	}
	try {
		const { peerId, extensionIds } = parseProviderInput(link);
		return extensionIds.length > 0
			? { ref, name, label, link, peerId, extensions: extensionIds }
			: null;
	} catch {
		return null;
	}
}

/**
 * @param {unknown} answer
 * @returns {{ apps: ContactApp[], next: string | null } | null} null when it is no such answer at all
 */
export function appsAnswerOf(answer) {
	const { apps, next } = /** @type {any} */ (answer) ?? {};
	if (!Array.isArray(apps) || apps.length > APPS_PER_ANSWER) return null;
	if (next !== undefined && (typeof next !== 'string' || !REF.test(next))) return null;
	return {
		apps: apps.map(appOf).filter((app) => app !== null),
		next: next ?? null
	};
}
