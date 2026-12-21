// The mockup shell: one HTML document with a navigation, variant tabs and a
// phone frame beside a desktop frame per screen. Every variant is a tab, also
// a dropped one, so what was weighed and what won reads at the top; the first
// page is an overview of every mockup and the rounds so far. No script:
// every switch is a radio input read through :has(), so it works wherever
// an issue artifact is shown. `mockups:dev` adds its reload script through
// `head`; the built artifact has none.
import type { Manifest, Mockup, Screen, Themed, Variant } from './manifest';

export type Slot =
	| { kind: 'image'; src: string; taken?: string } // taken: the day the picture was made
	| { kind: 'frame'; src: string } // a live HTML mockup, dev only
	| { kind: 'missing'; note?: string };
export type Resolve = (screen: Screen, device: 'phone' | 'desktop', theme: 'light' | 'dark') => Slot;
export type Options = { look: string; resolve: Resolve; built: string; head?: string };

export const DARK = 'body:has(#t-dark:checked)';
const SIZE = { phone: [360, 780], desktop: [1280, 800] } as const;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function slot(o: Options, s: Screen, device: 'phone' | 'desktop'): string {
	const [w, h] = SIZE[device];
	let taken = '';
	const one = (theme: 'light' | 'dark') => {
		const r = o.resolve(s, device, theme);
		if (r.kind === 'image' && r.taken) taken += `<span class="d-${theme}"> · taken ${esc(r.taken)}</span>`;
		const cls = `slot ${device} only-${theme}`;
		if (r.kind === 'image') return `<div class="${cls}"><img src="${esc(r.src)}" alt="${esc(`${s.title ?? 'Mockup'}, ${device}, ${theme}`)}" loading="lazy"></div>`;
		if (r.kind === 'frame') return `<div class="${cls} live" data-w="${w}" data-h="${h}"><iframe src="${esc(r.src)}" width="${w}" height="${h}" loading="lazy" title="${esc(`${s.title ?? 'Mockup'}, ${device}, ${theme}`)}"></iframe></div>`;
		return `<div class="${cls} ph"><span>${esc(r.note ?? 'Picture owed')}</span><b>${w} × ${h}</b><i>${theme}</i></div>`;
	};
	const both = one('light') + one('dark');
	return device === 'phone'
		? `<figure class="frame phone"><div class="device">${both}</div><figcaption>Phone · 360 px${taken}</figcaption></figure>`
		: `<figure class="frame desktop"><div class="window"><div class="bar"><u></u><u></u><u></u></div>${both}</div><figcaption>Desktop · 1280 px${taken}</figcaption></figure>`;
}

const screens = (o: Options, v: Variant) =>
	v.screens.map((s) => `<section class="screen">${s.title ? `<h3>${esc(s.title)}</h3>` : ''}<div class="stage">${slot(o, s, 'phone')}${slot(o, s, 'desktop')}</div></section>`).join('');

const MARK = { chosen: '<em>Chosen</em>', dropped: '<em class="off">Dropped</em>', open: '' };
const live = (m: Mockup) => m.variants.filter((v) => v.state !== 'dropped');
const settled = (m: Mockup) => m.variants.some((v) => v.state === 'chosen');
const NEW = '<em class="new">New</em>';

// The first page: a card per mockup with what was tried and why it went the
// way it did, then the rounds. A card is the label of its mockup's radio.
function overview(o: Options, m: Manifest, fresh: (v: Variant) => boolean): string {
	const rounds = m.rounds ?? [];
	const cards = m.mockups
		.map((mock, i) => {
			const n = i + 1;
			const done = settled(mock);
			const shown = mock.variants.find((v) => v.state === 'chosen') ?? live(mock)[0];
			// ponytail: the thumbnail embeds its picture a second time; draw it
			// from one shared source when artifact size becomes a problem.
			const thumb = (['light', 'dark'] as const)
				.map((t) => {
					const r = shown.screens.map((s) => o.resolve(s, 'phone', t)).find((r) => r.kind === 'image');
					return r?.kind === 'image' ? `<img class="d-${t}" src="${esc(r.src)}" alt="">` : '';
				})
				.join('');
			const tried = mock.variants
				.map((v) => `<span class="row"><i class="chip ${v.state ?? 'open'}">${v.letter}</i><span><b>${esc(v.name)}</b>${fresh(v) ? NEW : ''}${v.reason && v.state ? `<span class="because">${esc(v.reason)}</span>` : ''}</span></span>`)
				.join('');
			return `<label class="card" for="m${n}"><span class="thumb">${thumb || `<span class="none">${n}</span>`}</span><span class="card-text"><span class="eyebrow">Mockup ${n}<span class="status${done ? ' done' : ''}">${done ? 'Settled' : 'Open'}</span></span><strong>${esc(mock.title)}</strong>${tried}</span></label>`;
		})
		.join('\n');
	const loops = rounds.length
		? `<section class="loops"><h3>Rounds</h3><ol reversed>${[...rounds]
				.reverse()
				.map((r, i) => `<li${i === 0 ? ' class="now"' : ''}><p class="eyebrow">Round ${rounds.length - i} · ${esc(r.date)}</p><ul>${r.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></li>`)
				.join('')}</ol></section>`
		: '';
	return `<article class="panel" id="p0">
<header class="panel-head"><div><p class="eyebrow">Overview</p><h2>${m.mockups.filter(settled).length} of ${m.mockups.length} settled</h2></div></header>
<div class="cards">${cards}</div>
${loops}
</article>`;
}

function panel(o: Options, m: Mockup, n: number, total: number, fresh: (v: Variant) => boolean): string {
	// Live variants first, dropped ones behind them; a settled mockup opens on
	// what was chosen.
	const all = [...live(m), ...m.variants.filter((v) => v.state === 'dropped')];
	const first = all.find((v) => v.state === 'chosen') ?? all[0];
	const done = settled(m);
	const ref = (v: Variant) => `${n}${all.length === 1 ? '' : v.letter}`;
	const input = (v: Variant, more = '') => `<input type="radio" name="v${n}" id="v${n}${v.letter}"${v === first ? ' checked' : ''}${more}>`;
	const tabs =
		all.length > 1
			? `<div class="seg variants" role="radiogroup" aria-label="Variant">${all
					.map((v) => `<label${v.state === 'dropped' ? ' class="was"' : ''}>${input(v)}<b>${v.letter}</b><span>${esc(v.name)}</span>${MARK[v.state ?? 'open']}${fresh(v) ? NEW : ''}</label>`)
					.join('')}</div>`
			: input(all[0], ' hidden');
	return `<article class="panel" id="p${n}">
<header class="panel-head">
<div><p class="eyebrow">Mockup ${n} of ${total}<span class="status${done ? ' done' : ''}">${done ? 'Settled' : 'Open'}</span></p><h2>${esc(m.title)}</h2>${m.text ? `<p class="lede">${esc(m.text)}</p>` : ''}</div>
<p class="ref" title="Use this name in the comments">${all.map((v) => `<span data-r="${v.letter}">${ref(v)}</span>`).join('')}</p>
</header>
${tabs}
${m.decide?.length ? `<details class="decide"${done ? '' : ' open'}><summary>${done ? 'Was to decide' : 'To decide'} (${m.decide.length})</summary><ul>${m.decide.map((d) => `<li>${esc(d)}</li>`).join('')}</ul></details>` : ''}
${all.map((v) => `<div class="variant" data-v="${v.letter}">${v.state === 'dropped' ? `<p class="why"><b>Dropped</b>${esc(v.reason ?? '')}</p>` : v.state === 'chosen' && v.reason ? `<p class="why won"><b>Chosen</b>${esc(v.reason)}</p>` : ''}${screens(o, v)}</div>`).join('')}
</article>`;
}

export function render(m: Manifest, o: Options): string {
	const total = m.mockups.length;
	const rounds = m.rounds ?? [];
	// In the first round everything is new, so nothing is marked.
	const fresh = (v: Variant) => rounds.length > 1 && v.round === rounds.length;
	// One answer per slot, however often the page shows it, so a caller counting
	// what is owed counts each picture once.
	const memo = new Map<Screen, Map<string, Slot>>();
	const source = o.resolve;
	const resolve: Resolve = (s, device, theme) => {
		const of = memo.get(s) ?? memo.set(s, new Map()).get(s)!;
		return of.get(device + theme) ?? of.set(device + theme, source(s, device, theme)).get(device + theme)!;
	};
	o = { ...o, resolve };
	// The page opens on the first mockup that still has something to decide,
	// and on the overview once all are settled.
	const start = m.mockups.findIndex((x) => !settled(x)) + 1;
	let rules = 'body:has(#m0:checked) #p0{display:block}\n';
	const nav = m.mockups
		.map((mock, i) => {
			const n = i + 1;
			const done = settled(mock);
			rules += `body:has(#m${n}:checked) #p${n}{display:block}\n`;
			for (const v of mock.variants) rules += `#p${n}:has(#v${n}${v.letter}:checked) :is(.variant[data-v="${v.letter}"],.ref [data-r="${v.letter}"]){display:block}\n`;
			return `<label class="nav-item${done ? ' settled' : ''}"><input type="radio" name="m" id="m${n}"${n === start ? ' checked' : ''}><span class="num">${n}</span><span class="nav-text"><span class="nav-title">${esc(mock.title)}</span><span class="nav-meta">${done ? 'Settled' : 'Open'}${mock.variants.length > 1 ? mock.variants.map((v) => `<i class="chip ${v.state ?? 'open'}${fresh(v) ? ' fresh' : ''}" title="${esc(`${v.name}${v.state ? `, ${v.state}` : ''}${fresh(v) ? ', new in this round' : ''}`)}">${v.letter}</i>`).join('') : ''}</span></span></label>`;
		})
		.join('\n');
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
.progress{padding:0 12px 10px}
.steps{display:flex;gap:4px;margin-top:8px}
.steps i{flex:1;height:6px;border-radius:var(--radius-pill);background:var(--color-border)}
.steps i.on{background:var(--color-success,var(--color-primary))}
.chip{display:inline-grid;place-items:center;min-width:20px;height:20px;margin-left:4px;padding:0 4px;border-radius:var(--radius-pill);border:1px solid var(--color-border);font:600 11px/1 var(--font-sans);font-style:normal;color:var(--color-text)}
.chip:first-of-type{margin-left:8px}
.chip.chosen{border-color:transparent;background:var(--color-success-soft,var(--color-accent));color:var(--color-success-foreground,var(--color-accent-foreground))}
.chip.fresh{box-shadow:0 0 0 2px var(--color-background),0 0 0 4px var(--color-primary)}
.chip.fresh:not(:last-child){margin-right:3px}
em.new{background:var(--color-primary);color:var(--color-primary-foreground)}
.chip.dropped{text-decoration:line-through;color:var(--color-text-muted);border-style:dashed}
.nav-item{position:relative;display:flex;gap:12px;align-items:flex-start;padding:10px 12px;border-radius:var(--radius-lg);cursor:pointer;border:1px solid transparent}
.nav-item:hover{background:var(--color-surface)}
.nav-item:has(:checked){background:var(--color-surface);border-color:var(--color-border);box-shadow:var(--shadow-card)}
.num{flex:none;width:28px;height:28px;border-radius:var(--radius-pill);background:var(--color-accent);color:var(--color-accent-foreground);display:grid;place-items:center;font:600 14px/1 var(--font-display)}
.num.all::before{content:"";width:5px;height:5px;margin:-7px 0 0 -7px;background:currentColor;box-shadow:7px 0,0 7px,7px 7px}
.nav-item:has(:checked) .num{background:var(--color-primary);color:var(--color-primary-foreground)}
.nav-item.settled .num{background:var(--color-success-soft,var(--color-accent));color:var(--color-success-foreground,var(--color-accent-foreground))}
.nav-text{display:flex;flex-direction:column;min-width:0}
.nav-title{font-weight:600;line-height:1.3}
.nav-meta{display:flex;align-items:center;flex-wrap:wrap;row-gap:4px;margin-top:2px;font-size:13px;color:var(--color-text-muted)}
.rounds{margin-top:16px;padding:12px 12px 0;border-top:1px solid var(--color-border);font-size:13px;color:var(--color-text-muted)}
.decide summary{cursor:pointer;font-weight:600;color:var(--color-text)}

main{padding:28px 32px 64px;min-width:0}
.panel{display:none;max-width:1500px}
.panel-head{display:flex;justify-content:space-between;gap:24px;align-items:flex-start}
.panel-head h2{font:600 30px/1.2 var(--font-display);margin-top:6px}
.lede{color:var(--color-text-muted);margin-top:6px;max-width:60ch}
.ref{flex:none;font:600 22px/1 var(--font-display);color:var(--color-accent-foreground);background:var(--color-accent);padding:10px 14px;border-radius:var(--radius-md)}
.ref span,.variant{display:none}
.status{margin-left:10px;padding:3px 8px;border-radius:var(--radius-pill);border:1px solid var(--color-border);color:var(--color-text)}
.status.done{border-color:transparent;background:var(--color-success-soft,var(--color-accent));color:var(--color-success-foreground,var(--color-accent-foreground))}
.variants{margin-top:20px;max-width:100%;overflow-x:auto}
.seg .was span{text-decoration:line-through}
em.off{background:none;border:1px dashed var(--color-border);color:var(--color-text-muted);padding:2px 7px}
.decide{margin-top:16px;padding:12px 18px;background:var(--color-surface);border:1px solid var(--color-border);border-radius:var(--radius-lg)}
.decide ul{margin-top:6px;padding-left:20px}
.why{margin-top:20px;padding:12px 18px;border:1px dashed var(--color-border);border-radius:var(--radius-lg);color:var(--color-text-muted)}
.why.won{border-style:solid;border-color:transparent;background:var(--color-success-soft,var(--color-accent));color:var(--color-success-foreground,var(--color-text))}
.why.won b{color:inherit}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:16px;margin-top:24px}
.card{display:flex;gap:16px;padding:16px;background:var(--color-surface);border:1px solid var(--color-border);border-radius:var(--radius-xl);box-shadow:var(--shadow-card);cursor:pointer}
.card:hover{border-color:var(--color-primary)}
.thumb{flex:none;width:96px;aspect-ratio:360/780;border:3px solid var(--bezel);border-radius:var(--radius-lg);overflow:hidden;background:color-mix(in srgb,var(--color-text) 9%,var(--color-surface));display:grid}
.thumb img{width:100%;height:100%;object-fit:cover;object-position:top}
.thumb .none{place-self:center;font:600 28px/1 var(--font-display);color:var(--color-text-muted)}
.card-text{display:flex;flex-direction:column;gap:8px;min-width:0}
.card strong{font:600 20px/1.25 var(--font-display)}
.row{display:flex;gap:8px;align-items:flex-start;font-size:14px;line-height:20px}
.row .chip{flex:none;margin:0}
.row b{font-weight:600}
.because{display:block;color:var(--color-text-muted)}
.loops{margin-top:40px;max-width:70ch}
.loops h3{font:600 20px/1.3 var(--font-display)}
.loops ol{list-style:none;margin:12px 0 0;padding:0 0 0 20px;border-left:2px solid var(--color-border)}
.loops ol > li{position:relative;padding-bottom:18px}
.loops ol > li::before{content:"";position:absolute;left:-27px;top:1px;width:12px;height:12px;border-radius:50%;background:var(--color-border);box-shadow:0 0 0 3px var(--color-background)}
.loops ol > li.now::before{background:var(--color-primary)}
.loops ul{margin-top:4px;padding-left:18px}
.why b{margin-right:10px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--color-text)}
.d-dark,${DARK} .d-light{display:none}
${DARK} .d-dark{display:inline}
.screen{margin-top:24px}
.screen h3{font:600 18px/1.3 var(--font-display);margin-bottom:12px}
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

${rules}
@media (max-width:900px){
  .top{flex-wrap:wrap;padding:10px 16px;gap:10px}
  .brand{flex-basis:100%}
  .brand h1{white-space:normal}
  .controls{flex:1;justify-content:flex-end}
  .controls .seg:first-child{display:none}
  .layout{display:block}
  .nav{position:static;max-height:none;flex-direction:row;overflow-x:auto;padding:12px 16px;gap:8px;border-bottom:1px solid var(--color-border)}
  .progress,.nav-meta,.rounds{display:none}
  .nav-item{flex:none;align-items:center;padding:6px 12px 6px 6px;border-radius:var(--radius-pill);border-color:var(--color-border);background:var(--color-surface);gap:8px}
  .nav-title{white-space:nowrap;font-size:14px}
  main{padding:20px 16px 48px}
  .variants{display:flex;flex-wrap:wrap}
  .cards{grid-template-columns:minmax(0,1fr)}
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
    <div class="progress"><p class="eyebrow">${m.mockups.filter(settled).length} of ${total} settled</p><p class="steps" aria-hidden="true">${m.mockups.map((x) => `<i${settled(x) ? ' class="on"' : ''}></i>`).join('')}</p></div>
    <label class="nav-item"><input type="radio" name="m" id="m0"${start ? '' : ' checked'}><span class="num all"></span><span class="nav-text"><span class="nav-title">Overview</span><span class="nav-meta">Round ${Math.max(rounds.length, 1)}</span></span></label>
${nav}
    <div class="rounds">
      <p>Built from ${esc(o.built)}</p>
    </div>
  </nav>
  <main>
${overview(o, m, fresh)}
${m.mockups.map((mock, i) => panel(o, mock, i + 1, total, fresh)).join('\n')}
  </main>
</div>
</body>
</html>`;
}
