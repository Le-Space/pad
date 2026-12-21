<script>
	/**
	 * Who wrote something, as far as anyone can tell: a passkey's DID or a
	 * Nostr key's, short, with the name its author gave -- or "anonymous".
	 *
	 * The DID is what OrbitDB checked. The name is what the author typed, so it
	 * stands in quotes, and a name without a passkey or a Nostr key is not shown at all.
	 */
	import { authorHue, keyKind, longDid, shortDid } from '$lib/identity/author.js';

	/** @type {{ did: string | null | undefined, name?: string | null }} undefined: not looked up yet */
	let { did, name = null } = $props();
</script>

{#if did === undefined}
	<span data-testid="author" data-pending="true">…</span>
{:else if did}
	<span
		class="inline-flex items-baseline gap-1"
		title={`Checked: signed with the ${keyKind(did)} ${longDid(did)}.${name ? ' The name is what its author typed; anyone can type any name.' : ''}`}
		data-testid="author"
		data-did={did}
		data-name={name ?? ''}
	>
		<span
			class="inline-block h-2.5 w-2.5 self-center rounded-full"
			style:background-color={`hsl(${authorHue(did)} 65% 50%)`}
			aria-hidden="true"
		></span>
		{#if name}<span class="text-heading">“{name}”</span>{/if}
		<span class="font-mono" data-testid="author-short">{shortDid(did)}</span>
	</span>
{:else}
	<span data-testid="author" data-did="" data-name=""
		>anonymous<span class="sr-only">
			(no passkey or Nostr key: nothing ties this to a person)</span
		></span
	>
{/if}
