/**
 * Where a Nostr key can write in pad. A statement names the host it was signed
 * on, and every pad browser accepts only its own host's. This module imports
 * nothing, so the start page can ask it without loading the provider.
 */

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
 * @param {boolean} [dev] whether this is a build for development or the tests
 * @returns {string[]}
 */
export function acceptedApps(host = globalThis.location?.host, dev = import.meta.env.DEV) {
	return dev && host && host !== PAD_APP ? [PAD_APP, host] : [PAD_APP];
}

/**
 * Whether a Nostr key can write from this page. Elsewhere, on an IPFS
 * gateway's copy of pad for one, the statement would name that host, and every
 * pad browser would refuse each entry written under it.
 *
 * @param {string | undefined} [host] where this page is served from
 * @param {boolean} [dev] whether this is a build for development or the tests
 */
export function nostrWritesHere(host = globalThis.location?.host, dev = import.meta.env.DEV) {
	return Boolean(host) && acceptedApps(host, dev).includes(/** @type {string} */ (host));
}
