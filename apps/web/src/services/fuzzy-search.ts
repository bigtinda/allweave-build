import Fuse, { type FuseOptionKey } from "fuse.js/basic";

export function createSearchIndex<T>(items: readonly T[], keys: FuseOptionKey<T>[]): Fuse<T> {
	return new Fuse(items, {
		keys,
		threshold: 0.3,
		ignoreLocation: true,
		ignoreDiacritics: true,
	});
}
