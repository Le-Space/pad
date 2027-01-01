<script>
	/**
	 * The app switch in the header (constellation.js), given what pad knows of
	 * the address book. Opening it is the click that looks that up.
	 */
	import { defineAppConstellation } from './constellation.js';
	import { LOOKS, TEXTS, switchState } from './model.js';

	/**
	 * @type {{
	 *   connection: import('$lib/contacts/connection.svelte.js').Connection,
	 *   onConnect: () => void
	 * }} `onConnect`: show where an invitation is pasted
	 */
	let { connection, onConnect } = $props();

	defineAppConstellation();

	/** @type {import('./constellation.js').AppConstellation | undefined} */
	let element = $state();
	const shown = $derived(switchState(connection.known));

	function connect() {
		// The box opens in the page; the panel would cover it.
		element?.close();
		onConnect();
	}
</script>

<app-constellation
	bind:this={element}
	network={shown.network}
	apps={shown.apps}
	self={LOOKS.self}
	texts={TEXTS}
	onopened={() => void connection.look()}
	onretry={() => void connection.look()}
	onconnect={connect}
	ondisconnect={() => void connection.disconnect()}
	data-testid="apps"
></app-constellation>
