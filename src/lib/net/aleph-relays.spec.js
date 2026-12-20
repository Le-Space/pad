import { afterEach, describe, expect, it } from 'vitest';
import {
	createAlephRelayCache,
	memoryRelayCacheStorage,
	relayCacheKey
} from '@le-space/aleph-bootstrap';
import { forgetSession, honourStorageChoice } from '../storage/browser-memory.js';
import { setPersistentStorageEnabled } from '../storage/storage-mode.js';
import {
	ALEPH_RELAY_PROFILE,
	ALEPH_RELAY_REGISTRATION,
	ALEPH_RELAY_TAG,
	TRUSTED_RELAY_OWNERS,
	alephRelayOptions,
	alephRelaysEnabled,
	relayCacheStorage
} from './aleph-relays.js';
import { createLibp2pConfig } from './libp2p-config.js';

honourStorageChoice();

afterEach(() => {
	forgetSession();
	localStorage.clear();
});

const SCOPE = { profile: ALEPH_RELAY_PROFILE, registrationId: ALEPH_RELAY_REGISTRATION };

/**
 * A registration that names one of Le Space's accounts as its owner, and
 * carries no signature to show it.
 */
function claimedRegistration() {
	const now = Date.now();
	return {
		hash: 'claimed',
		itemHash: 'claimed',
		address: '0x0000000000000000000000000000000000000001',
		ref: null,
		type: 'relay-bootstrap-v2',
		time: now / 1000,
		content: {
			peerId: '12D3KooWAX2ARgYnWjrAPHiM9hAXBvGUaQ9iK1PBNCV4FbMBRDVu',
			multiaddrs: [
				'/dns4/claimed-relay-name-here.2n6.me/tcp/443/tls/ws/p2p/12D3KooWAX2ARgYnWjrAPHiM9hAXBvGUaQ9iK1PBNCV4FbMBRDVu'
			],
			registrationId: `${ALEPH_RELAY_REGISTRATION}:claimed`,
			profile: ALEPH_RELAY_PROFILE,
			ownerAddress: TRUSTED_RELAY_OWNERS[1],
			updatedAt: now
		}
	};
}

describe('looking for relays on Aleph', () => {
	it('happens in a production build, unless it is turned off', () => {
		expect(alephRelaysEnabled({ development: false })).toBe(true);
		expect(alephRelaysEnabled({ development: false, setting: 'false' })).toBe(false);
	});

	it('never happens in a build for development or the tests, which have a relay of their own', () => {
		expect(alephRelaysEnabled({ development: true })).toBe(false);
		expect(alephRelaysEnabled()).toBe(false);
	});

	it("is not in this build's libp2p config, and the relay it was made with is", async () => {
		const config = await createLibp2pConfig();
		expect(config.services.alephRelays).toBeUndefined();
		expect(config.services.bootstrap).toBeDefined();
	});

	it("asks for Le Space's orbitdb-relays only, signed by their owners, at addresses a browser can dial", () => {
		const options = alephRelayOptions();
		expect(options).toMatchObject({
			...SCOPE,
			trustedOwnerAddresses: TRUSTED_RELAY_OWNERS,
			browserDialableOnly: true,
			tagName: ALEPH_RELAY_TAG
		});
		// An https page must never be handed a plain ws:// address.
		expect(options).not.toHaveProperty('allowInsecureWebSockets');
		expect(options.cache.key).toBe(relayCacheKey(SCOPE));
	});
});

describe('the relays it remembers', () => {
	it('are not taken for ours because a registration says so', async () => {
		const ours = alephRelayOptions().cache;
		await ours.save([claimedRegistration()]);
		expect(await ours.load()).toEqual([]);

		// A cache told nothing about owners would have dialled it.
		const trusting = createAlephRelayCache({ storage: memoryRelayCacheStorage() });
		await trusting.save([claimedRegistration()]);
		expect(await trusting.load()).toHaveLength(1);
	});

	it('stay on the device when the reader keeps things there', async () => {
		setPersistentStorageEnabled(true);
		relayCacheStorage.setItem('relays', '{"version":1}');
		expect(localStorage.getItem('relays')).toBe('{"version":1}');
	});

	it('last only as long as the tab when the reader keeps nothing', async () => {
		setPersistentStorageEnabled(false);
		relayCacheStorage.setItem('relays', '{"version":1}');
		expect(localStorage.length).toBe(0);
		expect(relayCacheStorage.getItem('relays')).toBe('{"version":1}');
		relayCacheStorage.removeItem('relays');
		expect(relayCacheStorage.getItem('relays')).toBeNull();
	});
});
