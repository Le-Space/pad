import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { MAX_INSERT_CHARS, MAX_UPDATE_BYTES } from './entry.js';
import { inEntrySizedPieces } from './project.js';
import { createSheets, stateFrom, updatesFor } from './sheets.js';

const SHEET = 'k3x9p2mwq1';

/**
 * A browser, as far as this module is concerned: its sheets, and the entries
 * it would have written to the log.
 */
function browser() {
	/** @type {{ sheet: string, update: Uint8Array, at: number }[]} */
	const written = [];
	let at = 1000;
	const sheets = createSheets({
		onLocalUpdate: (sheet, update) => written.push({ sheet, update, at: (at += 1) })
	});
	return { sheets, written };
}

/**
 * @param {ReturnType<typeof browser>} who
 * @param {number} index
 * @param {string} text
 */
function type(who, index, text) {
	const sheet = who.sheets.get(SHEET) ?? who.sheets.create(SHEET, 'Notes');
	sheet.text.insert(index, text);
}

describe('sheets folded from entries', () => {
	it('reports what was typed here, and not what came from the log', () => {
		const alice = browser();
		const bob = browser();

		type(alice, 0, 'hello');
		expect(alice.written.length).toBeGreaterThan(0);

		for (const entry of alice.written) bob.sheets.apply(entry);
		expect(bob.sheets.get(SHEET)?.text.toString()).toBe('hello');
		expect(bob.written).toEqual([]);
	});

	it('keeps both when two write at the same moment, in either order', () => {
		const alice = browser();
		const bob = browser();
		type(alice, 0, 'The meeting is on Monday.');
		for (const entry of alice.written) bob.sheets.apply(entry);
		const base = alice.written.length;
		const bobBase = bob.written.length;

		// Neither has seen the other's change.
		type(alice, 0, 'Agenda: ');
		type(bob, 25, ' Bring the keys.');

		const fromAlice = alice.written.slice(base);
		const fromBob = bob.written.slice(bobBase);
		for (const entry of fromBob) alice.sheets.apply(entry);
		for (const entry of fromAlice) bob.sheets.apply(entry);

		const text = alice.sheets.get(SHEET)?.text.toString();
		expect(text).toBe('Agenda: The meeting is on Monday. Bring the keys.');
		expect(bob.sheets.get(SHEET)?.text.toString()).toBe(text);

		// A third browser that gets everything backwards reads the same.
		const carol = browser();
		for (const entry of [...alice.written, ...fromBob].reverse()) carol.sheets.apply(entry);
		expect(carol.sheets.get(SHEET)?.text.toString()).toBe(text);
	});

	it('does not mind an entry twice', () => {
		const alice = browser();
		const bob = browser();
		type(alice, 0, 'once');
		for (const entry of [...alice.written, ...alice.written]) bob.sheets.apply(entry);
		expect(bob.sheets.get(SHEET)?.text.toString()).toBe('once');
	});

	it('skips bytes that are no update and keeps the sheet as it was', () => {
		const alice = browser();
		const bob = browser();
		type(alice, 0, 'intact');
		for (const entry of alice.written) bob.sheets.apply(entry);

		const garbage = new Uint8Array([255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 7]);
		expect(bob.sheets.apply({ sheet: SHEET, update: garbage, at: 5 })).toBe(false);
		expect(bob.sheets.get(SHEET)?.text.toString()).toBe('intact');
	});

	it('lists a sheet once the log has an entry for it, not when a link merely names it', () => {
		const alice = browser();
		const bob = browser();
		expect(bob.sheets.get(SHEET)).toBeUndefined();
		expect(bob.sheets.list()).toEqual([]);

		alice.sheets.create(SHEET, 'Minutes');
		expect(alice.sheets.list()).toEqual([{ id: SHEET, title: 'Minutes' }]);

		for (const entry of alice.written) bob.sheets.apply(entry);
		expect(bob.sheets.list()).toEqual([{ id: SHEET, title: 'Minutes' }]);
	});

	it('lists sheets in the order of their first entry', () => {
		const reader = browser();
		const one = new Y.Doc();
		one.getMap('meta').set('title', 'Second');
		const two = new Y.Doc();
		two.getMap('meta').set('title', 'First');

		reader.sheets.apply({ sheet: 'bbbbbbbbbb', update: Y.encodeStateAsUpdate(one), at: 200 });
		reader.sheets.apply({ sheet: 'aaaaaaaaaa', update: Y.encodeStateAsUpdate(two), at: 100 });
		expect(reader.sheets.list().map((sheet) => sheet.title)).toEqual(['First', 'Second']);
	});

	it('carries a new title to the other browser, and the last one wins everywhere', () => {
		const alice = browser();
		const bob = browser();
		alice.sheets.create(SHEET, 'Draft');
		for (const entry of alice.written) bob.sheets.apply(entry);

		const before = bob.written.length;
		bob.sheets.rename(SHEET, '  Minutes   of  Monday ');
		for (const entry of bob.written.slice(before)) alice.sheets.apply(entry);

		expect(alice.sheets.titleOf(SHEET)).toBe('Minutes of Monday');
		expect(bob.sheets.titleOf(SHEET)).toBe('Minutes of Monday');
	});

	it('tells its listener when a sheet changes, from here or from the log', () => {
		let changes = 0;
		const sheets = createSheets({ onChange: () => (changes += 1) });
		sheets.create(SHEET, 'Notes');
		const afterCreate = changes;
		expect(afterCreate).toBeGreaterThan(0);

		const other = browser();
		type(other, 0, 'x');
		for (const entry of other.written) sheets.apply(entry);
		expect(changes).toBeGreaterThan(afterCreate);
	});
});

describe('what is written in one entry', () => {
	it('is everything typed since the last one, merged', () => {
		const alice = browser();
		type(alice, 0, 'a');
		type(alice, 1, 'b');
		type(alice, 2, 'c');
		const pieces = inEntrySizedPieces(alice.written.map((entry) => entry.update));
		expect(pieces).toHaveLength(1);

		const bob = browser();
		bob.sheets.apply({ sheet: SHEET, update: pieces[0], at: 1 });
		expect(bob.sheets.get(SHEET)?.text.toString()).toBe('abc');
	});

	it('is split when it would not fit, and still adds up to the same text', () => {
		const alice = browser();
		const chunk = 'x'.repeat(100_000);
		type(alice, 0, chunk);
		type(alice, 0, chunk);
		type(alice, 0, chunk);
		type(alice, 0, chunk);

		const pieces = inEntrySizedPieces(alice.written.map((entry) => entry.update));
		expect(pieces.length).toBeGreaterThan(1);
		for (const piece of pieces) expect(piece.byteLength).toBeLessThanOrEqual(MAX_UPDATE_BYTES);

		const bob = browser();
		for (const update of pieces) bob.sheets.apply({ sheet: SHEET, update, at: 1 });
		expect(bob.sheets.get(SHEET)?.text.toString().length).toBe(400_000);
	});
});

describe('a sheet carried over to another project', () => {
	it('is its title and text, in pieces the editor would accept, whole characters each', () => {
		const text = `${'a'.repeat(MAX_INSERT_CHARS - 1)}😀${'b'.repeat(MAX_INSERT_CHARS)}`;
		const updates = updatesFor({ title: '  Notes \n of  May ', text });
		expect(stateFrom(updates)).toEqual({ title: 'Notes of May', text });

		// Applied one after another, each adds at most what the editor accepts,
		// and never half of a character.
		const doc = new Y.Doc();
		let before = '';
		for (const update of updates) {
			Y.applyUpdate(doc, update);
			const now = doc.getText('text').toString();
			expect(now.length - before.length).toBeLessThanOrEqual(MAX_INSERT_CHARS);
			expect(/[\uD800-\uDBFF]$/u.test(now)).toBe(false);
			before = now;
		}
		expect(before).toBe(text);
	});

	it('is written under one client ID of its own, not that of a sheet open here', () => {
		const here = browser();
		here.sheets.create(SHEET, 'Mine');
		const own = here.sheets.get(SHEET)?.doc.clientID;
		const writers = new Set(
			updatesFor({ title: 'Carried', text: 'Words' }).flatMap((update) =>
				Array.from(Y.parseUpdateMeta(update).from.keys())
			)
		);
		expect(writers.size).toBe(1);
		expect(writers.has(/** @type {number} */ (own))).toBe(false);
	});
});
