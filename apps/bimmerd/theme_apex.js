'use strict';
/**
 * Apex: a track layout. A rising band of revs across the top, the gear in the middle, speed to its left,
 * bare readings to its right: four in Comfort, six with shift lights in Sport, nine in Sport Plus. Streaks of
 * light in the drive mode's colour cross the ground. The band sweeps once when the theme comes up, keeps a
 * marker at the last peak and beats red with the shift lights at the mode's red point; the gear's pane flares
 * when the gear changes.
 *
 * With BMW's map up (s.bmw.map) the map takes the middle, MAP, under the band. Speed stands in its brackets at the
 * map's left and the gear in the same brackets at its right, both in the size they always have; the readings run in
 * a band under each: two a side in Comfort, four in Sport, six in Sport Plus. The mode's name stays under the map.
 * Static art: tools/bake.py road_art() "Apex". Plain Node 8.
 */
const k = require('./draw.js');
const MAP = { x: 576, y: 250, w: 768, h: 346 };
const LEFT = 130, RIGHT = 1362, WIDE = 428;           // the columns left and right of the map
const GREY = [0.42, 0.46, 0.52], RULE = [0.30, 0.34, 0.41];         // the brackets, and the rule under a caption
// the readings under speed and under the gear at each level: [what, caption, colour], row by row
const BANDS = [
    { cols: 2, rows: 1, font: 'bc_lg', cap: 22, val: 88,
        left: [['range', 'RANGE', 'c1'], ['fuel', 'FUEL', 'c2']], right: [['oil', 'OIL', 'c4'], ['coolant', 'WATER', 'c1']] },
    { cols: 2, rows: 2, font: 'bc_md', cap: 7, val: 42,
        left: [['range', 'RANGE', 'c1'], ['fuel', 'FUEL', 'c2'], ['boost', 'BOOST', 'c3'], ['g', 'ACCEL G', 'c2']],
        right: [['oil', 'OIL', 'c4'], ['coolant', 'WATER', 'c1'], ['sprint', '@sprint_t', 'c5'], ['time', 'TIME', 'white']] },
    { cols: 3, rows: 2, font: 'bc_md', cap: 7, val: 42,
        left: [['boost', 'BOOST', 'c3'], ['range', 'RANGE', 'c1'], ['fuel', 'FUEL', 'c2'], ['boostpk', 'PEAK BOOST', 'c3'], ['g', 'ACCEL G', 'c2'], ['gpk', 'PEAK G', 'c2']],
        right: [['oil', 'OIL', 'c4'], ['coolant', 'WATER', 'c1'], ['rpm', 'RPM', 'white'], ['sprint', '@sprint_t', 'c5'], ['vmax', 'TOP SPEED', 'c3'], ['rpmpk', 'PEAK RPM', 'c5']] },
];

/* The light behind the gear's pane: it jumps and falls back at a gear change (k.pulse), and is out while the map
 * is up, when the pane is not there (its light is the pane's shape, so it cannot go with the gear). */
function flares(e, rest) {
    const ch = e.channel(rest);
    let last = null, open = false;
    return { ch: ch,
        show: function (v) { if (v !== last) { if (last !== null && !open) ch.run(1, rest, 520); last = v; } },
        map: function (on) { if (on !== open) { open = on; ch.to(on ? 0 : rest, 380); } } };
}

/* A change of layout in two steps while the map is in it, so that the old layout's layers and the new one's never add
 * up (Sport Plus with the map is the busiest this theme gets): first the state `mid`, which holds only what the map
 * layout shows at every level, and 320 ms later, when what left has been dropped, the level's readings. */
function staged(lv) {
    let shown = null, since = 0;
    return function (want, mid) {
        if (want === shown) return;
        const side = (x) => typeof x === 'string';
        if (shown === null || (!side(want) && !side(shown))) { shown = want; lv.set(want); return; }
        if ('xyz'.indexOf(shown) < 0) { shown = mid; since = Date.now(); lv.set(mid); return; }
        if (shown !== mid) { shown = mid; lv.set(mid); }        // the drive mode changed meanwhile
        if (Date.now() - since >= 320) { shown = want; lv.set(want); }
    };
}

function build(e) {
    const accent = e.channel(k.MODES.comfort.accent), rv = k.revs(e), flare = flares(e, 0.32);
    k.ground(e, accent, 'apex_ground');
    k.decor(e, 'apex_streaks', accent, 0.34);
    k.glow(e, 'apex_glow', { row: 'gear', col: accent, show: flare.ch, z: 5 });
    k.revBand(e, 'apex_rev', rv.val, rv.rp, { peak: rv.peak, flash: rv.flash, glow: 1.3 });
    const lv = k.levels(e), go = staged(lv);
    k.tiles(e, 'apex', lv, k.RACE);
    lv.part('12bcyz', (show) => { k.lamps(e, 'apex_leds', rv.shift, show, rv.flash); });

    // the map layout ('a', 'b', 'c' for the three levels; 'x', 'y', 'z' on the way into and out of them): the band's
    // numbers stay, speed and the gear stand each side of the map
    lv.part('abcxyz', (show) => {
        k.liveryCrop(e, 'apex', { x: 108, y: 208, w: 1696, h: 34 }, null, show);
        [LEFT, RIGHT].forEach((x) => k.liveryPanes(e, { x: x, y: 258, w: WIDE, h: 230 }, { style: 'bracket', cols: 1, rows: 1, colors: [GREY], show: show }));
        const lx = LEFT + WIDE / 2, rx = RIGHT + WIDE / 2;
        return k.liveryReads(e, [
            { what: 'speed', font: 'bc_xxl', x: lx, y: 360, w: WIDE, max: 3, cap: '@unit', capX: lx, capY: 470, capW: 120 },
            { what: 'gear', font: 'bc_xxl', x: rx, y: 360, w: 272, max: 2, cap: 'GEAR', capX: rx, capY: 470, capW: 120 },
        ], show);
    });
    BANDS.forEach((B, n) => lv.part('abc'.charAt(n), (show) => {
        const gap = 8, cells = [];
        [[LEFT, B.left], [RIGHT, B.right]].forEach((side) => {
            const box = { x: side[0], y: 498, w: WIDE, h: 140 }, panes = k.liveryGrid(box, B.cols, B.rows, gap);
            k.liveryPanes(e, box, { style: 'rule', cols: B.cols, rows: B.rows, gap: gap, head: B.cap + 12, colors: [RULE], show: show });
            side[1].forEach((c, i) => { const p = panes[i], cx = Math.round(p.x + p.w / 2); cells.push({
                what: c[0], font: B.font, x: cx, y: Math.round(p.y + B.val), w: Math.round(p.w) + 8, max: 8,
                cap: c[1], capX: cx, capY: Math.round(p.y + B.cap), capW: Math.round(p.w), capColor: c[2] }); });
        });
        return k.liveryReads(e, cells, show);
    }));

    const frame = k.windowFrame(e, MAP, accent, 20);
    const mode = k.at(e, 'cap', 960, 616, 300, { color: k.MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 10 });
    mode.tinted = true;
    const setMode = k.modes(accent, mode), der = k.derive();
    return function update(s) {
        const r = k.reads(s), d = der(s), map = !!(s.bmw && s.bmw.map);
        rv.set(s.rpm, s.mode);
        flare.map(map);
        flare.show(s.gear);
        setMode(s.mode);
        frame.to(map ? 1 : 0, 380);
        go(map ? 'abc'.charAt(k.levelOf(s.mode)) : k.levelOf(s.mode), 'xyz'.charAt(k.levelOf(s.mode)));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Apex', map: MAP };
