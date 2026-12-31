'use strict';
/**
 * Hexcore: one hexagon in the middle of the panel. Its left edge is the speed, in ice blue, its right edge the revs in
 * the rev colours; the gear stands large inside with the speed under it, and a column of readings stands outside each
 * edge: two each in Comfort, three in Sport, four in Sport Plus.
 * Static art: tools/bake.py hex_art(). The brackets are drawn by kit.js bracket(), nothing baked. Plain Node 8.
 */
const k = require('./draw.js');

const UNIT = k.CALM.dim.concat(1);       // units and captions: light enough to read at a glance

const ICE = [0.55, 0.82, 1.00];

function build(e) {
    const light = k.mood(e, k.CALM_MODES), speed = k.sweep(e), revs = k.sweep(e);
    const rp = k.revPoints(e);
    k.ground(e, light, 'hexcore_ground');
    const dial = k.bracket(e, { xv: 520, xe: 700, y0: 92, y1: 604, reach: 960, val: speed, col: ICE });
    k.bracket(e, { xv: 1400, xe: 1220, y0: 92, y1: 604, reach: 960, val: revs, col: ICE, th: rp.th, band: 'ramp' });
    const scale = k.inkAt(e, 'hexcore_mph');
    k.inkAt(e, 'hexcore_tach');
    const mode = k.at(e, 'cap_l', 960, 126, 360, { color: k.RACE_MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 8, max: 10 });
    const tune = k.tune(e, 'cap_l', 960, 164, 360);
    mode.tinted = true;
    // the speed is the one thing to read first; the gear stands under it
    const num = k.at(e, 'bc_xxl', 960, 270, 420, { color: k.WHITE, text: '0', max: 3 });
    const gear = k.at(e, 'bc_xl', 960, 478, 260, { color: k.WHITE, text: 'P', max: 2 });
    const unit = k.at(e, 'cap_l', 960, 386, 160, { color: UNIT, text: 'MPH', spacing: 4, max: 8 });
    const time = k.at(e, 'cap_l', 960, 574, 160, { color: UNIT, text: '', spacing: 3, max: 5 });
    const lv = k.levels(e);
    k.tiles(e, 'hexcore', lv, k.CALM);
    const setMode = k.modes({ to: function () {} }, mode, k.RACE_MODES), der = k.derive(), lamp = k.gearLamp(e, gear, k.RACE_MODES);
    const mark = k.setSpeed(e, dial);
    let units = 'us';
    return function update(s) {
        const r = k.reads(s), d = der(s);
        if ((r.us ? 'us' : 'metric') !== units) { units = r.us ? 'us' : 'metric'; e.cr.bind(scale, 'u_tex', e.face(r.us ? 'hexcore_mph' : 'hexcore_kmh')); }
        speed.show(k.clamp01(r.speed / r.top));
        revs.show(k.clamp01(s.rpm / 8000));
        rp.set(s.mode);
        light.show(s, rp.red());
        num.set(r.text('speed')); k.unit(unit, s, r); mark(s, r); lamp(r.text('gear'), s); time.set(r.text('time'));
        setMode(s.mode); tune(s);
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Hexcore' };
