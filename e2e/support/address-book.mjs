/**
 * An address book for the browser suite: a peer of its own in the test's
 * process, with a place at the relay the suite starts, as an open tab of a
 * contacts app has one. All data made up.
 */
import { readFileSync } from 'node:fs';
import { createProvider, memoryStore } from '@le-space/ucep';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { identify, identifyPush } from '@libp2p/identify';
import { webSockets } from '@libp2p/websockets';
import { createLibp2p } from 'libp2p';

const SCOPE = 'contacts:app:read';
const APPS = [
	{
		ref: 'card1',
		name: 'Erika Mustermann',
		link: 'web+ucep:peer?v=1&peer=12D3KooWNwxuvbxdgRfVHKgGBXjfEc6VMVT2pKZoKzsqAvNT5jie&ext=invoice',
		label: 'Invoices'
	}
];

export async function openAddressBook() {
	const { multiaddr: relay } = JSON.parse(
		readFileSync(new URL('../relay-info.json', import.meta.url), 'utf8')
	);
	const libp2p = await createLibp2p({
		addresses: { listen: [`${relay}/p2p-circuit`] },
		transports: [webSockets(), circuitRelayTransport()],
		connectionEncrypters: [noise()],
		streamMuxers: [yamux()],
		services: { identify: identify(), identifyPush: identifyPush() }
	});
	const grants = memoryStore();
	const provider = createProvider({
		libp2p,
		signIn: true,
		confirmInvitations: true,
		store: { grants },
		manifest: {
			id: 'contacts',
			name: 'Contacts (test)',
			version: '0.5.0',
			publicUrl: 'https://contacts.example/',
			scopes: [{ name: SCOPE, description: 'See which apps your contacts show you' }]
		},
		commands: {
			help: { handler: () => ({ commands: [] }) },
			apps: { scope: SCOPE, handler: () => ({ apps: APPS }) }
		}
	});
	await provider.start();

	/** @type {any[]} */
	const pending = [];
	provider.events.addEventListener('pairing:pending', (/** @type {any} */ event) =>
		pending.push(event.detail)
	);

	return {
		peerId: libp2p.peerId.toString(),
		/** The pairings its person was shown, each with what stands there: `sas`, `did`, `label`. */
		pending,
		grants: () => provider.grants(),
		/** The secrets it shares with the apps paired, to look for where they must not be. */
		secrets: async () =>
			(await grants.values()).map((/** @type {any} */ grant) => grant.secretHex).filter(Boolean),
		invite: async () => (await provider.createInvitation({ scopes: [SCOPE] })).uri,
		/** @param {string} code the digits the other screen shows */
		approve: (code) => provider.approve(pending.at(-1).id, { code }),
		close: async () => {
			await provider.stop();
			await libp2p.stop();
		}
	};
}
