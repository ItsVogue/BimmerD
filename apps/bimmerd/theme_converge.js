'use strict';
/**
 * Converge: two brackets pointing at each other across the gear. Speed fills the left one in teal, revs the right one
 * in orange, white-hot from the shift point, each with its number inside; a row of readings runs under them: four in
 * Comfort, six in Sport, eight in Sport Plus.
 * Static art: tools/bake.py hex_art(). The brackets are drawn by kit.js bracket(), nothing baked. Plain Node 8.
 */
const k = require('./draw.js');

const UNIT = k.CALM.dim.concat(1);       // units and captions: light enough to read at a glance

const TEAL = [0.08, 0.86, 0.78], ORANGE = [1.00, 0.50, 0.10];

function build(e) {
    const light = k.mood(e, k.CALM_MODES), speed = k.sweep(e), revs = k.sweep(e);
    const rp = k.revPoints(e);
    k.ground(e, light, 'converge_ground');
    const dial = k.bracket(e, { xv: 710, xe: 500, y0: 84, y1: 440, reach: 60, val: speed, col: TEAL });
    k.bracket(e, { xv: 1210, xe: 1420, y0: 84, y1: 440, reach: 1860, val: revs, col: ORANGE, th: rp.th, band: 'hot' });
    const scale = k.inkAt(e, 'converge_mph');
    k.inkAt(e, 'converge_tach');
    const num = k.at(e, 'bc_xl', 300, 250, 330, { color: k.WHITE, text: '0', max: 3 });
    const unit = k.at(e, 'cap_l', 300, 356, 160, { color: UNIT, text: 'MPH', spacing: 4, max: 8 });
    const rpm = k.at(e, 'bc_xl', 1620, 250, 400, { color: k.WHITE, text: '0', max: 4 });
    k.at(e, 'cap_l', 1620, 356, 120, { color: UNIT, text: 'RPM', spacing: 4, max: 5 });
    const mode = k.at(e, 'cap_l', 960, 106, 360, { color: k.RACE_MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 8, max: 10 });
    const tune = k.tune(e, 'cap_l', 960, 144, 360);
    mode.tinted = true;
    const gear = k.at(e, 'bc_xl', 960, 262, 240, { color: k.WHITE, text: 'P', max: 2 });
    const time = k.at(e, 'bc_md', 960, 406, 200, { color: k.WHITE, text: '', max: 5 });
    const lv = k.levels(e);
    k.tiles(e, 'converge', lv, k.CALM);
    const setMode = k.modes({ to: function () {} }, mode, k.RACE_MODES), der = k.derive(), lamp = k.gearLamp(e, gear, k.RACE_MODES);
    const mark = k.setSpeed(e, dial);
    let units = 'us';
    return function update(s) {
        const r = k.reads(s), d = der(s);
        if ((r.us ? 'us' : 'metric') !== units) { units = r.us ? 'us' : 'metric'; e.cr.bind(scale, 'u_tex', e.face(r.us ? 'converge_mph' : 'converge_kmh')); }
        speed.show(k.clamp01(r.speed / r.top));
        revs.show(k.clamp01(s.rpm / 8000));
        rp.set(s.mode);
        light.show(s, rp.red());
        num.set(r.text('speed')); k.unit(unit, s, r); mark(s, r); lamp(r.text('gear'), s); time.set(r.text('time'));
        rpm.set(k.print('rpm', s, r, d));
        setMode(s.mode); tune(s);
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Converge' };
