/**
 * A private project needs a passkey with PRF: its key reaches a member sealed
 * to a key the passkey gives, and nothing else could give it again in the next
 * session (decided for milestone 4). Without one, open projects still work.
 *
 * A module of its own, so that the start page can tell this apart without
 * loading the session.
 */
export class PrivateProjectNeedsPrf extends Error {
	constructor() {
		super(
			'A private project needs a passkey that can give a key (PRF), and this one cannot. Start an open project with it, or use another passkey.'
		);
		this.name = 'PrivateProjectNeedsPrf';
	}
}
