# Demo collection pictures

AI-generated originals for three of the demo's collections (`sampleCollections` in `service/internal/demo/seed.go`), kept exactly as the generator returned them. `seed/<slug>/1.jpg` is the picture the seed uploads; `mise run demo-collections` scales them into `service/internal/demo/collections`. "Suppen und Eintöpfe" has none on purpose, so the demo shows the placeholder.

## Settings

| Setting       | Value                                                                    |
| ------------- | ------------------------------------------------------------------------ |
| Tool          | `generate_image` of the [`mcp-image`](https://www.npmjs.com/package/mcp-image) MCP server |
| Model         | `gemini-nano-banana-3` (as the server reported it)                       |
| `quality`     | `balanced`                                                               |
| `category`    | `photo`                                                                  |
| `aspectRatio` | `3:2`                                                                    |
| `imageSize`   | `2K` (returns 2496 × 1664 px)                                            |
| Output        | JPEG                                                                     |
| Generated     | 2026-12-21                                                               |

Every prompt passes **purpose**: Cover picture for a recipe collection in a home cookbook app, shown 3:2, cropped to 2:1 and to a square around the center

## seed/schwaebische-kueche/1.jpg: a Swabian inn table

**prompt**: A rustic Southern German country inn table set for four, seen from a three-quarter overhead angle: in the center a black cast-iron pan of cheese spaetzle (golden egg noodles with melted mountain cheese, topped with crisp fried onions and chives), beside it a large ceramic bowl of pasta pockets in clear golden broth with chives, a cream bowl of lamb's lettuce salad, a wooden board with sliced crusty farmhouse bread. Four plain stoneware plates with cutlery and linen napkins around the edges. Old scrubbed wooden table, warm soft daylight from a window on the side, warm muted tones, realistic home cooking photography, shallow depth of field. The dishes are grouped in the middle, with calm table surface around them so the picture survives a wide 2:1 crop and a square center crop. Each item appears once. Plain unbranded tableware. No text, no labels, no hands, no people.

The first result carried embossed lettering on the pan's helper handle. It was edited once with that result as `inputImagePaths` and the same settings (no `purpose`); this file is the edit:

**prompt**: Edit this photo. On the small helper handle of the black cast-iron pan (upper left edge of the pan), remove the embossed lettering completely so the handle is plain smooth black cast iron. Keep everything else exactly as it is: the same food, bowls, bread, plates, cutlery, napkins, table, light and framing. Do not add any object. No text, no brand names.

## seed/british-classics/1.jpg: a pub table

**prompt**: A traditional British pub table, three-quarter overhead angle: a shepherd's pie in an oval ceramic dish with golden browned mashed potato top, a plate of sausages and mash with onion gravy and peas, a plate of battered fish and chunky chips with a lemon wedge and mushy peas, a full pint glass of amber ale, and a plain brown teapot with a cup. Dark polished old wooden table, soft window light from the side, warm muted tones, realistic home cooking photography, shallow depth of field. The dishes are grouped in the middle, with calm table surface around them so the picture survives a wide 2:1 crop and a square center crop. Each item appears once. Plain unbranded glass and tableware, no beer mats. No text, no labels, no logos, no hands, no people.

## seed/sonntagsbraten/1.jpg: a laid Sunday table

**prompt**: A laid German Sunday family lunch table, three-quarter overhead angle: in the center a platter of sliced braised beef roast in dark glossy gravy next to rolled beef roulades tied with string, a bowl of braised red cabbage with apple, a bowl of round potato dumplings, a white porcelain gravy boat. Around them plates of good white china with a thin gold rim, polished cutlery, linen napkins and wine glasses of water. Crisp white tablecloth, soft natural daylight from a window, warm muted tones, realistic home cooking photography, shallow depth of field. The dishes are grouped in the middle, with calm tablecloth around them so the picture survives a wide 2:1 crop and a square center crop. Each item appears once. Plain unbranded tableware. No text, no labels, no hands, no people.
