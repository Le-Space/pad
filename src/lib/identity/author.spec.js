import { describe, expect, it } from 'vitest';
import {
	MAX_NAME_CHARS,
	SHORT_DID_CHARS,
	authorHue,
	cleanName,
	isPasskeyIdentity,
	shortDid
} from './author.js';

const DID = 'did:key:z4oJ8bFEFTyj5Kx2aZGmQQwpUBJ7VDFiMYwUSXpZqSEw2gYuwzR';

describe('a name', () => {
	it('keeps letters from every script, and counts characters, not code units', () => {
		expect(cleanName('Zoë 李 🙂')).toBe('Zoë 李 🙂');
		const emoji = '🙂'.repeat(MAX_NAME_CHARS + 5);
		expect(Array.from(/** @type {string} */ (cleanName(emoji)))).toHaveLength(MAX_NAME_CHARS);
	});

	it('is none when nothing is left of it', () => {
		expect(cleanName('\u200B\u200D')).toBeNull();
		expect(cleanName('')).toBeNull();
		expect(cleanName(undefined)).toBeNull();
	});

	it('turns line and paragraph separators into spaces', () => {
		expect(cleanName('Ana\u2028Bob\u2029')).toBe('Ana Bob');
	});
});

describe('a DID on screen', () => {
	it('is its last characters', () => {
		expect(shortDid(DID)).toBe(DID.slice(-SHORT_DID_CHARS));
		expect(shortDid(DID)).toHaveLength(SHORT_DID_CHARS);
	});

	it('has the same colour in every browser, and another DID mostly another', () => {
		expect(authorHue(DID)).toBe(authorHue(String(DID)));
		const hues = new Set(
			Array.from({ length: 50 }, (_, i) => authorHue(`${DID.slice(0, -2)}${i}`))
		);
		expect(hues.size).toBeGreaterThan(30);
		for (const hue of hues) expect(hue).toBeGreaterThanOrEqual(0);
		for (const hue of hues) expect(hue).toBeLessThan(360);
	});
});

describe('a passkey identity', () => {
	it('is a webauthn identity whose id is a DID', () => {
		expect(isPasskeyIdentity({ type: 'webauthn', id: DID })).toBe(true);
	});

	it.each([
		['nothing', undefined],
		['a key this browser made', { type: 'publickey', id: '03ab' }],
		['a webauthn identity without a DID', { type: 'webauthn', id: '03ab' }],
		['a DID of another kind of identity', { type: 'publickey', id: DID }]
	])('is not %s', (_what, identity) => {
		expect(isPasskeyIdentity(identity)).toBe(false);
	});
});
