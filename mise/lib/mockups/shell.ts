// The mockup shell: one HTML document with a navigation, variant tabs and a
// phone frame beside a desktop frame per screen. No script: every switch is a
// radio input read through :has(), folding is <details>, so it works wherever
// an issue artifact is shown. `mockups:dev` adds its reload script through
// `head`; the built artifact has none.
import type { Manifest, Mockup, Screen, Themed, Variant } from './manifest';

export type Slot =
	| { kind: 'image'; src: string }
	| { kind: 'frame'; src: string } // a live HTML mockup, dev only
	| { kind: 'missing'; note?: string };
export type Resolve = (screen: Screen, device: 'phone' | 'desktop', theme: 'light' | 'dark') => Slot;
export type Options = { look: string; resolve: Resolve; built: string; head?: string };

export const DARK = 'body:has(#t-dark:checked)';
const SIZE = { phone: [360, 780], desktop: [1280, 800] } as const;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function slot(o: Options, s: Screen, device: 'phone' | 'desktop'): string {
	const [w, h] = SIZE[device];
	const one = (theme: 'light' | 'dark') => {
		const r = o.resolve(s, device, theme);
		const cls = `slot ${device} only-${theme}`;
		if (r.kind === 'image') return `<div class="${cls}"><img src="${esc(r.src)}" alt="${esc(`${s.title ?? 'Mockup'}, ${device}, ${theme}`)}" loading="lazy"></div>`;
		if (r.kind === 'frame') return `<div class="${cls} live" data-w="${w}" data-h="${h}"><iframe src="${esc(r.src)}" width="${w}" height="${h}" loading="lazy" title="${esc(`${s.title ?? 'Mockup'}, ${device}, ${theme}`)}"></iframe></div>`;
		return `<div class="${cls} ph"><span>${esc(r.note ?? 'Picture owed')}</span><b>${w} × ${h}</b><i>${theme}</i></div>`;
	};
	const both = one('light') + one('dark');
	return device === 'phone'
		? `<figure class="frame phone"><div class="device">${both}</div><figcaption>Phone · 360 px</figcaption></figure>`
		: `<figure class="frame desktop"><div class="window"><div class="bar"><u></u><u></u><u></u></div>${both}</div><figcaption>Desktop · 1280 px</figcaption></figure>`;
}

const screens = (o: Options, v: Variant) =>
	v.screens.map((s) => `<section class="screen">${s.title ? `<h3>${esc(s.title)}</h3>` : ''}<div class="stage">${slot(o, s, 'phone')}${slot(o, s, 'desktop')}</div></section>`).join('');

function panel(o: Options, m: Mockup, n: number, total: number): string {
	const live = m.variants.filter((v) => v.state !== 'dropped');
	const dropped = m.variants.filter((v) => v.state === 'dropped');
	const single = m.variants.length === 1;
	// A settled mockup opens on what was chosen.
	const first = live.find((v) => v.state === 'chosen') ?? live[0];
	const ref = (v: Variant) => `${n}${single ? '' : v.letter}`;
	const tabs =
		live.length > 1
			? `<div class="seg variants" role="radiogroup" aria-label="Variant">${live
					.map((v) => `<label><input type="radio" name="v${n}" id="v${n}${v.letter}"${v === first ? ' checked' : ''}><b>${v.letter}</b> ${esc(v.name)}${v.state === 'chosen' ? '<em>Chosen</em>' : ''}</label>`)
					.join('')}</div>`
			: live.map((v) => `<input type="radio" name="v${n}" id="v${n}${v.letter}" checked hidden>${v.state === 'chosen' ? `<p class="one-chosen"><em>Chosen</em> ${esc(v.name)}</p>` : ''}`).join('');
	return `<article class="panel" id="p${n}">
<header class="panel-head">
<div><p class="eyebrow">Mockup ${n} of ${total}</p><h2>${esc(m.title)}</h2>${m.text ? `<p class="lede">${esc(m.text)}</p>` : ''}</div>
<p class="ref" title="Use this name in the comments">${live.map((v) => `<span data-r="${v.letter}">${ref(v)}</span>`).join('')}</p>
</header>
${m.decide?.length ? `<div class="decide"><p class="eyebrow">To decide</p><ul>${m.decide.map((d) => `<li>${esc(d)}</li>`).join('')}</ul></div>` : ''}
${tabs}
${live.map((v) => `<div class="variant" data-v="${v.letter}">${screens(o, v)}</div>`).join('')}
${
	dropped.length
		? `<details class="dropped"><summary>Dropped (${dropped.length})</summary>${dropped
				.map((v) => `<section class="was"><h3><span class="ref-s">${ref(v)}</span> ${esc(v.name)}</h3><p class="lede">${esc(v.reason ?? '')}</p>${screens(o, v)}</section>`)
				.join('')}</details>`
		: ''
}
</article>`;
}

export function render(m: Manifest, o: Options): string {
	const total = m.mockups.length;
	let rules = '';
	const nav = m.mockups
		.map((mock, i) => {
			const n = i + 1;
			const live = mock.variants.filter((v) => v.state !== 'dropped');
			const settled = live.some((v) => v.state === 'chosen');
			rules += `body:has(#m${n}:checked) #p${n}{display:block}\n`;
			for (const v of live) rules += `#p${n}:has(#v${n}${v.letter}:checked) :is(.variant[data-v="${v.letter}"],.ref [data-r="${v.letter}"]){display:block}\n`;
			return `<label class="nav-item${settled ? ' settled' : ''}"><input type="radio" name="m" id="m${n}"${i === 0 ? ' checked' : ''}><span class="num">${n}</span><span class="nav-text"><span class="nav-title">${esc(mock.title)}</span><span class="nav-meta">${settled ? 'Settled' : live.length === 1 ? 'Open · 1 variant' : `Open · ${live.length} variants`}</span></span></label>`;
		})
		.join('\n');
	const rounds = m.rounds ?? [];
	const url = m.url ?? `https://github.com/s-frei/rezepte/issues/${m.issue}`;
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mockups · #${m.issue} ${esc(m.title)}</title>
<style>
${o.look}
:root{color-scheme:light;--bezel:#4a3f35}
${DARK}{color-scheme:dark;--bezel:#56493c;--shadow-card:0 1px 2px rgb(0 0 0 / .3),0 8px 24px -12px rgb(0 0 0 / .6)}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--color-background);color:var(--color-text);font:16px/1.5 var(--font-sans)}
h1,h2,h3,p,ul,figure{margin:0}
input[type=radio]{position:absolute;opacity:0;pointer-events:none}
.eyebrow{font-size:var(--text-label,11px);line-height:1.2;letter-spacing:.08em;text-transform:uppercase;font-weight:700;color:var(--color-text-muted)}
em{font-style:normal;font-size:11px;letter-spacing:.08em;text-transform:uppercase;font-weight:700;color:var(--color-success-foreground,var(--color-accent-foreground));background:var(--color-success-soft,var(--color-accent));padding:3px 8px;border-radius:var(--radius-pill);margin-left:8px}

.top{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:16px;padding:12px 24px;background:var(--color-surface);border-bottom:1px solid var(--color-border)}
.brand{display:flex;align-items:center;gap:12px;min-width:0;flex:1}
.mark{flex:none;width:36px;height:36px;border-radius:var(--radius-md);background:var(--color-primary);color:var(--color-primary-foreground);display:grid;place-items:center;font:600 20px/1 var(--font-display)}
.brand-text{min-width:0}
.brand h1{font:600 18px/1.25 var(--font-display);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand a{color:var(--color-text-muted);font-size:13px;text-decoration:none}
.brand a:hover{color:var(--color-primary);text-decoration:underline}
.controls{display:flex;gap:10px;flex:none}

.seg{display:inline-flex;padding:4px;gap:2px;background:var(--color-background);border:1px solid var(--color-border);border-radius:var(--radius-md)}
.seg label{position:relative;display:flex;align-items:center;padding:5px 12px;border-radius:var(--radius-segment,8px);font-size:14px;font-weight:600;color:var(--color-text-muted);cursor:pointer;white-space:nowrap}
.seg label:has(:checked){background:var(--color-surface-elevated);color:var(--color-text);box-shadow:var(--shadow-card)}
.seg label:has(:focus-visible),.nav-item:has(:focus-visible){outline:2px solid var(--color-primary);outline-offset:2px}
.seg b{color:var(--color-primary);margin-right:6px}

.layout{display:grid;grid-template-columns:300px minmax(0,1fr);align-items:start}
.nav{position:sticky;top:61px;max-height:calc(100vh - 61px);overflow:auto;padding:20px 12px 20px 24px;display:flex;flex-direction:column;gap:4px}
.nav > .eyebrow{padding:0 12px 8px}
.nav-item{position:relative;display:flex;gap:12px;align-items:flex-start;padding:10px 12px;border-radius:var(--radius-lg);cursor:pointer;border:1px solid transparent}
.nav-item:hover{background:var(--color-surface)}
.nav-item:has(:checked){background:var(--color-surface);border-color:var(--color-border);box-shadow:var(--shadow-card)}
.num{flex:none;width:28px;height:28px;border-radius:var(--radius-pill);background:var(--color-accent);color:var(--color-accent-foreground);display:grid;place-items:center;font:600 14px/1 var(--font-display)}
.nav-item:has(:checked) .num{background:var(--color-primary);color:var(--color-primary-foreground)}
.nav-item.settled .num{background:var(--color-success-soft,var(--color-accent));color:var(--color-success-foreground,var(--color-accent-foreground))}
.nav-text{display:flex;flex-direction:column;min-width:0}
.nav-title{font-weight:600;line-height:1.3}
.nav-meta{font-size:13px;color:var(--color-text-muted)}
.rounds{margin-top:16px;padding:12px 12px 0;border-top:1px solid var(--color-border);font-size:13px;color:var(--color-text-muted)}
.rounds summary,.dropped summary{cursor:pointer;font-weight:600;color:var(--color-text)}
.rounds h4{margin:10px 0 2px;font:inherit;font-weight:700}
.rounds ul{padding-left:18px}

main{padding:28px 32px 64px;min-width:0}
.panel{display:none;max-width:1500px}
.panel-head{display:flex;justify-content:space-between;gap:24px;align-items:flex-start}
.panel-head h2{font:600 30px/1.2 var(--font-display);margin-top:6px}
.lede{color:var(--color-text-muted);margin-top:6px;max-width:60ch}
.ref{flex:none;font:600 22px/1 var(--font-display);color:var(--color-accent-foreground);background:var(--color-accent);padding:10px 14px;border-radius:var(--radius-md)}
.ref span,.variant{display:none}
.decide{margin-top:20px;padding:14px 18px;background:var(--color-surface);border:1px solid var(--color-border);border-radius:var(--radius-lg)}
.decide ul{margin-top:6px;padding-left:20px}
.variants{margin-top:20px;max-width:100%;overflow-x:auto}
.one-chosen{margin-top:20px;font-weight:600}
.one-chosen em{margin:0 8px 0 0}
.screen{margin-top:24px}
.screen h3,.was h3{font:600 18px/1.3 var(--font-display);margin-bottom:12px}
.stage{display:grid;grid-template-columns:300px minmax(0,1fr);gap:32px;align-items:start}
body:has(#w-phone:checked) .frame.desktop,body:has(#w-desktop:checked) .frame.phone{display:none}
body:has(#w-phone:checked) .stage{grid-template-columns:360px}
body:has(#w-desktop:checked) .stage{grid-template-columns:minmax(0,1fr)}
figcaption{margin-top:10px;font-size:13px;color:var(--color-text-muted);text-align:center}
.device{border:8px solid var(--bezel);border-radius:var(--radius-5xl,34px);overflow:hidden;background:var(--color-background);box-shadow:var(--shadow-card)}
.window{border:1px solid var(--color-border);border-radius:var(--radius-lg);overflow:hidden;background:var(--color-background);box-shadow:var(--shadow-card)}
.bar{display:flex;gap:6px;padding:10px 12px;background:var(--color-surface);border-bottom:1px solid var(--color-border)}
.bar u{width:10px;height:10px;border-radius:50%;background:var(--color-border)}
/* One viewport tall; a full-page picture scrolls inside its frame. */
.slot{overflow-y:auto;overflow-x:hidden}
.slot.phone{aspect-ratio:360/780}
.slot.desktop{aspect-ratio:1280/800}
.slot img{display:block;width:100%;height:auto}
.slot.live{overflow:hidden}
.slot.live iframe{border:0;display:block;transform-origin:0 0}
.slot.ph{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;background:color-mix(in srgb,var(--color-text) 9%,var(--color-surface));color:var(--color-text-muted);font-size:13px;text-align:center;padding:8px}
.slot.ph b{font:500 13px var(--font-mono);color:var(--color-text)}
.slot.ph i{font-style:normal;font-size:11px;letter-spacing:.08em;text-transform:uppercase;font-weight:700}
.slot.only-dark,${DARK} .slot.only-light{display:none}
${DARK} .slot.only-dark{display:block}
${DARK} .slot.only-dark.ph{display:flex}
.dropped{margin-top:40px;padding-top:16px;border-top:1px solid var(--color-border)}
.was{margin-top:20px;opacity:.85}
.ref-s{font:600 14px/1 var(--font-display);color:var(--color-accent-foreground);background:var(--color-accent);padding:4px 8px;border-radius:var(--radius-sm);margin-right:6px}

${rules}
@media (max-width:900px){
  .top{flex-wrap:wrap;padding:10px 16px;gap:10px}
  .brand{flex-basis:100%}
  .brand h1{white-space:normal}
  .controls{flex:1;justify-content:flex-end}
  .controls .seg:first-child{display:none}
  .layout{display:block}
  .nav{position:static;max-height:none;flex-direction:row;overflow-x:auto;padding:12px 16px;gap:8px;border-bottom:1px solid var(--color-border)}
  .nav > .eyebrow,.nav-meta,.rounds{display:none}
  .nav-item{flex:none;align-items:center;padding:6px 12px 6px 6px;border-radius:var(--radius-pill);border-color:var(--color-border);background:var(--color-surface);gap:8px}
  .nav-title{white-space:nowrap;font-size:14px}
  main{padding:20px 16px 48px}
  .panel-head h2{font-size:24px}
  .stage,body:has(#w-phone:checked) .stage{grid-template-columns:minmax(0,1fr);gap:24px}
  .frame.phone{max-width:360px;width:100%;margin-inline:auto}
}
</style>
${o.head ?? ''}
</head>
<body>
<header class="top">
  <div class="brand">
    <span class="mark" aria-hidden="true">R</span>
    <div class="brand-text"><h1>${esc(m.title)}</h1><a href="${esc(url)}">Mockups for issue #${m.issue}</a></div>
  </div>
  <div class="controls">
    <div class="seg" role="radiogroup" aria-label="Width">
      <label><input type="radio" name="w" id="w-both" checked>Both</label>
      <label><input type="radio" name="w" id="w-phone">Phone</label>
      <label><input type="radio" name="w" id="w-desktop">Desktop</label>
    </div>
    <div class="seg" role="radiogroup" aria-label="Theme">
      <label><input type="radio" name="t" id="t-light" checked>Light</label>
      <label><input type="radio" name="t" id="t-dark">Dark</label>
    </div>
  </div>
</header>
<div class="layout">
  <nav class="nav" aria-label="Mockups">
    <p class="eyebrow">Mockups</p>
${nav}
    <div class="rounds">
      <p>Round ${Math.max(rounds.length, 1)} · ${esc(o.built)}</p>
      ${rounds.length ? `<details><summary>What changed</summary>${[...rounds].reverse().map((r, i) => `<h4>Round ${rounds.length - i} · ${esc(r.date)}</h4><ul>${r.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`).join('')}</details>` : ''}
    </div>
  </nav>
  <main>
${m.mockups.map((mock, i) => panel(o, mock, i + 1, total)).join('\n')}
  </main>
</div>
</body>
</html>`;
}
