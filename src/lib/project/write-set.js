/**
 * A private project's access controller that lets its write set arrive before
 * it refuses anyone.
 *
 * A device that opens a private project hears two logs from its peers: the
 * project's entries, and the access controller's write set. They come by
 * separate heads exchanges, in either order. OrbitDB checks every entry it
 * takes in against the write set as it stands at that moment (`joinEntry` →
 * `canAppend`), and a refused join is not tried again until the next head
 * arrives. A fresh device that hears a member's entry before the grant that
 * lets the member write throws that entry away, and every entry under it, and
 * shows an empty project until somebody writes again.
 *
 * The creator is let in by the controller's own manifest and never waits.
 * Anyone else is refused only once the write set has had its chance: its first
 * update since the open, or `settleMs` after the open, whichever comes first.
 * The chance is one per controller and shared by every entry, so entries that
 * deserve refusal hold the log up once at most, never once each.
 */

/** How long after an open a refusal waits for the write set at most. */
export const SETTLE_MS = 20_000;

/**
 * @template {(args: any) => Promise<any>} T
 * @param {T} controller The controller function OrbitDB calls.
 * @param {{ settleMs?: number }} [options]
 * @returns {T}
 */
export function waitingForTheWriteSet(controller, { settleMs = SETTLE_MS } = {}) {
	const wrapped = async (/** @type {any} */ args) => {
		const instance = await controller(args);
		const events = instance.events;

		/** @type {() => void} */
		let settle = () => {};
		const settled = new Promise((resolve) => {
			const timer = setTimeout(() => settle(), settleMs);
			settle = () => {
				clearTimeout(timer);
				events?.removeListener?.('update', settle);
				resolve(undefined);
			};
			events?.on?.('update', settle);
		});

		return {
			...instance,
			canAppend: async (/** @type {any} */ entry) => {
				if (await instance.canAppend(entry)) return true;
				await settled;
				return instance.canAppend(entry);
			},
			close: async () => {
				settle();
				await instance.close();
			}
		};
	};

	// `type` and anything else OrbitDB reads off the function itself.
	return /** @type {T} */ (Object.assign(wrapped, controller));
}
