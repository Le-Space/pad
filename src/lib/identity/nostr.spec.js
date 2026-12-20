import { describe, expect, it } from 'vitest';
import { Identities, KeyStore, MemoryStorage } from '@orbitdb/core';
import { OrbitDBNostrIdentityProviderFunction } from '@le-space/orbitdb-identity-provider-nostr';
import { createSoftwareSigner } from '@le-space/orbitdb-identity-provider-nostr/testing';
import { PAD_APP, acceptedApps, nostrProvider, registerNostrAuthors } from './nostr.js';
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
