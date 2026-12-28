/** Seeded numbers for a property test, so a failure comes back on the next run. */
export function random(seed: number) {
	const int = (below: number) => {
		seed = (seed * 48271) % 2147483647;
		return seed % below;
	};
	return { int, pick: <T>(from: T[]): T => from[int(from.length)] };
}
