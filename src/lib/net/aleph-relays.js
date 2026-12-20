/**
 * Relays found on Aleph, for when the one this build was made with is gone.
 *
 * A relay that is deployed again on Aleph comes back with a new peer ID and a
 * new `*.2n6.me` name, and the address baked into pad points nowhere until pad
 * is built again. So pad also looks where the relays announce themselves: the
 * signed registrations on Aleph (`@le-space/aleph-bootstrap`, as deContact
 * does). The relays found there are remembered, and dialled at once on the
 * next start; Aleph is asked again when nothing is remembered, when what is
 * remembered is six hours old, or when none of it answers within ten seconds.
 *
 * Only Le Space's own relays count: a registration must carry an owner
 * authorization signed by one of `TRUSTED_RELAY_OWNERS`, and the relay's own
 * key must vouch for it too. Anyone can post to the Aleph channel; a relay
 * that is not ours would see the IP address of every browser that dials it.
 *
 * What is remembered follows the storage choice: with "keep nothing" it lives
 * as long as the tab (`storage/browser-memory.js`).
 */
import {
	alephBootstrapDiscovery,
	createAlephRelayCache,
	relayCacheKey
} from '@le-space/aleph-bootstrap';
import { forget, recall, remember } from '../storage/browser-memory.js';
import { isDevelopment } from './relay-bootstrap-addrs.js';

/** The kind of relay pad can use: orbitdb-relay. */
export const ALEPH_RELAY_PROFILE = 'orbitdb-relay';

/**
 * Le Space's production orbitdb-relays. A deployed relay registers as
 * `relay:orbitdb-relay:orbitdb-relay:<instance>`; the name finds it on
 * whatever instance it runs, and keeps out the throwaway relays that smoke and
 * E2E runs register in the same channel.
 */
export const ALEPH_RELAY_REGISTRATION = 'relay:orbitdb-relay:orbitdb-relay';

/**
 * The Aleph accounts that run Le Space's relays. The same two the deploy
 * trusts when it picks the relay to bake in
 * (`tools/aleph/aleph-bootstrap-discovery.js`).
 */
export const TRUSTED_RELAY_OWNERS = Object.freeze([
	// relay-button
	'0x28129bdDa64310221480d4eF903446b0cdFD4BEb',
	// orbitdb-relay
	'0x2bd014B41FEa490320187b5FAdf413dab88f7628'
]);

/** The peer store tag of the relays found on Aleph. */
export const ALEPH_RELAY_TAG = 'aleph-bootstrap';

/**
 * Whether this build looks on Aleph. Not in a build for development or the
 * tests: those have a relay of their own, and must never reach Le Space's.
 * `VITE_ALEPH_RELAY_DISCOVERY=false` turns it off in production too.
 *
 * @param {{ development?: boolean, setting?: string }} [build]
 */
export function alephRelaysEnabled({
	development = isDevelopment,
	setting = import.meta.env.VITE_ALEPH_RELAY_DISCOVERY
} = {}) {
	return !development && setting !== 'false';
}

/** Where the found relays are remembered: wherever the storage choice says. */
export const relayCacheStorage = Object.freeze({
	getItem: (/** @type {string} */ key) => recall(key),
	setItem: (/** @type {string} */ key, /** @type {string} */ value) => remember(key, value),
	removeItem: (/** @type {string} */ key) => forget(key)
});

/** What the discovery is told: the scope, the owners, and where to remember. */
export function alephRelayOptions() {
	const scope = {
		profile: ALEPH_RELAY_PROFILE,
		registrationId: ALEPH_RELAY_REGISTRATION,
		trustedOwnerAddresses: TRUSTED_RELAY_OWNERS
	};
	return {
		...scope,
		browserDialableOnly: true,
		tagName: ALEPH_RELAY_TAG,
		// The cache is told the owners too: what it remembered is checked again
		// on every load. Its key names the scope, as the package's own would.
		cache: createAlephRelayCache({
			key: relayCacheKey(scope),
			storage: relayCacheStorage,
			trustedOwnerAddresses: TRUSTED_RELAY_OWNERS
		})
	};
}

/** The libp2p service that finds, remembers and dials the relays on Aleph. */
export function alephRelays() {
	return alephBootstrapDiscovery(alephRelayOptions());
}
