'use strict';
/**
 * Livery: one bold sweep of revs up the left side and across the top, leaning numbers under it, tiles with
 * solid colour headers, and the car's stripes in the drive mode's colour rising out of the bottom edge.
 * Comfort shows four tiles, Sport six, Sport Plus nine. The sweep runs once when the theme comes up, keeps a
 * marker at the last peak and beats red at the mode's red point; the gear's pane flares when the gear changes.
 *
 * With BMW's map up (s.bmw.map) the map takes the middle under the sweep, MAP. The leaning speed moves into the
 * sweep's hollow at the map's left with the range over it; the gear's pane moves to the map's right as it is, with
 * a column of the level's tiles beside it: two in Comfort, three in Sport, four in Sport Plus. The stripes go, and
 * the mode's name stands under the map.
 * Static art: tools/bake.py race_art() "Livery". Plain Node 8.
 */
const k = require('./draw.js');
const MAP = { x: 640, y: 292, w: 640, h: 308 };
const DX = 360;                                       // how far the gear's pane moves to the right
const COLUMN = { x: 1612, y: 300, w: 250, h: 336 };   // the tiles right of it
// the tiles of the column at each level: [what, caption, colour, with a bar]
const TILES = [
    { rows: 2, head: 30, font: 'bc_lg', cells: [['fuel', 'FUEL', 'c2', true], ['coolant', 'WATER', 'c1']] },
    { rows: 3, head: 28, font: 'bc_md', cells: [['boost', 'BOOST', 'c3', true], ['oil', 'OIL', 'c4'], ['fuel', 'FUEL', 'c2', true]] },
    { rows: 4, head: 24, font: 'bc_md', cells: [['boost', 'BOOST', 'c3'], ['g', 'ACCEL G', 'c2'], ['oil', 'OIL', 'c4'], ['coolant', 'WATER', 'c1']] },
];

/* The light behind the gear's pane, in both layouts: it jumps and falls back at a gear change (k.pulse), where the pane is. */
function flares(e, rest) {
    const usual = e.channel(rest), moved = e.channel(0);
    let last = null, open = false;
    return { usual: usual, moved: moved,
        show: function (v) { if (v !== last) { if (last !== null) (open ? moved : usual).run(1, rest, 520); last = v; } },
        map: function (on) { if (on !== open) { open = on; usual.to(on ? 0 : rest, 380); moved.to(on ? rest : 0, 380); } } };
}

function build(e) {
    const accent = e.channel(k.RACE_MODES.comfort.accent), rv = k.revs(e), flare = flares(e, 0.30), stripes = e.channel(0.30);
    k.ground(e, accent, 'livery_ground');
    stripes.link(k.decor(e, 'livery_stripes', accent, 0.30), 'u_a');
    k.glow(e, 'livery_glow', { row: 'gear', col: accent, show: flare.usual, z: 5 });
    ['livery_rev_a', 'livery_rev_b'].forEach((n) => k.revBand(e, n, rv.val, rv.rp, { off: 0.20, peak: rv.peak, flash: rv.flash, glow: 1.3 }));
    const lv = k.levels(e);
    k.tiles(e, 'livery', lv, k.RACE);

    // the mode's name: in the sweep's hollow, or under the map. One label a layout, both fed by k.modes
    const name = { text: 'COMFORT', col: k.RACE_MODES.comfort.accent.concat(1), labs: {}, tinted: true,
        set: function (t) { name.text = t; Object.keys(name.labs).forEach((i) => name.labs[i].set(t)); },
        color: function (c) { name.col = c; Object.keys(name.labs).forEach((i) => name.labs[i].color(c)); },
        at: function (slot, x, y) { name.labs[slot] = k.at(e, 'cap', x, y, 260, { color: name.col, text: name.text, spacing: 6, max: 10 }); } };
    lv.part('012', () => { name.at('usual', 372, 468); });

    // the map layout
    lv.part('abc', (show) => {
        k.liveryCrop(e, 'livery', { x: 400, y: 148, w: 1432, h: 140 }, null, show);                                               // the sweep's numbers 3 to 8
        k.liveryCrop(e, 'livery', { x: 128, y: 270, w: 272, h: 368 }, null, show, { hole: { x: 335, y: 500, w: 70, h: 34 } });    // and 0 to 2
        k.liveryCrop(e, 'livery', { x: 338, y: 502, w: 70, h: 30 }, { x: 476, y: 296 }, show);                                    // RANGE and its line
        k.liveryCrop(e, 'livery', { x: 936, y: 296, w: 308, h: 344 }, { x: 936 + DX, y: 296 }, show);                             // the gear's pane
        k.liveryGlowAt(e, 'livery_glow', '012', { clip: { x: 924, y: 258, w: 360, h: 384 }, dx: DX, fade: [12, 0, 0, 0], show: show });
        k.liveryGlowAt(e, 'livery_glow', 'gear', { clip: { x: 924, y: 210, w: 408, h: 432 }, dx: DX, fade: [12, 0, 0, 0], col: accent, show: flare.moved, z: 5 });
        name.at('map', 960, 622);
        return k.liveryReads(e, [{ what: 'speed', font: 'bci_xxl', x: 414, y: 528, w: 412, max: 3, cap: '@unit', capX: 614, capY: 420, capW: 120, capAlign: 'right' }]
            .concat(k.liveryKeep(e, 'livery', { gear: { dx: DX }, range: { dx: 139, dy: -237 } })), show);
    });
    TILES.forEach((T, n) => lv.part('abc'.charAt(n), (show) => {
        const gap = 12, panes = k.liveryGrid(COLUMN, 1, T.rows, gap);
        k.liveryPanes(e, COLUMN, { style: 'head', cols: 1, rows: T.rows, gap: gap, head: T.head, colors: T.cells.map((c) => k.RACE[c[2]]), show: show });
        return k.liveryReads(e, T.cells.map((c, i) => { const p = panes[i], cx = Math.round(p.x + p.w / 2); return {
            what: c[0], font: T.font, x: cx, y: Math.round(p.y + T.head + (p.h - T.head) / 2 - (c[3] ? 7 : -1)), w: p.w, max: 8,
            cap: c[1], capX: cx, capY: Math.round(p.y + T.head / 2 + 1), capW: p.w, capColor: 'black',
            bar: c[3] ? { x: Math.round(p.x + 20), y: Math.round(p.y + p.h - 17), w: p.w - 40, h: 8, color: c[2] } : null }; }), show);
    }));

    const frame = k.windowFrame(e, MAP, accent, 20);
    const setMode = k.modes(accent, name, k.RACE_MODES), der = k.derive();
    return function update(s) {
        const r = k.reads(s), d = der(s), map = !!(s.bmw && s.bmw.map);
        rv.set(s.rpm, s.mode);
        flare.map(map);
        flare.show(s.gear);
        setMode(s.mode);
        frame.to(map ? 1 : 0, 380);
        stripes.to(map ? 0 : 0.30, 380);
        lv.set(map ? 'abc'.charAt(k.levelOf(s.mode)) : k.levelOf(s.mode));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Livery', map: MAP };
