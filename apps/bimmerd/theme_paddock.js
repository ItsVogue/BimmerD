'use strict';
/**
 * Paddock: a GT car's data dash. Shift lights and a rev strip across the top on carbon cloth, the gear in the
 * middle, a grid of glass tiles each side, each lit in its own colour. Comfort shows seven readings, Sport
 * thirteen with the shift lights, Sport Plus eighteen. The strip sweeps once when the theme comes up, keeps a
 * marker at the last peak, and beats red with the shift lights at the mode's red point; the gear's frame flares
 * when the gear changes.
 * With BMW's map up (s.bmw.map) the middle of the dash is the map's: the speed keeps its large tile on the left, the
 * gear takes one like it on the right, and four tiles stay under them (Comfort: range, fuel, oil, water). Sport adds
 * a reading inside each large tile (0-60, boost), Sport Plus two (0-60, top speed; boost, revs). Static art: tools/bake.py race_art() "Paddock". Plain Node 8.
 */
const k = require('./draw.js');

/* BMW's map: between the second column of tiles each side (they end at x 544 and begin at 1377), under the rev strip. */
const MAP = { x: 564, y: 258, w: 792, h: 336 };
/* The tiles with the map up, cut from each level's own sheet (k.mperfTiles). The large tile is the speed's: once where
 * it was baked, once more on the right with its title painted out for the gear. The four small ones are 237 x 121;
 * a wider or taller baked tile loses a strip of its plain middle to come to that. */
// glow: how far past a piece its baked light is drawn (left, top, right, bottom): little toward a neighbour left out
const GEAR = { x: 58, y: 250, w: 490, h: 258, to: [1374, 250], paint: [[74, 263, 138, 280]], glow: [10, 10, 3, 4] };
const text = (t, x, y, color, align) => ({ text: t, font: 'cap', x: x, y: y, w: 160, align: align || 'left', color: color, sp: 2, max: 12 });
const gear = (x) => [{ what: 'gear', font: 'bc_xxl', x: x, y: 382.5, w: 300, align: 'center', color: 'white', max: 2 }, text('GEAR', 1392, 271.5, 'white')];
const speed = (x) => [{ like: 'speed', x: x, w: 330 }, { like: 'unit', x: x }];
// a reading inside a large tile, at its right: its name over its value
const mini = (what, name, color, x, y) => [typeof name === 'string' ? text(name, x, y, color, 'right') : Object.assign(text('', x, y, color, 'right'), name),
    { what: what, font: 'bc_md', x: x, y: y + 35, w: 180, align: 'right', color: 'white', max: 8 }];
const SPRINT = { what: 'sprint_t', text: undefined };
const oilWater = (font) => [{ like: 'oil', font: font, x: 1494.5, y: 591.5, w: 229 }, { like: 'coolant', font: font, x: 1741.5, y: 591.5, w: 229 }];
const WITH_MAP = {
    '012': 'drop',      // the gear's own tile lies under the window
    '0': { pieces: [{ x: 58, y: 250, w: 736, h: 258, cut: [300, 247], glow: [10, 10, 10, 4] }, Object.assign({}, GEAR, { w: 736, cut: [300, 247], glow: [10, 10, 10, 4] }),
            { x: 58, y: 511, w: 366, h: 127, cut: [250, 123], glow: [10, 4, 3, 4] }, { x: 426, y: 511, w: 368, h: 127, cut: [600, 123], to: [303, 511], glow: [3, 4, 10, 4] },
            { x: 1126, y: 445, w: 368, h: 193, cut: [1250, 123], cutY: [500, 66], to: [1372, 511], glow: [10, 5, 3, 4] },
            { x: 1496, y: 445, w: 366, h: 193, cut: [1620, 123], cutY: [500, 66], to: [1619, 511], glow: [3, 5, 10, 4] }],
        labels: speed(301.5).concat(gear(1617.5), [{ like: 'range', x: 178.5, w: 229 }, { like: 'fuel', x: 425.5, w: 229 }], oilWater('bc_l')),
        bars: [{ like: 'fuel', x: 323, w: 205 }] },
    '1': { pieces: [{ x: 58, y: 250, w: 490, h: 388, glow: [10, 10, 3, 4] }, GEAR,
            { x: 1126, y: 379, w: 368, h: 129, cut: [1250, 123], to: [1372, 511], glow: [10, 4, 3, 4] }, { x: 1496, y: 379, w: 366, h: 129, cut: [1620, 123], to: [1619, 511], glow: [3, 4, 10, 4] }],
        labels: speed(226).concat(gear(1518), ['fuel', 'range'], oilWater('bc_l'), mini('sprint', SPRINT, 'c5', 527, 352), mini('boost', 'BOOST', 'c3', 1843, 352)),
        bars: ['fuel'] },
    '2': { pieces: [{ x: 58, y: 250, w: 490, h: 388, glow: [10, 10, 3, 4] }, GEAR, { x: 1126, y: 379, w: 492, h: 129, to: [1372, 511], glow: [10, 4, 3, 4] }],
        labels: speed(226).concat(gear(1518), ['g', 'gpk', { like: 'oil', dx: 246, dy: 132 }, { like: 'coolant', dx: 246, dy: 132 }],
            mini('sprint', SPRINT, 'c5', 527, 306), mini('vmax', 'TOP SPEED', 'c3', 527, 408), mini('boost', 'BOOST', 'c3', 1843, 306), mini('rpm', 'RPM', 'white', 1843, 408)),
        bars: ['g'] },
};

function build(e) {
    const accent = e.channel(k.RACE_MODES.comfort.accent), rv = k.revs(e), flare = k.pulse(e, 0.32);
    k.ground(e, accent, 'paddock_ground');
    k.decor(e, 'paddock_weave', [0.55, 0.60, 0.70], 0.55);
    k.revBand(e, 'paddock_rev', rv.val, rv.rp, { peak: rv.peak, flash: rv.flash, glow: 1.3 });
    const lv = k.levels(e);         // 0..2: comfort, sport, sport plus; 3..5: the same with BMW's map up
    k.mperfTiles(e, 'paddock', lv, k.RACE, { map: WITH_MAP });
    // the light behind the gear's own tile goes with it
    lv.part('012', (show) => { k.glow(e, 'paddock_glow', { row: 'gear', col: accent, show: flare, z: 5 }); k.mperfFollow(show, flare, 0.32); });
    lv.part('1245', (show) => { k.lamps(e, 'paddock_leds', rv.shift, show, rv.flash); });
    const frame = k.windowFrame(e, MAP, accent);
    const mode = k.at(e, 'cap', 960, 616, 300, { color: k.RACE_MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 10 });
    mode.tinted = true;
    const setMode = k.modes(accent, mode, k.RACE_MODES), der = k.derive();
    return function update(s) {
        const r = k.reads(s), d = der(s);
        rv.set(s.rpm, s.mode);
        const map = !!(s.bmw && s.bmw.map);
        if (!map) flare.show(s.gear);
        frame.to(map ? 1 : 0, 380);
        setMode(s.mode);
        lv.set(k.levelOf(s.mode) + (map ? 3 : 0));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Paddock', map: MAP };
