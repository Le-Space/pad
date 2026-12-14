/**
 * The ports the browser suite binds: the preview server and the local relay.
 *
 * Every one can be moved by an environment variable, because several suites
 * run on one machine and a port taken by another checkout is not a broken
 * server. The defaults are pad's own band, away from the ones the simple-todo
 * chapters use.
 *
 * Relay ports stay below 32768. Above that line the operating system hands the
 * number out to outgoing connections (macOS from 49152, Linux from 32768), and
 * the relay answers the resulting EADDRINUSE by moving its HTTP server to a
 * random port without saying so: the suite then waits for an answer on a port
 * nobody listens on, which looks like a relay that never started.
 */
export function ports() {
	const pick = (/** @type {string} */ env, /** @type {number} */ fallback) =>
		Number(process.env[env] ?? fallback);

	const chosen = {
		preview: pick('E2E_PREVIEW_PORT', 4190),
		relayHttp: pick('E2E_RELAY_HTTP_PORT', 4990),
		relayTcp: pick('E2E_RELAY_TCP_PORT', 4991),
		relayWs: pick('E2E_RELAY_WS_PORT', 4992),
		relayWebrtc: pick('E2E_RELAY_WEBRTC_PORT', 4993),
		relayWebrtcDirect: pick('E2E_RELAY_WEBRTC_DIRECT_PORT', 4996)
	};

	const ephemeral = Object.entries(chosen).filter(
		([name, port]) => name !== 'preview' && port >= 32768
	);
	if (ephemeral.length > 0) {
		throw new Error(
			`Relay ports must stay below 32768, these do not: ${ephemeral
				.map(([name, port]) => `${name}=${port}`)
				.join(', ')}. The operating system hands out higher numbers to outgoing ` +
				`connections, and the relay moves its HTTP server to a random port on the ` +
				`resulting EADDRINUSE without saying so.`
		);
	}

	return chosen;
}
