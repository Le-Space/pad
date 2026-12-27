/**
 * Where a link in a sheet may lead.
 *
 * Anyone who can write into a sheet can write a link into it, so only
 * addresses that open a page or a mail program are followed. `javascript:`,
 * `data:` and everything else stay text.
 */

const FOLLOWED = new Set(['https:', 'http:', 'mailto:']);

/**
 * @param {string} written the address as it stands in the text
 * @returns {string | null} the address to open, or null for one that is not
 *   opened. An international host name comes back in its ASCII form, so that a
 *   look-alike is seen for what it is.
 */
export function safeHref(written) {
	let address = written.trim();
	if (address.startsWith('<') && address.endsWith('>')) address = address.slice(1, -1);
	if (/^www\./iu.test(address)) address = `https://${address}`;
	else if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/u.test(address)) address = `mailto:${address}`;
	try {
		const url = new URL(address);
		return FOLLOWED.has(url.protocol) ? url.href : null;
	} catch {
		return null;
	}
}
