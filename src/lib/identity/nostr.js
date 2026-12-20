/**
 * Nostr authors: entries signed by a key a browser makes, vouched for by a
 * statement that the person's Nostr extension (Alby, nos2x, …) signs with
 * their Nostr key (`@le-space/orbitdb-identity-provider-nostr`).
 *
 * pad does not offer to start with Nostr yet. Every browser checks such
 * entries all the same, because OrbitDB refuses an entry whose identity type
 * it does not know, and with it every entry written on top of it. So the type
 * has to be known to every browser, and to the relay, before anybody writes
 * with it.
 */
import { useIdentityProvider } from '@orbitdb/core';
import {
	OrbitDBNostrIdentityProviderFunction,
	configureNostrIdentity
} from '@le-space/orbitdb-identity-provider-nostr';

/** The name pad's statements carry: the host people use it on. */
export const PAD_APP = 'pad.le-space.de';

/**
 * Whose statements this browser accepts. A statement says which app it lets a
 * browser write in. One that another site got signed for itself names that
 * site, and does not let it write here.
 *
 * A build for development or the tests is served from another host, and
 * accepts that host's statements too.
 *
 * @param {string | undefined} [host] where this page is served from
 * @returns {string[]}
 */
export function acceptedApps(host = globalThis.location?.host) {
	return import.meta.env.DEV && host && host !== PAD_APP ? [PAD_APP, host] : [PAD_APP];
}

/**
 * Let this browser check entries written under a Nostr key. Call it before
 * any database opens; calling it again does no harm.
 */
export function registerNostrAuthors() {
	try {
		useIdentityProvider(OrbitDBNostrIdentityProviderFunction);
	} catch {
		// Registered already.
	}
	configureNostrIdentity({ apps: acceptedApps() });
}

/**
 * The provider that writes as a Nostr key, through `signer` (a NIP-07
 * extension's `window.nostr`). The statement names the host this page is on.
 *
 * @param {any} signer
 */
export function nostrProvider(signer) {
	return OrbitDBNostrIdentityProviderFunction({ app: location.host, signer });
}
