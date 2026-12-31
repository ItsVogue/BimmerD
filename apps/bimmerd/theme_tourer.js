'use strict';
/**
 * Tourer: for long drives. Two flat rings at the sides (speed, revs) and a calm middle: the time, the
 * temperature outside, range, and the engine's temperatures on a glass card.
 * Static art: tools/bake.py art() "Tourer". Plain Node 8.
 */
const k = require('./draw.js');

const WARM = {
    comfort: { accent: [0.96, 0.86, 0.68] },
    sport: { accent: [1.00, 0.42, 0.16] },
    sportplus: { accent: [1.00, 0.18, 0.10] },
    eco: { accent: [0.40, 0.86, 0.66] },
};

function build(e) {
    const L = { x: 350, y: 360 }, R = { x: 1570, y: 360 };
    const accent = e.channel(WARM.comfort.accent), speed = e.channel(0), revs = e.channel(0);
    const rp = k.revPoints(e);
    k.ground(e, accent, 'tourer_ground');
    const ring = { R: 198, hw: 9, a0: -140, sweep: 280, accent: accent, look: [0.9, 9, 0.8, 0.6] };
    // a ring's layer: the square about it (kit.js arc(): 234 px each way), less the 38 rows at the bottom, in the gap
    // between the scale's two ends, where it never draws: the track, its glow and the head's glow at either end of
    // the scale come to under a thousandth of alpha below 196 px under the centre, which changes no 8-bit pixel
    const box = (c) => [c.x - 234, c.y - 234, 468, 430];
    const dial = k.arc(e, Object.assign({ cx: L.x, cy: L.y, val: speed, box: box(L) }, ring));
    k.arc(e, Object.assign({ cx: R.x, cy: R.y, val: revs, th: rp.th, box: box(R) }, ring));
    const scale = k.ink(e, 'tourer_mph', { cx: L.x, cy: L.y, a0: -140, sweep: 280, val: speed });
    k.ink(e, 'tourer_tach', { cx: R.x, cy: R.y, a0: -140, sweep: 280, val: revs, red: 7000 / 8000, redR: 165 });
    const num = k.at(e, 'out_l', L.x, L.y - 6, 230, { color: k.WHITE, text: '0', max: 3 });
    const unit = k.at(e, 'cap', L.x, L.y + 62, 120, { color: k.DIM, text: 'MPH', spacing: 2, max: 8 });
    const gear = k.at(e, 'out_l', R.x, R.y - 6, 230, { color: k.WHITE, text: 'P', max: 2 });
    k.at(e, 'cap', R.x, R.y + 62, 160, { color: k.DIM, text: 'X1000 RPM', spacing: 2, max: 9 });
    const time = k.at(e, 'out_lg', 960, 208, 260, { color: k.WHITE, text: '', max: 5 });
    const mode = k.at(e, 'cap', 960, 262, 340, { color: WARM.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 18 });
    mode.tinted = true;
    const lv = k.levels(e);
    k.tiles(e, 'tourer', lv, k.RACE);
    const setMode = k.modes(accent, mode, WARM), der = k.derive();
    const mark = k.setSpeed(e, dial);
    let units = 'us';
    return function update(s) {
        const r = k.reads(s), d = der(s);
        if ((r.us ? 'us' : 'metric') !== units) { units = r.us ? 'us' : 'metric'; e.cr.bind(scale, 'u_tex', e.face(r.us ? 'tourer_mph' : 'tourer_kmh')); }
        speed.to(k.clamp01(r.speed / r.top), 70);
        revs.to(k.clamp01(s.rpm / 8000), 70);
        rp.set(s.mode);
        num.set(r.text('speed')); k.unit(unit, s, r); mark(s, r); gear.set(r.text('gear')); time.set(r.text('time'));
        setMode(s.mode, s.tune);
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Tourer' };
