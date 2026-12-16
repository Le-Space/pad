/**
 * The stretches of a sheet's text and who owns each: what the editor colours.
 *
 * Read from the Yjs text itself. Every character is an item that carries the
 * client ID it was typed under, and the text on screen is the items that are
 * not deleted, in order. `Y.Text` has no public way to read that client ID,
 * so this walks its item list (`_start`, `right`), which Yjs 13 has kept the
 * same since its first release; `colour-ranges.spec.js` notices if it moves.
 *
 * Positions are those of the editor: y-codemirror.next keeps the editor's
 * document and the Yjs text the same string, counted in UTF-16 code units,
 * which is what an item's `length` counts too.
 */

/**
 * @typedef {{ from: number, to: number, did: string }} ColourRange
 */

/**
 * @param {import('yjs').Text} text
 * @param {(client: number) => string | null | undefined} ownerOf whose a
 *   client ID is: a DID, null for nobody's, undefined while not known
 * @param {{ client: number, did: string | null }} here this browser's client ID
 *   on this sheet and who writes here: text typed here and not in the log yet
 *   is known to be theirs
 * @returns {ColourRange[]} in order, neighbours of one owner joined; text of
 *   nobody, or of nobody known yet, has no range
 */
export function colourRanges(text, ownerOf, here) {
	/** @type {ColourRange[]} */
	const ranges = [];
	let at = 0;
	/** @type {any} */
	let item = /** @type {any} */ (text)._start;
	while (item !== null && item !== undefined) {
		if (!item.deleted && item.countable) {
			const length = item.length;
			const client = item.id.client;
			let did = ownerOf(client);
			if (did === undefined && client === here.client) did = here.did;
			if (did) {
				const last = ranges.at(-1);
				if (last && last.did === did && last.to === at) last.to = at + length;
				else ranges.push({ from: at, to: at + length, did });
			}
			at += length;
		}
		item = item.right;
	}
	return ranges;
}
