'use strict';
/**
 * Horizon: one bold half ring of revs with the speed inside it and soft tiles each side:
 * two a side in Comfort, three in Sport, six in Sport Plus.
 * Static art: tools/bake.py road_art() "Horizon". Plain Node 8.
 *
 * With BMW's map up (s.bmw.map) the middle is the map's: the ring gives way to a bar of revs lying along the map's
 * top edge like a horizon, the speed stands at the head of the left column and the gear at the head of the right
 * one, and the tiles are drawn under them by a shader (kit.js meridianChips), the same readings a little lower.
 */
const k = require('./draw.js');

/* The window onto BMW's map: 16:9 in the middle, inside BMW's own map area (416..1504, 120..600). */
const MAP = { x: 560, y: 150, w: 800, h: 450 };
const LEFT = 68, RIGHT = 1380, COL = 472;         // the two columns beside the map: where the tiles are baked too

/* The tiles beside the map, a column at a time, for each level. */
const T = {
    range: { what: 'range', cap: 'RANGE', color: 'c1' }, fuel: { what: 'fuel', cap: 'FUEL', color: 'c2', bar: true },
    time: { what: 'time', cap: 'TIME', color: 'white' }, outside: { what: 'outside', cap: 'OUTSIDE', color: 'c1' },
    boost: { what: 'boost', cap: 'BOOST', color: 'c3', bar: true }, boostMd: { what: 'boost', cap: 'BOOST', color: 'c3', bar: true, font: 'out_md' },
    boostpk: { what: 'boostpk', cap: 'PEAK BOOST', color: 'c3', font: 'out_md' },
    oil: { what: 'oil', cap: 'OIL', color: 'c4' }, coolant: { what: 'coolant', cap: 'WATER', color: 'c1' },
    g: { what: 'g', cap: 'ACCEL G', color: 'c2', bar: true }, gpk: { what: 'gpk', cap: 'PEAK G', color: 'c2' },
    sprint: { what: 'sprint', capWhat: 'sprint_t', color: 'c5' }, vmax: { what: 'vmax', capWhat: 'vmax_t', color: 'c3' },
    rpm: { what: 'rpm', cap: 'RPM', color: 'white' }, rpmpk: { what: 'rpmpk', cap: 'PEAK RPM', color: 'c5' },
};
const BESIDE = [
    { w: COL, h: 167, cols: [[LEFT, [T.range, T.fuel]], [RIGHT, [T.time, T.outside]]] },
    { w: COL, h: 107, cols: [[LEFT, [T.boost, T.oil, T.coolant]], [RIGHT, [T.g, T.sprint, T.range]]] },
    { w: 230, h: 107, cols: [[LEFT, [T.boostMd, T.oil, T.fuel]], [LEFT + 242, [T.boostpk, T.coolant, T.range]],
        [RIGHT, [T.g, T.sprint, T.rpm]], [RIGHT + 242, [T.gpk, T.vmax, T.rpmpk]]] },
];

    function build(e) {
        const accent = e.channel(k.MODES.comfort.accent), revs = e.channel(0), speed = e.channel(0);
    const rp = k.revPoints(e);
        k.ground(e, accent, 'horizon_ground');
        const frame = k.windowFrame(e, MAP, accent, undefined, true);      // out of the display's list while the map is not up
        // the usual layout and the one beside the map: what must never be missing, then the tiles
        const lv = k.levels(e), lvT = k.levels(e), mv = k.levels(e), mvT = k.levels(e);
        const layout = k.meridianLayouts([lv, lvT], [mv, mvT]);
        let now = 'comfort', tuneNo = 0;
        const named = () => k.MODES[now].name + (tuneNo ? '  MAP ' + tuneNo : '');
        // the drive mode's name, in a layout that comes and goes
        const modeName = (cx, cy) => {
            const lab = k.at(e, 'cap', cx, cy, 320, { color: k.MODES[now].accent.concat(1), text: named(), spacing: 6, max: 18 });
            let last = now, lastMap = tuneNo;
            return function () { if (now !== last || tuneNo !== lastMap) { last = now; lastMap = tuneNo; lab.set(named()); lab.color(k.MODES[now].accent.concat(1)); } };
        };

        lv.part('012', (show) => {
            k.revBand(e, 'horizon_rev', revs, rp, { show: show });
            const mark = k.setSpeed(e, k.arc(e, { cx: 960, cy: 520, R: 278, hw: 3, a0: -90, sweep: 180, val: speed, accent: [0.86, 0.89, 0.94], look: [0.7, 5, 0.7, 0.5], box: [660, 226, 600, 300] }));
            const num = k.at(e, 'out_xl', 960, 388, 360, { color: k.WHITE, text: '0', max: 3 });
            const unit = k.at(e, 'cap', 960, 462, 120, { color: k.DIM, text: 'MPH', spacing: 2, max: 8 });
            const gear = k.at(e, 'out_lg', 960, 528, 160, { color: k.WHITE, text: 'P', max: 2 });
            const mode = modeName(960, 596);
            return function (s, r) { num.set(r.text('speed')); k.unit(unit, s, r); mark(s, r); gear.set(r.text('gear')); mode(); };
        });
        // the ring's numerals (the art every level shares) belong to the ring; the tiles each side come after
        k.tiles(e, 'horizon', { part: function (mask, b) { (mask === '012' ? lv : lvT).part(mask, b); } }, k.RACE);

        mv.part('012', (show) => {
            // the horizon: the revs along the map's top edge, in full colour
            k.bar(e, { x: MAP.x, y: MAP.y - 46, w: MAP.w, h: 26, val: revs, accent: k.GREEN, segs: 64, gap: 3, th: rp.th, show: show, track: 0.9 });
            const num = k.at(e, 'out_xl', LEFT + COL / 2, 176, 440, { color: k.WHITE, text: '0', max: 3 });
            const unit = k.at(e, 'cap', LEFT + COL / 2, 250, 120, { color: k.DIM, text: 'MPH', spacing: 2, max: 8 });
            const gear = k.at(e, 'out_xl', RIGHT + COL / 2, 176, 440, { color: k.WHITE, text: 'P', max: 2 });
            const mode = modeName(RIGHT + COL / 2, 250);
            return function (s, r) { num.set(r.text('speed')); k.unit(unit, s, r); gear.set(r.text('gear')); mode(); };
        });
        BESIDE.forEach((lay, n) => {
            mvT.part(String(n), (show) => {
                const ups = lay.cols.map((c) => k.meridianChips(e, { x: c[0], y: 290, w: lay.w, h: lay.h, col: true, items: c[1], font: 'out_lg', rad: 14, show: show }));
                return function (s, r, d) { ups.forEach((u) => u(s, r, d)); };
            });
        });

        const setMode = k.modes(accent, null), der = k.derive();
        let map = null;
        return function update(s) {
            const r = k.reads(s), d = der(s), on = !!(s.bmw && s.bmw.map);
            if (k.MODES[s.mode]) now = s.mode;
            tuneNo = s.tune || 0;
            revs.to(k.clamp01(s.rpm / 8000), 70);
        rp.set(s.mode);
            speed.to(k.clamp01(r.speed / r.top), 70);
            setMode(s.mode);
            if (on !== map) { frame.to(on ? 1 : 0, map === null ? 1 : 380); map = on; }
            layout(k.levelOf(s.mode), on);
            lv.update(s, r, d); lvT.update(s, r, d); mv.update(s, r, d); mvT.update(s, r, d);
        };
    }

    module.exports = { build: build, name: 'Horizon', map: MAP };
