import { describe, expect, it } from 'vitest';
import {
	MAX_NAME_CHARS,
	SHORT_DID_CHARS,
	SHORT_NPUB_CHARS,
	authorDid,
	authorHue,
	cleanName,
	isNostrIdentity,
	isPasskeyIdentity,
	keyKind,
	longDid,
	shortDid
} from './author.js';

const DID = 'did:key:z4oJ8bFEFTyj5Kx2aZGmQQwpUBJ7VDFiMYwUSXpZqSEw2gYuwzR';
// NIP-19's own example: this key and its npub.
const NOSTR_DID = 'did:nostr:7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e';
const NPUB = 'npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg';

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

describe('a Nostr key on screen', () => {
	it('is the end of its npub, which is how people know it', () => {
		expect(longDid(NOSTR_DID)).toBe(NPUB);
		expect(shortDid(NOSTR_DID)).toBe(NPUB.slice(-SHORT_NPUB_CHARS));
		expect(keyKind(NOSTR_DID)).toBe('Nostr key');
	});

	it('leaves a passkey as it was', () => {
		expect(longDid(DID)).toBe(DID);
		expect(keyKind(DID)).toBe('passkey');
	});

	it('has a colour of its own, the same in every browser', () => {
		expect(authorHue(NOSTR_DID)).toBe(authorHue(String(NOSTR_DID)));
		expect(authorHue(NOSTR_DID)).not.toBe(authorHue(NPUB));
	});
});

describe('an author a reader can name', () => {
	it('is a passkey or a Nostr key', () => {
		expect(authorDid({ type: 'webauthn', id: DID })).toBe(DID);
		expect(authorDid({ type: 'nostr', id: NOSTR_DID })).toBe(NOSTR_DID);
		expect(isNostrIdentity({ type: 'nostr', id: NOSTR_DID })).toBe(true);
	});

	it.each([
		['nothing', undefined],
		['a key this browser made', { type: 'publickey', id: '03ab' }],
		['a Nostr identity without a did:nostr', { type: 'nostr', id: DID }],
		['a did:nostr of another kind of identity', { type: 'publickey', id: NOSTR_DID }]
	])('is not %s', (_what, identity) => {
		expect(authorDid(identity)).toBeNull();
	});
});
