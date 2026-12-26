'use strict';
/**
 * Strata: speed and gear on the left, a tall bar of revs on the right with rows under it:
 * fuel in Comfort, boost and acceleration bars in Sport, ten more readings in Sport Plus.
 * Static art: tools/bake.py road_art() "Strata". Plain Node 8.
 *
 * With BMW's map up (s.bmw.map) the map takes the rows' place: the left side stays as it is (speed, gear, range,
 * time), the revs become a slimmer bar across the top of the map, and the rows stack in a column to the map's right,
 * drawn by a shader (kit.js meridianChips): four rows in Comfort, two bars and four tiles in Sport, twelve tiles
 * in Sport Plus.
 */
const k = require('./draw.js');

/* The window onto BMW's map: 16:9, inside BMW's own map area (416..1504, 120..600). */
const MAP = { x: 660, y: 170, w: 764, h: 430 };
const X = 1444, W = 408, HALF = 198, TOP = 168;      // the column to the map's right
const KEPT = { x: 68, y: 392, w: 556, h: 246 };       // the left side's baked tiles (gear, range, time), kept beside the map

const T = {
    fuel: { what: 'fuel', cap: 'FUEL', color: 'c2' }, fuelBar: { what: 'fuel', cap: 'FUEL', color: 'c2', bar: true },
    outside: { what: 'outside', cap: 'OUTSIDE', color: 'c1' }, oil: { what: 'oil', cap: 'OIL', color: 'c4' }, coolant: { what: 'coolant', cap: 'WATER', color: 'c1' },
    boost: { what: 'boost', cap: 'BOOST', color: 'c3', bar: true }, g: { what: 'g', cap: 'ACCEL G', color: 'c2', bar: true },
    boostpk: { what: 'boostpk', cap: 'MAX BST', color: 'c3' }, gpk: { what: 'gpk', cap: 'MAX G', color: 'c2' },
    sprint: { what: 'sprint', capWhat: 'sprint_t', color: 'c5' }, vmax: { what: 'vmax', cap: 'V MAX', color: 'c3' },
    rpm: { what: 'rpm', cap: 'RPM', color: 'white' }, rpmpk: { what: 'rpmpk', cap: 'MAX RPM', color: 'c5' },
};
/* The column for each level: racks of tiles { x, y, w, h, items, ... } (kit.js meridianChips). */
const BIG = { font: 'out_lg', style: 'right', cy: 22, vy: 46, pad: 12 }, TALL = { font: 'out_lg', style: 'right', cy: 22, vy: 76, pad: 12 }, SMALL = { font: 'out_md', style: 'right', cy: 16, vy: 41, pad: 12 };
const rack = (x, y, w, h, items, look) => Object.assign({ x: x, y: y, w: w, h: h, col: true, items: items }, look);
const BESIDE = [
    [rack(X, TOP, W, 108, [T.fuelBar, T.outside, T.oil, T.coolant], { font: 'out_lg', style: 'right', cy: 24, vy: 54 })],
    [rack(X, TOP, W, 100, [T.boost, T.g], BIG),
        rack(X, TOP + 224, HALF, 116, [T.oil, T.sprint], TALL), rack(X + HALF + 12, TOP + 224, HALF, 116, [T.coolant, T.fuel], TALL)],
    [rack(X, TOP, HALF, 92, [T.boost], SMALL), rack(X + HALF + 12, TOP, HALF, 92, [T.g], SMALL),
        rack(X, TOP + 104, HALF, 63, [T.boostpk, T.oil, T.sprint, T.rpm], SMALL), rack(X + HALF + 12, TOP + 104, HALF, 63, [T.gpk, T.coolant, T.vmax, T.rpmpk], SMALL),
        rack(X, TOP + 404, HALF, 64, [T.fuel], SMALL), rack(X + HALF + 12, TOP + 404, HALF, 64, [T.outside], SMALL)],
];

    function build(e) {
        const accent = e.channel(k.MODES.comfort.accent), revs = e.channel(0);
    const rp = k.revPoints(e);
        k.ground(e, accent, 'strata_ground');
        const frame = k.windowFrame(e, MAP, accent);
        // the usual layout and the one beside the map: the revs and the left side's tiles, then the rows
        const lv = k.levels(e), lvT = k.levels(e), mv = k.levels(e), mvT = k.levels(e);
        const layout = k.meridianLayouts([lv, lvT], [mv, mvT]);
        lv.part('012', (show) => { k.revBand(e, 'strata_rev', revs, rp, { show: show }); });
        k.tiles(e, 'strata', { part: function (mask, b) { (mask === '012' ? lv : lvT).part(mask, b); } }, k.RACE);

        mv.part('012', (show) => {
            k.bar(e, { x: MAP.x, y: 110, w: 1852 - MAP.x, h: 36, val: revs, accent: k.GREEN, segs: 64, gap: 4, slant: 0.3, th: rp.th, show: show, track: 0.9 });
            // the left side's tiles out of the art every level shares, without the bar's numerals, which lie where the map is
            k.strataCrop(e, 'strata_t012', KEPT, k.RACE, show);
            const labs = e.art.tiles.strata.labels.filter((L) => L.m === '012').map((L) => ({ what: L.what,
                lab: k.at(e, L.font, L.x, L.y, L.w, { align: L.align, color: k.RACE[L.color].concat(1), max: L.max || 10, spacing: L.sp || 0, z: 11 }) }));
            return function (s, r, d) { labs.forEach((L) => L.lab.set(r.text(L.what, d))); };
        });
        BESIDE.forEach((racks, n) => {
            mvT.part(String(n), (show) => {
                const ups = racks.map((o) => k.meridianChips(e, Object.assign({ show: show }, o)));
                return function (s, r, d) { ups.forEach((u) => u(s, r, d)); };
            });
        });

        const mode = k.at(e, 'cap', 345, 150, 320, { color: k.MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 10 });
        mode.tinted = true;
        const speed = k.at(e, 'bc_xxl', 345, 276, 420, { color: k.WHITE, text: '0', max: 3, dash: 2 });
        const unit = k.at(e, 'cap', 345, 384, 120, { color: k.DIM, text: 'MPH', spacing: 2, max: 5 });
        const setMode = k.modes(accent, mode), der = k.derive();
        let map = null;
        return function update(s) {
            const r = k.reads(s), d = der(s), on = !!(s.bmw && s.bmw.map);
            revs.to(k.clamp01(s.rpm / 8000), 70);
        rp.set(s.mode);
            speed.set(r.text('speed')); unit.set(r.unit.toUpperCase());
            setMode(s.mode);
            if (on !== map) { frame.to(on ? 1 : 0, map === null ? 1 : 380); map = on; }
            layout(k.levelOf(s.mode), on);
            lv.update(s, r, d); lvT.update(s, r, d); mv.update(s, r, d); mvT.update(s, r, d);
        };
    }

    module.exports = { build: build, name: 'Strata', map: MAP };
