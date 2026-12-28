'use strict';
/**
 * M Sport (third design): calm readings, loud instruments. A rev wedge runs across the top and rises toward the red
 * line (green, amber from the mode's shift point, red at its red point; it beats red there), with the shift lamps
 * over its low end from Sport. The speed stands large in the middle on a pool of the drive mode's light, the gear
 * beside it behind the three stripes, flashing at every change. The readings sit in quiet panes each side, four in
 * Comfort, six in Sport, twelve in Sport Plus: no outlines, colour only as a tick and a bar.
 * The mode changes the whole picture, not only the count: its light is faint in Comfort, strong in Sport, and in
 * Sport and Sport Plus it swells with the revs and goes red at the red point. That light is the ground's own
 * (baked, turned by one value): it costs no layer.
 * Static art: tools/bake.py mperf_art(). Plain Node 8. (Earlier designs: old/mperf_v1.js, old/mperf_v2.js.)
 */
const k = require('./draw.js');

// light blue, dark blue, red; amber for what runs hot; silver for what only counts down
const PAL = { white: [0.96, 0.97, 0.99], dim: [0.62, 0.66, 0.72], c1: [0.42, 0.76, 0.94], c2: [0.13, 0.30, 0.72], c3: [0.92, 0.16, 0.20], c4: [1.00, 0.66, 0.10], c5: [0.78, 0.81, 0.86],
    black: [0.02, 0.02, 0.03], top: [0.066, 0.070, 0.082], bottom: [0.034, 0.037, 0.046] };
// accent: the mode's colour (its name, the gear from Sport); light: how strong the ground's light is at rest, and
// how much the revs add to it
const MODES = {
    comfort: { name: 'COMFORT', accent: [0.42, 0.76, 0.94], light: 0.55, revs: 0 },
    sport: { name: 'SPORT', accent: [0.25, 0.48, 1.00], light: 0.95, revs: 0.7 },
    sportplus: { name: 'SPORT PLUS', accent: [0.96, 0.15, 0.19], light: 1.15, revs: 0.9 },
    eco: { name: 'ECO PRO', accent: [0.14, 0.86, 0.58], light: 0.50, revs: 0 },
};
const HOT = [1.00, 0.16, 0.12];
const mul = (c, f) => [c[0] * f, c[1] * f, c[2] * f];
const toward = (c, w, f) => [c[0] + (w[0] - c[0]) * f, c[1] + (w[1] - c[1]) * f, c[2] + (w[2] - c[2]) * f];

function build(e) {
    const rv = k.revs(e), gen = e.gen;
    // the ground's light: the mode's colour times its strength (one value; the display does the fading)
    const light = e.channel(mul(MODES.comfort.accent, MODES.comfort.light));
    k.ground(e, light, 'mperf_ground');
    k.decor(e, 'mperf_nums', [0.74, 0.77, 0.82], 1, 3);
    k.revBand(e, 'mperf_rev', rv.val, rv.rp, { off: 0.20, peak: rv.peak, flash: rv.flash, glow: 1.5 });
    const lv = k.levels(e);
    k.tiles(e, 'mperf', lv, PAL);
    lv.part('12', (show) => { k.lamps(e, 'mperf_leds', rv.shift, show, rv.flash); });
    // the speed and the gear stand on one line: the gear's smaller letters are set lower by half the difference
    const num = k.at(e, 'bc_xxl', 800, 412, 400, { color: k.WHITE, text: '0', max: 3 });
    const gear = k.at(e, 'bc_xl', 1238, 446, 200, { color: k.WHITE, text: 'P', max: 2 });
    const unit = k.at(e, 'cap_l', 800, 540, 200, { color: PAL.dim.concat(1), text: 'MPH', spacing: 5, max: 5 });
    const mode = k.at(e, 'cap_l', 960, 606, 420, { color: MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 9, max: 10 });
    const der = k.derive();
    let cur = null, lit = -1, hot = false, shown = null, ink = null, flashing = 0;
    // the gear's colour: white in Comfort, the mode's own (lightened, to stay readable) from Sport
    const gearInk = (m) => (k.levelOf(m) ? toward(MODES[m].accent, PAL.white, 0.45) : PAL.white).concat(1);
    function setMode(m) {
        if (m === cur || !MODES[m]) return;
        cur = m; lit = -1;
        mode.set(MODES[m].name); mode.color(toward(MODES[m].accent, PAL.white, 0.15).concat(1));
        ink = gearInk(m);
        if (!flashing) gear.color(ink);
    }
    return function update(s) {
        const r = k.reads(s), d = der(s), first = cur === null;
        rv.set(s.rpm, s.mode);
        setMode(s.mode);
        num.set(r.text('speed')); unit.set(r.unit.toUpperCase());
        // a gear change: the gear goes white-hot for a moment
        const g = r.text('gear');
        if (g !== shown) {
            gear.set(g);
            if (shown !== null && k.has(s, 'gear')) {
                const mine = ++flashing;
                gear.color([1, 0.98, 0.90, 1]);
                setTimeout(() => { try { if (e.gen === gen && flashing === mine) { flashing = 0; gear.color(ink); } } catch (err) { e.log('gear flash: ' + err.message); } }, 220);
            }
            shown = g;
        }
        // the ground's light: the mode's own, swelling with the revs from 3000 and red at the red point
        const M = MODES[cur];
        if (M) {
            const have = k.has(s, 'rpm'), over = have && M.revs > 0 && s.rpm >= rv.rp.red();
            const up = have ? k.clamp01((s.rpm - 3000) / 3800) : 0, f = over ? 1.7 : M.light + M.revs * up * up;
            if (first || lit < 0 || over !== hot || Math.abs(f - lit) > 0.04) {
                light.to(mul(over ? HOT : M.accent, f), first ? 1 : lit < 0 ? 600 : over !== hot ? 90 : 160);
                lit = f; hot = over;
            }
        }
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'M Sport' };
