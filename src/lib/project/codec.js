/**
 * How a project's entries reach the log and come back from it.
 *
 * An open project writes its entries as they are. A private one seals them
 * (`private/key-ring.js`), and reading one may have to wait for the key it was
 * sealed with. `project.js` knows only this shape:
 *
 * - `encode(value)`: what to append for an entry.
 * - `decode(value, entry)`: the entry, or `WAITING` while its key has not
 *   arrived, or `HANDLED` for a log entry that is not an entry (a grant), or
 *   anything `readEntry` refuses. `entry` is the log entry the value came in,
 *   for who signed it.
 * - `onKey(listener)`: told when a key arrives, so that what waited is read.
 */

/** Sealed with a key this browser does not hold yet. */
export const WAITING = 'waiting';
/** Read, and not an entry of a sheet. */
export const HANDLED = 'handled';

/**
 * @typedef {object} Codec
 * @property {(value: any) => Promise<any>} encode
 * @property {(value: any, entry?: any) => Promise<any>} decode
 * @property {(listener: () => void) => () => void} onKey
 */

/** @type {Codec} The open project's: what is written is what is read. */
export const plainCodec = {
	encode: async (value) => value,
	decode: async (value) => value,
	onKey: () => () => {}
};
