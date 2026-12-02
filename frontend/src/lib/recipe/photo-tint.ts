// The photo's telling color, to tint the scrim under a photo card's title.
// Reads the bottom 40% of the loaded thumbnail on a tiny canvas and sorts its colorful pixels into twelve hue
// families. Wood, crust and fried food (HSL hue 0-60) win almost every
// photo, so any other family with 5% of the weight wins instead: red
// cabbage, herbs, a blue bowl. The result is that family's average color;
// the card turns it into its scrim (`.tinted` in RecipeCard).

const FAMILIES = 12;

export function photoTint(img: HTMLImageElement): string | null {
	if (!img.naturalWidth) return null;
	const canvas = document.createElement('canvas');
	canvas.width = 32;
	canvas.height = 12;
	const context = canvas.getContext('2d', { willReadFrequently: true });
	if (!context) return null;
	const top = img.naturalHeight * 0.6;
	context.drawImage(img, 0, top, img.naturalWidth, img.naturalHeight - top, 0, 0, 32, 12);
	const data = context.getImageData(0, 0, 32, 12).data;
	const families = Array.from({ length: FAMILIES }, () => ({ weight: 0, r: 0, g: 0, b: 0 }));
	for (let i = 0; i < data.length; i += 4) {
		const [r, g, b] = [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255];
		const max = Math.max(r, g, b);
		const chroma = max - Math.min(r, g, b);
		if (chroma < 0.12 || max < 0.2) continue;
		const sector =
			max === r
				? ((g - b) / chroma + 6) % 6
				: max === g
					? (b - r) / chroma + 2
					: (r - g) / chroma + 4;
		const family = families[Math.floor(sector * 2) % FAMILIES];
		const weight = chroma * chroma;
		family.weight += weight;
		family.r += data[i] * weight;
		family.g += data[i + 1] * weight;
		family.b += data[i + 2] * weight;
	}
	const total = families.reduce((sum, family) => sum + family.weight, 0);
	if (total === 0) return null;
	const others = families.map((family, i) => (i <= 1 ? 0 : family.weight));
	const best = others.indexOf(Math.max(...others));
	const pick =
		others[best] > total * 0.05
			? families[best]
			: families.reduce((a, family) => (family.weight > a.weight ? family : a));
	const [r, g, b] = [pick.r, pick.g, pick.b].map((channel) => Math.round(channel / pick.weight));
	return `rgb(${r} ${g} ${b})`;
}
