import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createAuthorship, writersOf } from './authorship.js';

const ALICE = 'did:key:z4oJ8AliceAliceAliceAliceAliceAliceAliceAliceAli';
const BOB = 'did:key:z4oJ8BobBobBobBobBobBobBobBobBobBobBobBobBobBob';

/**
 * Identity documents and what they resolve to: two sessions of Alice's
 * passkey, one of Bob's, two browsers without a passkey.
 *
 * @type {Record<string, { did: string | null }>}
 */
const documents = {
	alice1: { did: ALICE },
	alice2: { did: ALICE },
	bob: { did: BOB },
	anon1: { did: null },
	anon2: { did: null }
};
/** @param {string} hash */
const resolve = (hash) => documents[hash];

/**
 * A document typing under a client ID of our choosing, and its updates.
 *
 * The client ID is set after what the document starts from is read in: Yjs
 * gives a document a new client ID when it reads somebody else's text under
 * its own, which is exactly what a forger has to avoid.
 *
 * @param {number} client
 * @param {Uint8Array[]} [startFrom] updates the document holds first
 */
function typist(client, startFrom = []) {
	const doc = new Y.Doc();
	for (const update of startFrom) Y.applyUpdate(doc, update);
	doc.clientID = client;
	/** @type {Uint8Array[]} */
	const updates = [];
	doc.on('update', (/** @type {Uint8Array} */ update) => updates.push(update));
	return {
		doc,
		/** @param {string} text */
		type(text) {
			doc.getText('text').insert(doc.getText('text').length, text);
			return /** @type {Uint8Array} */ (updates.at(-1));
		}
	};
}

describe('the client IDs an update writes under', () => {
	it('are those of the document it was typed in', () => {
		expect(writersOf(typist(7).type('hello'))).toEqual([7]);
	});

	it('leave out the authors whose text it deletes', () => {
		const alice = typist(1);
		const bob = typist(2);
		Y.applyUpdate(bob.doc, alice.type('hello'));
		/** @type {Uint8Array[]} */
		const deletions = [];
		bob.doc.on('update', (/** @type {Uint8Array} */ update) => deletions.push(update));
		bob.doc.getText('text').delete(0, 5);
		expect(writersOf(deletions[0])).toEqual([]);
	});

	it('are none for bytes that are no update', () => {
		expect(writersOf(new Uint8Array([255, 255, 255]))).toEqual([]);
	});
});

describe('a client ID', () => {
	it("is its author's while only that author's entries wrote under it", () => {
		const authorship = createAuthorship();
		const alice = typist(1);
		authorship.record('s', alice.type('one'), 'alice1');
		authorship.record('s', alice.type(' two'), 'alice1');
		expect(authorship.ownerOf('s', 1, resolve)).toBe(ALICE);
	});

	it('stays one author across two sessions of the same passkey', () => {
		const authorship = createAuthorship();
		const alice = typist(1);
		authorship.record('s', alice.type('one'), 'alice1');
		authorship.record('s', alice.type(' two'), 'alice2');
		expect(authorship.ownerOf('s', 1, resolve)).toBe(ALICE);
	});

	it("is nobody's once another author wrote under it, in whatever order they came", () => {
		const alice = typist(1);
		const hers = alice.type('one');
		// Bob writes an entry under Alice's client ID, signed with his own passkey.
		const his = typist(1, [hers]).type(' forged');
		expect(writersOf(his)).toEqual([1]);

		const first = createAuthorship();
		first.record('s', hers, 'alice1');
		first.record('s', his, 'bob');
		const second = createAuthorship();
		second.record('s', his, 'bob');
		second.record('s', hers, 'alice1');

		expect(first.ownerOf('s', 1, resolve)).toBeNull();
		expect(second.ownerOf('s', 1, resolve)).toBeNull();
	});

	it("is nobody's when an entry without a passkey wrote under it too", () => {
		const authorship = createAuthorship();
		const update = typist(1).type('one');
		authorship.record('s', update, 'alice1');
		authorship.record('s', update, 'anon1');
		expect(authorship.ownerOf('s', 1, resolve)).toBeNull();
	});

	it("is nobody's when written without a passkey only", () => {
		const authorship = createAuthorship();
		authorship.record('s', typist(1).type('one'), 'anon1');
		expect(authorship.ownerOf('s', 1, resolve)).toBeNull();
	});

	it("is nobody's when two browsers without a passkey wrote under it", () => {
		const authorship = createAuthorship();
		const update = typist(1).type('one');
		authorship.record('s', update, 'anon1');
		authorship.record('s', update, 'anon2');
		expect(authorship.ownerOf('s', 1, resolve)).toBeNull();
	});

	it('cannot be told while one of its signers is unread, unless two others disagree', () => {
		const authorship = createAuthorship();
		const update = typist(1).type('one');
		authorship.record('s', update, 'alice1');
		authorship.record('s', update, 'unread');
		expect(authorship.ownerOf('s', 1, resolve)).toBeUndefined();
		authorship.record('s', update, 'bob');
		expect(authorship.ownerOf('s', 1, resolve)).toBeNull();
	});

	it('belongs to its sheet: the same number on another sheet is another client', () => {
		const authorship = createAuthorship();
		authorship.record('s', typist(1).type('one'), 'alice1');
		authorship.record('t', typist(1).type('two'), 'bob');
		expect(authorship.ownerOf('s', 1, resolve)).toBe(ALICE);
		expect(authorship.ownerOf('t', 1, resolve)).toBe(BOB);
		expect(authorship.ownerOf('u', 1, resolve)).toBeUndefined();
	});

	it('lists every identity document that wrote on a sheet, to be read', () => {
		const authorship = createAuthorship();
		authorship.record('s', typist(1).type('one'), 'alice1');
		authorship.record('s', typist(2).type('two'), 'bob');
		expect(authorship.signersOn('s')).toEqual(new Set(['alice1', 'bob']));
	});
});
