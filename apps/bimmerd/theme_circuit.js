'use strict';
/**
 * Circuit: a ring of revs in the middle with the gear and speed inside it, rows of readings each side.
 * Comfort has three large rows a side, Sport four with shift lights, Sport Plus six. The ring stands on two
 * machined rings in a mesh of hexagons that takes the drive mode's colour; it sweeps once when the theme comes
 * up, keeps a marker at the last peak and beats red at the mode's red point; the light in its middle flares
 * when the gear changes. Static art: tools/bake.py race_art() "Circuit". Plain Node 8.
 */
const k = require('./draw.js');
const CY = 380;

function build(e) {
    const accent = e.channel(k.RACE_MODES.comfort.accent), rv = k.revs(e), flare = k.pulse(e, 0.30);
    k.ground(e, accent, 'circuit_ground');
    k.decor(e, 'circuit_mesh', accent, 0.20);
    k.glow(e, 'circuit_glow', { row: 'core', col: accent, show: flare });
    k.decor(e, 'circuit_bezel', [0.62, 0.66, 0.74], 0.9);
    k.revBand(e, 'circuit_rev', rv.val, rv.rp, { peak: rv.peak, flash: rv.flash, glow: 1.3 });
    const lv = k.levels(e);
    k.tiles(e, 'circuit', lv, k.RACE);
    lv.part('12', (show) => { k.lamps(e, 'circuit_leds', rv.shift, show, rv.flash); });
    const gear = k.at(e, 'bc_xl', 960, CY - 36, 240, { color: k.WHITE, text: 'P', max: 2 });
    const speed = k.at(e, 'bc_lg', 960, CY + 74, 200, { color: k.WHITE, text: '0', max: 3 });
    const unit = k.at(e, 'cap', 960, CY + 124, 120, { color: k.DIM, text: 'MPH', spacing: 2, max: 5 });
    const mode = k.at(e, 'cap', 960, 602, 300, { color: k.RACE_MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 10 });
    const tune = k.tune(e, 'cap', 960, 574, 300);
    mode.tinted = true;
    const setMode = k.modes(accent, mode, k.RACE_MODES), der = k.derive();
    return function update(s) {
        const r = k.reads(s), d = der(s);
        rv.set(s.rpm, s.mode);
        flare.show(s.gear);
        gear.set(r.text('gear'));
        speed.set(r.text('speed'));
        unit.set(r.unit.toUpperCase());
        setMode(s.mode); tune(s);
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Circuit' };
