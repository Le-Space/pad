import { describe, expect, it } from 'vitest';
import { Identities, KeyStore, MemoryStorage } from '@orbitdb/core';
import { OrbitDBNostrIdentityProviderFunction } from '@le-space/orbitdb-identity-provider-nostr';
import { createSoftwareSigner } from '@le-space/orbitdb-identity-provider-nostr/testing';
import {
	PAD_APP,
	acceptedApps,
	nostrProvider,
	nostrWritesHere,
	registerNostrAuthors
} from './nostr.js';
import { authorDid } from './author.js';

async function identities() {
	return Identities({
		keystore: await KeyStore({ storage: await MemoryStorage() }),
		storage: await MemoryStorage()
	});
}

describe('the apps whose statements pad accepts', () => {
	it('is pad, and in a build for development the host it is served from', () => {
		expect(acceptedApps(PAD_APP)).toEqual([PAD_APP]);
		expect(acceptedApps('localhost:5173')).toEqual(
			import.meta.env.DEV ? [PAD_APP, 'localhost:5173'] : [PAD_APP]
		);
		expect(acceptedApps('localhost:5173', false)).toEqual([PAD_APP]);
		expect(acceptedApps('localhost:5173', true)).toEqual([PAD_APP, 'localhost:5173']);
	});
});

describe('where a Nostr key can write', () => {
	const gateway = 'bafybeih5j67b6lev2x32vr65ytrvedwvcfvufnd2sabt65qx54rqfnzzaq.ipfs.dweb.link';

	it('is pad.le-space.de only, in the build people use', () => {
		expect(nostrWritesHere(PAD_APP, false)).toBe(true);
		expect(nostrWritesHere(gateway, false)).toBe(false);
		expect(nostrWritesHere('localhost:5173', false)).toBe(false);
		expect(nostrWritesHere('', false)).toBe(false);
		expect(nostrWritesHere(undefined, false)).toBe(false);
	});

	it('is also the host a build for development is served from', () => {
		expect(nostrWritesHere('localhost:5173', true)).toBe(true);
		expect(nostrWritesHere(PAD_APP, true)).toBe(true);
	});

	it('is checked before the extension is asked anything', () => {
		const asked = { getPublicKey: 0, signEvent: 0 };
		const signer = {
			getPublicKey: async () => (asked.getPublicKey += 1),
			signEvent: async () => (asked.signEvent += 1)
		};
		expect(() => nostrProvider(signer, '')).toThrow(/writes in pad on pad\.le-space\.de/);
		expect(asked).toEqual({ getPublicKey: 0, signEvent: 0 });
	});
});

describe('an entry written under a Nostr key', () => {
	it('checks out in a browser that registered the type, and names its author', async () => {
		registerNostrAuthors();
		const writer = await identities();
		const identity = await writer.createIdentity({
			provider: nostrProvider(createSoftwareSigner())
		});

		const reader = await identities();
		expect(await reader.verifyIdentity(identity)).toBe(true);
		expect(authorDid(identity)).toMatch(/^did:nostr:[0-9a-f]{64}$/);
	});

	it('is refused when its statement was signed for another site', async () => {
		registerNostrAuthors();
		const writer = await identities();
		const identity = await writer.createIdentity({
			provider: OrbitDBNostrIdentityProviderFunction({
				app: 'other.example',
				signer: createSoftwareSigner()
			})
		});

		const reader = await identities();
		expect(await reader.verifyIdentity(identity)).toBe(false);
	});

	it('may be registered twice', () => {
		registerNostrAuthors();
		expect(() => registerNostrAuthors()).not.toThrow();
	});
});
