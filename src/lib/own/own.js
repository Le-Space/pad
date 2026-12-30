/**
 * A passkey's own store, in no project: a part that stays on this device and
 * a part that all its devices share.
 */
import { openDeviceStore } from './sealed-store.js';
import { openSharedStore } from './shared-store.js';
import { openOwnLog } from './own-log.js';

/**
 * @typedef {{
 *   device: import('./sealed-store.js').DeviceStore,
 *   shared: import('./shared-store.js').SharedStore,
 *   close: () => Promise<void>
 * }} OwnStore
 */

/**
 * Derives the keys and does nothing else: no database, no subscription. The
 * caller wipes `prfOutput` once this has resolved.
 *
 * @param {Uint8Array} prfOutput
 * @param {any} helia
 * @returns {Promise<OwnStore>}
 */
export async function openOwnStore(prfOutput, helia) {
	const [device, shared] = await Promise.all([
		openDeviceStore(prfOutput),
		openSharedStore(prfOutput, (keys) => openOwnLog(helia, keys))
	]);
	return {
		device,
		shared,
		close: async () => void (await Promise.all([device.close(), shared.close()]))
	};
}
