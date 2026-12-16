import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { colourRanges } from './colour-ranges.js';

const ALICE = 'did:key:z4oJ8Alice';
const BOB = 'did:key:z4oJ8Bob';

/**
 * Two documents of one sheet, kept in step: Alice types under client 1, Bob
 * under client 2.
 */
function twoWriters() {
	const alice = new Y.Doc();
	alice.clientID = 1;
	const bob = new Y.Doc();
	bob.clientID = 2;
	alice.on('update', (/** @type {Uint8Array} */ update) => Y.applyUpdate(bob, update));
	bob.on('update', (/** @type {Uint8Array} */ update) => Y.applyUpdate(alice, update));
	return { alice, bob, text: bob.getText('text') };
}

/** @type {(client: number) => string | null | undefined} */
const owners = (client) => ({ 1: ALICE, 2: BOB })[client];
const nobodyHere = { client: 99, did: null };

describe('the colours of a text', () => {
	it('follow who typed each stretch, in order', () => {
		const { alice, bob, text } = twoWriters();
		alice.getText('text').insert(0, 'Hello ');
		bob.getText('text').insert(6, 'world');
		alice.getText('text').insert(11, '!');
		expect(text.toString()).toBe('Hello world!');
		expect(colourRanges(text, owners, nobodyHere)).toEqual([
			{ from: 0, to: 6, did: ALICE },
			{ from: 6, to: 11, did: BOB },
			{ from: 11, to: 12, did: ALICE }
		]);
	});

	it('join the stretches of one author that touch', () => {
		const { alice, text } = twoWriters();
		alice.getText('text').insert(0, 'one');
		alice.getText('text').insert(3, ' two');
		expect(colourRanges(text, owners, nobodyHere)).toEqual([{ from: 0, to: 7, did: ALICE }]);
	});

	it('skip what was deleted, and close the gap it leaves', () => {
		const { alice, bob, text } = twoWriters();
		alice.getText('text').insert(0, 'Hello ');
		bob.getText('text').insert(6, 'big ');
		alice.getText('text').insert(10, 'world');
		bob.getText('text').delete(6, 4);
		expect(text.toString()).toBe('Hello world');
		expect(colourRanges(text, owners, nobodyHere)).toEqual([{ from: 0, to: 11, did: ALICE }]);
	});

	it("leave text that is nobody's, or not known yet, without a colour", () => {
		const { alice, bob, text } = twoWriters();
		alice.getText('text').insert(0, 'ab');
		bob.getText('text').insert(2, 'cd');
		expect(colourRanges(text, (client) => (client === 1 ? null : undefined), nobodyHere)).toEqual(
			[]
		);
	});

	it('give text typed here, and not in the log yet, the colour of whoever writes here', () => {
		const { alice, text } = twoWriters();
		alice.getText('text').insert(0, 'mine');
		expect(colourRanges(text, () => undefined, { client: 1, did: ALICE })).toEqual([
			{ from: 0, to: 4, did: ALICE }
		]);
	});

	it("do not give text typed here a colour once its client ID is nobody's", () => {
		const { alice, text } = twoWriters();
		alice.getText('text').insert(0, 'mine');
		expect(colourRanges(text, () => null, { client: 1, did: ALICE })).toEqual([]);
	});

	it('count positions as the editor does, in UTF-16 code units', () => {
		const { alice, bob, text } = twoWriters();
		alice.getText('text').insert(0, '🙂é');
		bob.getText('text').insert(3, 'x');
		expect(colourRanges(text, owners, nobodyHere)).toEqual([
			{ from: 0, to: 3, did: ALICE },
			{ from: 3, to: 4, did: BOB }
		]);
	});
});
