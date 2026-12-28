'use strict';
/**
 * Strata: speed and gear on the left, a tall bar of revs on the right with rows under it:
 * fuel in Comfort, boost and acceleration bars in Sport, ten more readings in Sport Plus.
 * Static art: tools/bake.py road_art() "Strata". Plain Node 8.
 */
const k = require('./draw.js');

    function build(e) {
        const accent = e.channel(k.MODES.comfort.accent), revs = e.channel(0);
    const rp = k.revPoints(e);
        k.ground(e, accent, 'strata_ground');
        k.revBand(e, 'strata_rev', revs, rp);
        const lv = k.levels(e);
        k.tiles(e, 'strata', lv, k.RACE);
        const mode = k.at(e, 'cap', 345, 150, 340, { color: k.MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 18 });
        mode.tinted = true;
        const speed = k.at(e, 'bc_xxl', 345, 276, 420, { color: k.WHITE, text: '0', max: 3, dash: 2 });
        const unit = k.at(e, 'cap', 345, 384, 120, { color: k.DIM, text: 'MPH', spacing: 2, max: 5 });
        const setMode = k.modes(accent, mode), der = k.derive();
        return function update(s) {
            const r = k.reads(s), d = der(s);
            revs.to(k.clamp01(s.rpm / 8000), 70);
        rp.set(s.mode);
            speed.set(r.text('speed')); unit.set(r.unit.toUpperCase());
            setMode(s.mode, s.tune);
            lv.set(k.levelOf(s.mode));
            lv.update(s, r, d);
        };
    }

    module.exports = { build: build, name: 'Strata' };
