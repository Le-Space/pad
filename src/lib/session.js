/**
 * One browser's session: its node, and the project it has open.
 *
 * Imported on demand, after the start screen was answered. Everything heavy
 * (libp2p, Helia, OrbitDB, Yjs) hangs off this module, so nothing of it loads
 * before somebody said they want to connect.
 */
import {
	describeConnections,
	describePubsub,
	onConnectionsChanged,
	relayPeerIds,
	startNode,
	stopNode
} from './p2p/node.js';
import { getWebRTCEnabled } from './net/webrtc-settings.js';
import { openProject } from './project/project.js';

/**
 * @param {string} words the project's three words, normalised
 * @param {{ onChange?: () => void }} [options]
 */
export async function openSession(words, { onChange } = {}) {
	const node = await startNode();
	const project = await openProject(node.orbitdb, words, { onChange });
	const stopWatching = onConnectionsChanged(() => onChange?.());
	const relays = relayPeerIds();

	/** What the status line shows. */
	function status() {
		const connected = new Set(
			describeConnections().map(
				(/** @type {{ remotePeer: string | null }} */ connection) => connection.remotePeer
			)
		);
		return {
			relay: Array.from(relays).some((relay) => connected.has(relay)),
			// The peers this project's log is exchanged with, without the relay.
			others: project.peers().filter((peer) => !relays.has(peer)).length,
			saving: project.isSaving()
		};
	}

	async function close() {
		stopWatching();
		await project.close();
		await stopNode();
	}

	const session = { peerId: node.peerId, project, status, close };
	installTestHook(session, relays);
	return session;
}

/**
 * What the browser tests read. Present only in a build made for them.
 *
 * @param {{ peerId: string, project: Awaited<ReturnType<typeof openProject>> }} session
 * @param {Set<string>} relays
 */
function installTestHook({ peerId, project }, relays) {
	if (typeof window === 'undefined' || import.meta.env.VITE_E2E !== 'true') return;

	/** @type {any} */ (window).__padE2E = {
		getPeerId: () => peerId,
		getRelayPeerIds: () => Array.from(relays),
		getConnections: describeConnections,
		getPubsubState: describePubsub,
		getWebRTCEnabled,
		getProject: () => ({
			words: project.words,
			address: project.address,
			entries: project.entryCount(),
			refused: project.refusedCount(),
			peers: project.peers(),
			saving: project.isSaving()
		}),
		getHeads: () => project.heads(),
		getSheets: () => project.sheets.list(),
		getText: (/** @type {string} */ id) => project.sheets.get(id)?.text.toString() ?? null,
		getVersions: (/** @type {string} */ id) =>
			project
				.versions(id)
				.map(({ hash, at, author, restores }) => ({ hash, at, author, restores })),
		getVersionText: async (/** @type {string} */ id, /** @type {string} */ hash) =>
			(await project.versionAt(id, hash)).text,
		settled: () => project.settled()
	};
}
