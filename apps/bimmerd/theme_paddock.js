'use strict';
/**
 * Paddock: a GT car's data dash. Shift lights and a rev strip across the top on carbon cloth, the gear in the
 * middle, a grid of glass tiles each side, each lit in its own colour. Comfort shows seven readings, Sport
 * thirteen with the shift lights, Sport Plus eighteen. The strip sweeps once when the theme comes up, keeps a
 * marker at the last peak, and beats red with the shift lights at the mode's red point; the gear's frame flares
 * when the gear changes. Static art: tools/bake.py race_art() "Paddock". Plain Node 8.
 */
const k = require('./draw.js');

function build(e) {
    const accent = e.channel(k.RACE_MODES.comfort.accent), rv = k.revs(e), flare = k.pulse(e, 0.32);
    k.ground(e, accent, 'paddock_ground');
    k.decor(e, 'paddock_weave', [0.55, 0.60, 0.70], 0.55);
    k.glow(e, 'paddock_glow', { row: 'gear', col: accent, show: flare, z: 5 });
    k.revBand(e, 'paddock_rev', rv.val, rv.rp, { peak: rv.peak, flash: rv.flash, glow: 1.3 });
    const lv = k.levels(e);
    k.tiles(e, 'paddock', lv, k.RACE);
    lv.part('12', (show) => { k.lamps(e, 'paddock_leds', rv.shift, show, rv.flash); });
    const mode = k.at(e, 'cap', 960, 616, 340, { color: k.RACE_MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 18 });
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

module.exports = { build: build, name: 'Paddock' };
