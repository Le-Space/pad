import { describe, it, expect } from 'vitest';
import { appsAnswerOf } from './apps-answer.js';

// Made up, as in the specification's example.
const PEER = '12D3KooWNwxuvbxdgRfVHKgGBXjfEc6VMVT2pKZoKzsqAvNT5jie';
const LINK = `web+ucep:peer?v=1&peer=${PEER}&ext=invoice`;
const ENTRY = { ref: 'k2v8d3f1q9', name: 'Erika Mustermann', link: LINK, label: 'Invoices' };

/** @param {any} change */
const kept = (change) => appsAnswerOf({ apps: [{ ...ENTRY, ...change }] })?.apps.length;

describe('the apps an address book names', () => {
	it('reads an entry, and where the app is', () => {
		expect(appsAnswerOf({ apps: [ENTRY], next: 'Qm9vazI' })).toEqual({
			apps: [{ ...ENTRY, peerId: PEER, extensions: ['invoice'] }],
			next: 'Qm9vazI'
		});
		expect(appsAnswerOf({ apps: [] })).toEqual({ apps: [], next: null });
	});

	it('leaves out an entry that breaks a rule, and keeps the rest', () => {
		const answer = appsAnswerOf({
			apps: [null, 'an entry', { ...ENTRY, label: '' }, ENTRY, { ...ENTRY, ref: '../card' }]
		});
		expect(answer?.apps).toHaveLength(1);
	});

	it.each([
		['a website', { link: 'https://example.org/' }],
		['a link wrapped in a website', { link: `https://example.org/#${LINK}` }],
		['a script', { link: 'javascript:alert(1)' }],
		['an invitation', { link: LINK.replace('peer?', 'pair?') }],
		['no peer', { link: 'web+ucep:peer?v=1&peer=nobody&ext=invoice' }],
		['no extension', { link: LINK.replace('&ext=invoice', '') }],
		['a link that is too long', { link: LINK + '&x='.padEnd(1000, 'x') }],
		['a link with a space', { link: `${LINK} ` }],
		['no name', { name: undefined }],
		['a name that is no text', { name: ['Erika'] }],
		['a name with a line break', { name: 'Erika\nMustermann' }],
		['a label that turns text around', { label: 'Invoices \u202e' }],
		['a label that is too long', { label: 'x'.repeat(61) }]
	])('refuses %s', (_, change) => {
		expect(kept({})).toBe(1);
		expect(kept(change)).toBe(0);
	});

	it.each([
		['nothing', undefined],
		['no list', { apps: 'many' }],
		['more than was asked for', { apps: Array(21).fill(ENTRY) }],
		['a next that is no such word', { apps: [], next: 'a b' }]
	])('takes %s for no answer', (_, answer) => {
		expect(appsAnswerOf(answer)).toBeNull();
	});
});
