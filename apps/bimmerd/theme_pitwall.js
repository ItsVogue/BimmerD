'use strict';
/**
 * Pitwall: live traces of the last half minute on a pane of glass, as an engineer watches them. Comfort draws
 * speed, Sport adds revs and boost, Sport Plus adds acceleration and two rows of readings under the traces.
 * Each trace glows; the rev strip sweeps once when the theme comes up, keeps a marker at the last peak and
 * beats red at the mode's red point; the gear's pane flares when the gear changes.
 *
 * With BMW's map up (s.bmw.map) the map is the engineer's main screen: it takes the middle, MAP. Gear, speed, range
 * and fuel stay where they are at its left; the traces move into a smaller pane at its right, with the level's
 * readings under them as a list: three in Comfort, six in Sport, eight in Sport Plus.
 * Static art: tools/bake.py race_art() "Pitwall". Plain Node 8.
 */
const k = require('./draw.js');
const TRACES = [[1, 0, 0, 0], [1, 1, 1, 0], [1, 1, 1, 1]];
const MAP = { x: 624, y: 220, w: 672, h: 380 };
const SIDE = { x: 1312, w: 548 };                     // the column right of the map
const PANE = [0.30, 0.37, 0.47];                      // the trace pane's line, as the baked one
const LEGEND = [['SPEED', 'white'], ['RPM', 'c1'], ['BOOST', 'c3'], ['ACCEL G', 'c2']];
// the readings right of the map at each level: [what, caption, colour], row by row
const LIST = [
    { cols: 1, rows: 3, font: 'bc_l', cells: [['time', 'TIME', 'white'], ['outside', 'OUTSIDE', 'c1'], ['coolant', 'WATER', 'c1']] },
    { cols: 2, rows: 3, font: 'bc_md', cells: [['boost', 'BOOST', 'c3'], ['g', 'G', 'c2'], ['oil', 'OIL', 'c4'], ['coolant', 'WATER', 'c1'], ['sprint', '@sprint_t', 'c5'], ['time', 'TIME', 'white']] },
    { cols: 2, rows: 4, font: 'bc_md', cells: [['boost', 'BOOST', 'c3'], ['boostpk', 'MAX BST', 'c3'], ['g', 'G', 'c2'], ['gpk', 'MAX G', 'c2'],
        ['oil', 'OIL', 'c4'], ['coolant', 'WATER', 'c1'], ['rpm', 'RPM', 'white'], ['sprint', '@sprint_t', 'c5']] },
];

function build(e) {
    const accent = e.channel(k.RACE_MODES.comfort.accent), rv = k.revs(e), flare = k.pulse(e, 0.30);
    k.ground(e, accent, 'pitwall_ground');
    k.glow(e, 'pitwall_glow', { row: 'gear', col: accent, show: flare, z: 5 });
    k.revBand(e, 'pitwall_rev', rv.val, rv.rp, { peak: rv.peak, flash: rv.flash, glow: 1.3 });
    const lv = k.levels(e);
    k.tiles(e, 'pitwall', lv, k.RACE);
    const scope = k.pitwallScope(e, { c1: k.RACE.c1, every: 100, glow: 1 });
    lv.part('012', (show) => { scope.view({ x: 622, y: 238, w: 1236, h: 206 }, show); });

    // the map layout. What stays: the shared art's left half and the rev strip's numbers, with their light and labels
    lv.part('abc', (show) => {
        k.liveryCrop(e, 'pitwall', { x: 58, y: 122, w: 1804, h: 516 }, null, show, { hole: { x: 614, y: 190, w: 1300, h: 460 } });
        k.liveryGlowAt(e, 'pitwall_glow', '012', { clip: { x: 12, y: 150, w: 608, h: 492 }, fade: [0, 0, 14, 0], show: show });
        k.liveryPanes(e, { x: SIDE.x, y: 202, w: SIDE.w, h: 200 }, { style: 'line', cols: 1, rows: 1, colors: [PANE], show: show });
        scope.view({ x: SIDE.x + 8, y: 240, w: SIDE.w - 12, h: 154 }, show);
        let x = SIDE.x + 20;
        const legend = LEGEND.map((L) => { const lab = k.at(e, 'cap', x, 221, 110, { align: 'left', color: k.RACE[L[1]].concat(1), spacing: 2, max: 8, z: 12 }); x += L[0].length * 12 + 18; return lab; });
        const keep = k.liveryReads(e, k.liveryKeep(e, 'pitwall', { gear: {}, speed: {}, unit: {}, range: {}, fuel: {} }), show);
        return function (s, r, d) {
            const tr = TRACES[k.levelOf(s.mode)];
            legend.forEach((lab, i) => lab.set(tr[i] ? LEGEND[i][0] : ''));
            keep(s, r, d);
        };
    });
    LIST.forEach((L, n) => lv.part('abc'.charAt(n), (show) => {
        const box = { x: SIDE.x, y: 414, w: SIDE.w, h: 222 }, gap = 8, panes = k.liveryGrid(box, L.cols, L.rows, gap);
        k.liveryPanes(e, box, { style: 'line', cols: L.cols, rows: L.rows, gap: gap, colors: L.cells.map((c) => k.RACE[c[2]]), show: show });
        return k.liveryReads(e, L.cells.map((c, i) => { const p = panes[i], cy = Math.round(p.y + p.h / 2); return {
            what: c[0], font: L.font, x: p.x + p.w - 14, y: cy, w: 220, align: 'right', max: 8,
            cap: c[1], capX: p.x + 14, capY: cy, capW: 130, capAlign: 'left', capColor: c[2] }; }), show);
    }));

    const frame = k.windowFrame(e, MAP, accent, 20);
    const mode = k.at(e, 'cap', 1838, 220, 260, { color: k.RACE_MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 10, align: 'right' });
    mode.tinted = true;
    const setMode = k.modes(accent, mode, k.RACE_MODES), der = k.derive();
    let tick = 0;
    return function update(s) {
        const r = k.reads(s), d = der(s), level = k.levelOf(s.mode), map = !!(s.bmw && s.bmw.map);
        rv.set(s.rpm, s.mode);
        flare.show(s.gear);
        setMode(s.mode);
        frame.to(map ? 1 : 0, 380);
        lv.set(map ? 'abc'.charAt(level) : level);
        // a trace whose reading is missing is not drawn: a flat line along the bottom would read as zero
        const on = [r.has('speedKmh'), r.has('rpm'), r.has('boostBar'), r.has('speedKmh')];
        scope.on.to(TRACES[level].map((x, i) => (on[i] ? x : 0)), 400);
        if (tick++ % 2 === 0) scope.push(r.speed / r.top, s.rpm / 8000, s.boostBar / 1.4, 0.5 + d.g / 1.6);
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Pitwall', map: MAP };
