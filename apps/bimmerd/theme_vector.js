'use strict';
/**
 * Vector: an angular bracket each side, as the newer M cars draw their dials. Speed climbs the left bracket in blue,
 * revs climb the right one in red, white-hot from the shift point; the big readouts sit inside the brackets and the
 * other readings between them, more of them in Sport and the peaks inside the brackets in Sport Plus.
 * Static art: tools/bake.py hex_art(). The brackets are drawn by kit.js bracket(), nothing baked. Plain Node 8.
 */
const k = require('./draw.js');

const BLUE = [0.16, 0.50, 1.00], REDLINE = [1.00, 0.16, 0.14];

function build(e) {
    const accent = e.channel(k.RACE_MODES.comfort.accent), speed = k.sweep(e), revs = k.sweep(e);
    const rp = k.revPoints(e);
    k.ground(e, accent, 'vector_ground');
    const dial = k.bracket(e, { xv: 150, xe: 380, y0: 100, y1: 596, reach: 740, val: speed, col: BLUE });
    k.bracket(e, { xv: 1770, xe: 1540, y0: 100, y1: 596, reach: 1180, val: revs, col: REDLINE, th: rp.th, band: 'hot' });
    const scale = k.inkAt(e, 'vector_mph');
    k.inkAt(e, 'vector_tach');
    const num = k.at(e, 'bc_xl', 470, 330, 330, { color: k.WHITE, text: '0', max: 3 });
    const unit = k.at(e, 'cap', 470, 432, 120, { color: k.DIM, text: 'MPH', spacing: 3, max: 5 });
    const cruise = k.setSpeed(e, dial, k.at(e, 'cap', 470, 462, 160, { color: k.DIM, text: '', spacing: 3, max: 8 }));
    const gear = k.at(e, 'bc_xl', 1450, 330, 330, { color: k.WHITE, text: 'P', max: 2 });
    k.at(e, 'cap', 1450, 432, 200, { color: k.DIM, text: 'X1000 RPM', spacing: 3, max: 9 });
    const mode = k.at(e, 'cap', 960, 122, 340, { color: k.RACE_MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 18 });
    mode.tinted = true;
    const time = k.at(e, 'bc_lg', 960, 182, 260, { color: k.WHITE, text: '', max: 5 });
    const lv = k.levels(e);
    k.tiles(e, 'vector', lv, k.RACE);
    const setMode = k.modes(accent, mode, k.RACE_MODES), der = k.derive();
    let units = 'us';
    return function update(s) {
        const r = k.reads(s), d = der(s);
        if ((r.us ? 'us' : 'metric') !== units) { units = r.us ? 'us' : 'metric'; e.cr.bind(scale, 'u_tex', e.face(r.us ? 'vector_mph' : 'vector_kmh')); }
        speed.show(k.clamp01(r.speed / r.top));
        revs.show(k.clamp01(s.rpm / 8000));
        rp.set(s.mode);
        num.set(r.text('speed')); unit.set(r.unit.toUpperCase()); gear.set(r.text('gear')); time.set(r.text('time'));
        cruise(s, r);
        setMode(s.mode, s.tune);
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Vector' };
