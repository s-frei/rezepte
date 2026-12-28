import { createContext, destroyContext, domToBlob } from 'modern-screenshot';
import { tick } from 'svelte';

/**
 * The largest canvas the recipe card is drawn on. iOS Safari refuses a
 * canvas above 16,777,216 pixels and hands back an empty image instead of
 * an error; this leaves headroom below that.
 */
export const MAX_CANVAS_PIXELS = 16_000_000;

/** The longest side Chrome and Firefox draw a canvas at; past it they draw nothing. */
export const MAX_CANVAS_SIDE = 32_767;

/**
 * How many device pixels per CSS pixel the card is drawn at: 3 for a sharp
 * picture on a phone, lower for a tall recipe so the canvas stays under
 * `MAX_CANVAS_PIXELS` and its longest side under `MAX_CANVAS_SIDE`, never
 * below 1. Only sharpness changes - the card is
 * always laid out 420 CSS px wide, so its type keeps the same proportion to
 * the picture however far a messenger scales it down.
 */
export function pickScale(width: number, height: number): number {
	const fit = Math.min(
		Math.sqrt(MAX_CANVAS_PIXELS / (width * height)),
		MAX_CANVAS_SIDE / Math.max(width, height)
	);
	return Math.max(1, Math.min(3, Math.floor(fit * 100) / 100));
}

/** How long the card is copied in one go before the page gets a turn. */
const SLICE_MS = 30;

/**
 * Every node of the copy carries its whole style inline, and a recipe's rows
 * repeat a handful of them: each distinct style becomes one class.
 */
function shareStyles(copy: Node) {
	if (!(copy instanceof Element)) return;
	const classes = new Map<string, string>();
	for (const element of [copy, ...copy.querySelectorAll('[style]')]) {
		const css = element.getAttribute('style');
		if (!css) continue;
		if (!classes.has(css)) classes.set(css, `s${classes.size}`);
		element.classList.add(classes.get(css)!);
		element.removeAttribute('style');
	}
	const sheet = document.createElement('style');
	sheet.textContent = Array.from(classes, ([css, name]) => `.${name}{${css}}`).join('\n');
	copy.prepend(sheet);
}

/**
 * Draws `node` - the mounted `ShareCard` - into a PNG. Waits for the web
 * fonts and every picture in it first: a font or photo still loading is
 * drawn as a fallback face or a blank box. A picture that fails lets the
 * card swap in its placeholder, hence the `tick()` before drawing.
 */
export async function renderShareImage(node: HTMLElement): Promise<Blob> {
	await document.fonts.ready;
	await Promise.all(
		[...node.querySelectorAll('img')].map((img) => img.decode().catch(() => undefined))
	);
	await tick();
	const { width, height } = node.getBoundingClientRect();
	// A computed style lists the page's custom properties beside the standard
	// ones, a third of it. The copy holds resolved values and reads none of them.
	const standard = Array.from(getComputedStyle(node)).filter((name) => !name.startsWith('--'));
	let since = performance.now();
	const context = await createContext(node, {
		scale: pickScale(width, height),
		type: 'image/png',
		includeStyleProperties: standard,
		// The copy is made node by node: every `SLICE_MS` the page gets a turn.
		onCloneEachNode: async () => {
			if (performance.now() - since < SLICE_MS) return;
			await new Promise((resolve) => setTimeout(resolve));
			since = performance.now();
		},
		onEmbedNode: shareStyles
	});
	// The library reads each tag's default style in an iframe it navigates as
	// it makes it. A turn given to the page lets that navigation land
	// mid-copy, and the next read finds no body: this one stays `about:blank`.
	const sandbox = (context.sandbox = document.createElement('iframe'));
	sandbox.width = sandbox.height = '0';
	sandbox.style.cssText = 'position: fixed; visibility: hidden';
	document.body.append(sandbox);
	try {
		return await domToBlob(context);
	} finally {
		destroyContext(context);
	}
}
