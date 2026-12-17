// Color tags. The helper reports the share of each photo covered by these named colors;
// the ones that dominate become tags of type `color`.

/** Name to display swatch. Names match `colorName` in helper/main.swift. */
export const COLORS: Record<string, string> = {
	red: '#d9352b',
	orange: '#f08a24',
	yellow: '#f2cf2e',
	green: '#3fa34d',
	teal: '#27a7a0',
	blue: '#2f6fde',
	purple: '#8a4fd3',
	pink: '#ee7fb0',
	brown: '#8b5e3c',
	black: '#16171a',
	gray: '#8e9196',
	white: '#ffffff'
};

// Neutrals fill the background of most photos, so they need a much larger share to count.
const NEUTRAL = new Set(['brown', 'black', 'gray', 'white']);
const MIN_SHARE = 0.12;
const MIN_NEUTRAL_SHARE = 0.4;

export function dominantColors(shares: Record<string, number> | undefined): { name: string; share: number }[] {
	return Object.entries(shares ?? {})
		// A helper built before the name changed still says "grey".
		.map(([name, share]) => [name === 'grey' ? 'gray' : name, share] as const)
		.filter(([name, share]) => name in COLORS && share >= (NEUTRAL.has(name) ? MIN_NEUTRAL_SHARE : MIN_SHARE))
		.map(([name, share]) => ({ name, share }));
}
