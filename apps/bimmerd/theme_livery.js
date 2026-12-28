'use strict';
/**
 * Livery: one bold sweep of revs up the left side and across the top, leaning numbers under it, tiles with
 * solid colour headers, and the car's stripes in the drive mode's colour rising out of the bottom edge.
 * Comfort shows four tiles, Sport six, Sport Plus nine. The sweep runs once when the theme comes up, keeps a
 * marker at the last peak and beats red at the mode's red point; the gear's pane flares when the gear changes.
 * Static art: tools/bake.py race_art() "Livery". Plain Node 8.
 */
const k = require('./draw.js');

function build(e) {
    const accent = e.channel(k.RACE_MODES.comfort.accent), rv = k.revs(e), flare = k.pulse(e, 0.30);
    k.ground(e, accent, 'livery_ground');
    k.decor(e, 'livery_stripes', accent, 0.30);
    k.glow(e, 'livery_glow', { row: 'gear', col: accent, show: flare, z: 5 });
    ['livery_rev_a', 'livery_rev_b'].forEach((n) => k.revBand(e, n, rv.val, rv.rp, { off: 0.20, peak: rv.peak, flash: rv.flash, glow: 1.3 }));
    const lv = k.levels(e);
    k.tiles(e, 'livery', lv, k.RACE);
    const mode = k.at(e, 'cap', 372, 468, 340, { color: k.RACE_MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 18 });
    mode.tinted = true;
    const setMode = k.modes(accent, mode, k.RACE_MODES), der = k.derive();
    return function update(s) {
        const r = k.reads(s), d = der(s);
        rv.set(s.rpm, s.mode);
        flare.show(s.gear);
        setMode(s.mode, s.tune);
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Livery' };
