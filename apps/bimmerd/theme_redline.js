'use strict';
/**
 * Redline: one tall rev bracket fills the right of the panel, red and white-hot from the shift point, with the gear
 * inside it. The speed stands large at the left over range and fuel, and the readings fill the middle: four in
 * Comfort, six in Sport, eight in Sport Plus.
 * Static art: tools/bake.py hex_art(). The brackets are drawn by kit.js bracket(), nothing baked. Plain Node 8.
 */
const k = require('./draw.js');

const UNIT = k.CALM.dim.concat(1);       // units and captions: light enough to read at a glance

const REDLINE = [1.00, 0.16, 0.14];

function build(e) {
    const light = k.mood(e, k.CALM_MODES), speed = e.channel(0), revs = k.sweep(e);
    const rp = k.revPoints(e);
    k.ground(e, light, 'redline_ground');
    k.bracket(e, { xv: 1800, xe: 1520, y0: 76, y1: 608, reach: 1130, val: revs, col: REDLINE, th: rp.th, band: 'hot' });
    k.inkAt(e, 'redline_tach');
    const gear = k.at(e, 'bc_xxl', 1400, 318, 420, { color: k.WHITE, text: 'P', max: 2 });
    k.at(e, 'cap_l', 1400, 474, 240, { color: UNIT, text: 'X1000 RPM', spacing: 4, max: 9 });
    const mode = k.at(e, 'cap_l', 1400, 528, 360, { color: k.RACE_MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 8, max: 10 });
    const tune = k.tune(e, 'cap_l', 1400, 566, 360);
    mode.tinted = true;
    const num = k.at(e, 'bc_xxl', 300, 236, 480, { color: k.WHITE, text: '0', max: 3 });
    const unit = k.at(e, 'cap_l', 300, 388, 160, { color: UNIT, text: 'MPH', spacing: 4, max: 5 });
    const lv = k.levels(e);
    k.tiles(e, 'redline', lv, k.CALM);
    const setMode = k.modes({ to: function () {} }, mode, k.RACE_MODES), der = k.derive(), lamp = k.gearLamp(e, gear, k.RACE_MODES);
    return function update(s) {
        const r = k.reads(s), d = der(s);
        revs.show(k.clamp01(s.rpm / 8000));
        rp.set(s.mode);
        light.show(s, rp.red());
        num.set(r.text('speed')); unit.set(r.unit.toUpperCase()); lamp(r.text('gear'), s);
        setMode(s.mode); tune(s);
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Redline' };
