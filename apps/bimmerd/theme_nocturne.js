'use strict';
/**
 * Nocturne: for night driving. Almost nothing is lit: the speed, a hairline of revs under it, the gear,
 * the time and the range. Colours are held back so the panel does not light the cabin.
 * Static art: tools/bake.py art() "Nocturne". Plain Node 8.
 */
const k = require('./draw.js');

const NIGHT = {
    comfort: { accent: [0.50, 0.60, 0.74] },
    sport: { accent: [0.86, 0.32, 0.16] },
    sportplus: { accent: [0.86, 0.18, 0.12] },
    eco: { accent: [0.26, 0.66, 0.56] },
};
const SOFT = [0.80, 0.82, 0.85, 1], LOW = [0.34, 0.37, 0.42, 1], AMBER = [0.95, 0.55, 0.14, 1];

// the race palette at night strength
const QUIET = {};
Object.keys(k.RACE).forEach((n) => { QUIET[n] = k.RACE[n].map((x) => x * (n === 'top' || n === 'bottom' ? 1 : 0.62)); });

function build(e) {
    const accent = e.channel(NIGHT.comfort.accent), revs = e.channel(0);
    const rp = k.revPoints(e);
    k.ground(e, accent, 'nocturne_ground');
    const speed = k.at(e, 'xxl', 960, 322, 520, { color: SOFT, text: '0', max: 3 });
    const unit = k.at(e, 'sm', 960, 430, 120, { color: LOW, text: 'mph', spacing: 2, max: 4 });
    const lv = k.levels(e);
    lv.part('0', (show) => { k.bar(e, { x: 610, y: 484, w: 700, h: 4, val: revs, accent: accent, track: 0.7, show: show, th: rp.th }); });
    lv.part('12', (show) => { k.revBand(e, 'nocturne_rev', revs, rp); });
    k.tiles(e, 'nocturne', lv, QUIET);
    const gear = k.at(e, 'lg', 960, 548, 160, { color: [0.62, 0.65, 0.70, 1], text: 'P', max: 2 });
    const time = k.at(e, 'sm', 610, 548, 160, { color: LOW, text: '', align: 'left', max: 6 });
    const range = k.at(e, 'sm', 1310, 548, 200, { color: LOW, text: '', align: 'right', max: 9 });

    const setMode = k.modes(accent, null, NIGHT), der = k.derive();
    let low = -1;
    return function update(s) {
        const r = k.reads(s), d = der(s);
        revs.to(k.clamp01(s.rpm / 8000), 70);
        rp.set(s.mode);
        gear.set(s.gear);
        speed.set(Math.round(r.speed));
        unit.set(r.unit);
        time.set(s.time || '');
        range.set(r.range);
        const l = s.fuel < 0.12 ? 1 : 0;
        if (l !== low) { low = l; range.color(l ? AMBER : LOW); }
        setMode(s.mode);
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Nocturne' };
