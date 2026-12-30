/**
 * Everything this origin keeps -- localStorage, sessionStorage, every record
 * of every IndexedDB database -- as one text: strings as they are, bytes as
 * hex, keys and values alike.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string>}
 */
export function everythingStored(page) {
	return page.evaluate(async () => {
		/** @type {string[]} */
		const parts = [];
		const hex = (/** @type {Uint8Array} */ bytes) =>
			Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
		/** @param {unknown} value @param {number} depth */
		const visit = (value, depth) => {
			if (value == null || depth > 30) return;
			if (typeof value === 'string') parts.push(value);
			else if (value instanceof ArrayBuffer) parts.push(hex(new Uint8Array(value)));
			else if (ArrayBuffer.isView(value))
				parts.push(hex(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)));
			else if (typeof value === 'object')
				for (const [key, inner] of Object.entries(value)) {
					parts.push(key);
					visit(inner, depth + 1);
				}
		};
		for (const storage of [localStorage, sessionStorage])
			for (let i = 0; i < storage.length; i += 1) {
				const key = /** @type {string} */ (storage.key(i));
				parts.push(key, String(storage.getItem(key)));
			}
		for (const { name } of await indexedDB.databases()) {
			if (!name) continue;
			/** @type {IDBDatabase} */
			const db = await new Promise((resolve, reject) => {
				const request = indexedDB.open(name);
				request.onsuccess = () => resolve(request.result);
				request.onerror = () => reject(request.error);
			});
			for (const store of Array.from(db.objectStoreNames)) {
				const [keys, values] = await Promise.all(
					['getAllKeys', 'getAll'].map(
						(method) =>
							new Promise((resolve, reject) => {
								const request = /** @type {any} */ (
									db.transaction(store, 'readonly').objectStore(store)
								)[method]();
								request.onsuccess = () => resolve(request.result);
								request.onerror = () => reject(request.error);
							})
					)
				);
				visit(keys, 0);
				visit(values, 0);
			}
			db.close();
		}
		return parts.join('\n');
	});
}
