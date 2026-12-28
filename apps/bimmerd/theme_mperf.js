'use strict';
/**
 * M Sport (third design): calm readings, loud instruments. A rev wedge runs across the top and rises toward the red
 * line (green, amber from the mode's shift point, red at its red point; it beats red there), with the shift lamps
 * over its low end from Sport. The speed stands large in the middle on a pool of the drive mode's light, the gear
 * beside it behind the three stripes, flashing at every change. The readings sit in quiet panes each side, four in
 * Comfort, six in Sport, twelve in Sport Plus: no outlines, colour only as a tick and a bar.
 * The ground's light is faint in Comfort and stronger in Sport and Sport Plus, where it swells with the revs; it
 * is blue in every mode and never red. That light is the ground's own (baked, turned by one value): no layer.
 * Static art: tools/bake.py mperf_art(). Plain Node 8. (Earlier designs: old/mperf_v1.js, old/mperf_v2.js.)
 */
const k = require('./draw.js');

// light blue, dark blue, red; amber for what runs hot; silver for what only counts down
const PAL = { white: [0.96, 0.97, 0.99], dim: [0.62, 0.66, 0.72], c1: [0.42, 0.76, 0.94], c2: [0.13, 0.30, 0.72], c3: [0.92, 0.16, 0.20], c4: [1.00, 0.66, 0.10], c5: [0.78, 0.81, 0.86],
    black: [0.02, 0.02, 0.03], top: [0.066, 0.070, 0.082], bottom: [0.034, 0.037, 0.046] };
// accent: the mode's colour (its name, the gear from Sport); glow: the colour of the ground's light. The ground is
// never red: Sport Plus keeps the M blue and is only stronger (the user's rule, 2026-12-27).
const BLUE = [0.25, 0.48, 1.00];
const MODES = {
    comfort: { name: 'COMFORT', accent: [0.42, 0.76, 0.94] },
    sport: { name: 'SPORT', accent: BLUE },
    sportplus: { name: 'SPORT PLUS', accent: [0.96, 0.15, 0.19], glow: BLUE },
    eco: { name: 'ECO PRO', accent: [0.14, 0.86, 0.58] },
};
const LIGHTS = { comfort: [0.55, 0], eco: [0.50, 0], sport: [0.85, 0.6], sportplus: [1.10, 0.7] };

function build(e) {
    const rv = k.revs(e), light = k.mood(e, MODES, LIGHTS);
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
    const tune = k.tune(e, 'cap_l', 960, 568, 420);
    mode.tinted = true;
    const setMode = k.modes({ to: function () {} }, mode, MODES), der = k.derive(), lamp = k.gearLamp(e, gear, MODES);
    return function update(s) {
        const r = k.reads(s), d = der(s);
        rv.set(s.rpm, s.mode);
        light.show(s, rv.rp.red());
        num.set(r.text('speed')); unit.set(r.unit.toUpperCase()); lamp(r.text('gear'), s);
        setMode(s.mode); tune(s);
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'M Sport' };
