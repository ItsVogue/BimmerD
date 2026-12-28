'use strict';
/**
 * Apex: a track layout. A rising band of revs across the top, the gear in the middle, speed to its left,
 * bare readings to its right: four in Comfort, six with shift lights in Sport, nine in Sport Plus. Streaks of
 * light in the drive mode's colour cross the ground. The band sweeps once when the theme comes up, keeps a
 * marker at the last peak and beats red with the shift lights at the mode's red point; the gear's pane flares
 * when the gear changes. Static art: tools/bake.py road_art() "Apex". Plain Node 8.
 */
const k = require('./draw.js');

function build(e) {
    const accent = e.channel(k.MODES.comfort.accent), rv = k.revs(e), flare = k.pulse(e, 0.32);
    k.ground(e, accent, 'apex_ground');
    k.decor(e, 'apex_streaks', accent, 0.34);
    k.glow(e, 'apex_glow', { row: 'gear', col: accent, show: flare, z: 5 });
    k.revBand(e, 'apex_rev', rv.val, rv.rp, { peak: rv.peak, flash: rv.flash, glow: 1.3 });
    const lv = k.levels(e);
    k.tiles(e, 'apex', lv, k.RACE);
    lv.part('12', (show) => { k.lamps(e, 'apex_leds', rv.shift, show, rv.flash); });
    const mode = k.at(e, 'cap', 960, 616, 340, { color: k.MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 18 });
    mode.tinted = true;
    const setMode = k.modes(accent, mode), der = k.derive();
    return function update(s) {
        const r = k.reads(s), d = der(s);
        rv.set(s.rpm, s.mode);
        flare.show(s.gear);
        setMode(s.mode, s.tune);
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Apex' };
