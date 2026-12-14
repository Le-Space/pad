import { describe, expect, it } from 'vitest';
import {
	ENTRY_VERSION,
	MAX_UPDATE_BYTES,
	isSheetId,
	makeEntry,
	newSheetId,
	readEntry
} from './entry.js';

const update = new Uint8Array([1, 2, 3]);
const VERSION = 'zdpuAvHy8zGK2ZjswigB4SZKhjx4US9Ed1VwbisaFd2tRyDmp';

describe('an entry', () => {
	it('is read back as it was made', () => {
		const entry = makeEntry('k3x9p2mwq1', update, 1765700000000);
		expect(entry).toEqual({ v: ENTRY_VERSION, sheet: 'k3x9p2mwq1', update, at: 1765700000000 });
		expect(readEntry(entry)).toEqual({
			sheet: 'k3x9p2mwq1',
			update,
			at: 1765700000000,
			restores: null
		});
	});

	it('says which version it goes back to, if it is a restore', () => {
		const entry = makeEntry('k3x9p2mwq1', update, 1, { restores: VERSION });
		expect(entry.restores).toBe(VERSION);
		expect(readEntry(entry)?.restores).toBe(VERSION);
	});

	it('cannot be made to restore something that is no entry', () => {
		expect(() => makeEntry('k3x9p2mwq1', update, 1, { restores: 'yesterday' })).toThrow(TypeError);
	});

	it.each([
		['a number', 7],
		['words', 'the good one'],
		['markup', '<img src=x onerror=alert(1)>'],
		['something very long', `z${'a'.repeat(200)}`]
	])(
		'is still read when what it says it restores is %s, without that statement',
		(_what, restores) => {
			expect(readEntry({ v: 1, sheet: 'k3x9p2mwq1', update, at: 1, restores })).toEqual({
				sheet: 'k3x9p2mwq1',
				update,
				at: 1,
				restores: null
			});
		}
	);

	it('cannot be made larger than a reader accepts', () => {
		expect(() => makeEntry('k3x9p2mwq1', new Uint8Array(MAX_UPDATE_BYTES + 1))).toThrow(RangeError);
		expect(makeEntry('k3x9p2mwq1', new Uint8Array(MAX_UPDATE_BYTES)).update.byteLength).toBe(
			MAX_UPDATE_BYTES
		);
	});

	it('cannot be made for something that is no sheet id', () => {
		expect(() => makeEntry('../etc', update)).toThrow(TypeError);
	});

	it.each([
		['nothing', null],
		['a string', 'hello'],
		['another version', { v: 2, sheet: 'k3x9p2mwq1', update, at: 1 }],
		['no version', { sheet: 'k3x9p2mwq1', update, at: 1 }],
		['a sheet id that is none', { v: 1, sheet: 'NOT VALID', update, at: 1 }],
		['an update that is no bytes', { v: 1, sheet: 'k3x9p2mwq1', update: [1, 2, 3], at: 1 }],
		['an empty update', { v: 1, sheet: 'k3x9p2mwq1', update: new Uint8Array(0), at: 1 }],
		[
			'an update that is too large',
			{ v: 1, sheet: 'k3x9p2mwq1', update: new Uint8Array(MAX_UPDATE_BYTES + 1), at: 1 }
		],
		['a time that is no number', { v: 1, sheet: 'k3x9p2mwq1', update, at: 'now' }],
		['a time that is not finite', { v: 1, sheet: 'k3x9p2mwq1', update, at: Infinity }]
	])('is refused when it carries %s', (_what, value) => {
		expect(readEntry(value)).toBeNull();
	});
});

describe('a sheet id', () => {
	it('is ten lower-case letters and digits', () => {
		for (let i = 0; i < 200; i += 1) {
			const id = newSheetId();
			expect(id).toMatch(/^[a-z0-9]{10}$/);
			expect(isSheetId(id)).toBe(true);
		}
	});

	it('does not repeat', () => {
		const ids = new Set(Array.from({ length: 500 }, newSheetId));
		expect(ids.size).toBe(500);
	});
});
