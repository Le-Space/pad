/**
 * Nostr authors: entries signed by a key a browser makes, vouched for by a
 * statement that the person's Nostr extension (Alby, nos2x, …) signs with
 * their Nostr key (`@le-space/orbitdb-identity-provider-nostr`).
 *
 * Every browser checks such entries, also one that never starts with Nostr,
 * because OrbitDB refuses an entry whose identity type it does not know, and
 * with it every entry written on top of it.
 */
import { useIdentityProvider } from '@orbitdb/core';
import {
	OrbitDBNostrIdentityProviderFunction,
	configureNostrIdentity
} from '@le-space/orbitdb-identity-provider-nostr';

import { acceptedApps, nostrWritesHere } from './nostr-apps.js';

export { PAD_APP, acceptedApps, nostrWritesHere } from './nostr-apps.js';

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
 * extension's `window.nostr`). The statement names the host this page is on,
 * so on a host whose statements pad refuses it throws, before the extension is
 * asked anything.
 *
 * @param {any} signer
 * @param {string} [host] where this page is served from
 */
export function nostrProvider(signer, host = location.host) {
	if (!nostrWritesHere(host)) {
		throw new Error(
			`a Nostr key writes in pad on ${acceptedApps(host).join(' or ')} only, not on ${host}`
		);
	}
	return OrbitDBNostrIdentityProviderFunction({ app: host, signer });
}
