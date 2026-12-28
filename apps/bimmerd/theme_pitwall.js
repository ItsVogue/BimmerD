'use strict';
/**
 * Pitwall: live traces of the last half minute on a pane of glass, as an engineer watches them. Comfort draws
 * speed, Sport adds revs and boost, Sport Plus adds acceleration and two rows of readings under the traces.
 * Each trace glows; the rev strip sweeps once when the theme comes up, keeps a marker at the last peak and
 * beats red at the mode's red point; the gear's pane flares when the gear changes.
 * Static art: tools/bake.py race_art() "Pitwall". Plain Node 8.
 */
const k = require('./draw.js');
const TRACES = [[1, 0, 0, 0], [1, 1, 1, 0], [1, 1, 1, 1]];

function build(e) {
    const accent = e.channel(k.RACE_MODES.comfort.accent), rv = k.revs(e), flare = k.pulse(e, 0.30);
    k.ground(e, accent, 'pitwall_ground');
    k.glow(e, 'pitwall_glow', { row: 'gear', col: accent, show: flare, z: 5 });
    k.revBand(e, 'pitwall_rev', rv.val, rv.rp, { peak: rv.peak, flash: rv.flash, glow: 1.3 });
    const lv = k.levels(e);
    k.tiles(e, 'pitwall', lv, k.RACE);
    const scope = k.scope(e, { x: 622, y: 238, w: 1236, h: 206, c1: k.RACE.c1, every: 100, glow: 1 });
    const mode = k.at(e, 'cap', 1838, 220, 260, { color: k.RACE_MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 10, align: 'right' });
    const tune = k.tune(e, 'cap', 1838, 248, 260, { align: 'right' });
    mode.tinted = true;
    const setMode = k.modes(accent, mode, k.RACE_MODES), der = k.derive();
    let tick = 0;
    return function update(s) {
        const r = k.reads(s), d = der(s), level = k.levelOf(s.mode);
        rv.set(s.rpm, s.mode);
        flare.show(s.gear);
        setMode(s.mode); tune(s);
        lv.set(level);
        // a trace whose reading is missing is not drawn: a flat line along the bottom would read as zero
        const on = [r.has('speedKmh'), r.has('rpm'), r.has('boostBar'), r.has('speedKmh')];
        scope.on.to(TRACES[level].map((x, i) => (on[i] ? x : 0)), 400);
        if (tick++ % 2 === 0) scope.push(r.speed / r.top, s.rpm / 8000, s.boostBar / 1.4, 0.5 + d.g / 1.6);
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Pitwall' };
