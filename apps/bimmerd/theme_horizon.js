'use strict';
/**
 * Horizon: one bold half ring of revs with the speed inside it and soft tiles each side:
 * two a side in Comfort, three in Sport, six in Sport Plus.
 * Static art: tools/bake.py road_art() "Horizon". Plain Node 8.
 */
const k = require('./draw.js');

    function build(e) {
        const accent = e.channel(k.MODES.comfort.accent), revs = e.channel(0), speed = e.channel(0);
    const rp = k.revPoints(e);
        k.ground(e, accent, 'horizon_ground');
        k.revBand(e, 'horizon_rev', revs, rp);
        k.arc(e, { cx: 960, cy: 520, R: 278, hw: 3, a0: -90, sweep: 180, val: speed, accent: [0.86, 0.89, 0.94], look: [0.7, 5, 0.7, 0.5], box: [660, 226, 600, 300] });
        const lv = k.levels(e);
        k.tiles(e, 'horizon', lv, k.RACE);
        const num = k.at(e, 'out_xl', 960, 388, 360, { color: k.WHITE, text: '0', max: 3 });
        const unit = k.at(e, 'cap', 960, 462, 120, { color: k.DIM, text: 'MPH', spacing: 2, max: 5 });
        const gear = k.at(e, 'out_lg', 960, 528, 160, { color: k.WHITE, text: 'P', max: 2 });
        const mode = k.at(e, 'cap', 960, 596, 320, { color: k.MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 10 });
        mode.tinted = true;
        const setMode = k.modes(accent, mode), der = k.derive();
        return function update(s) {
            const r = k.reads(s), d = der(s);
            revs.to(k.clamp01(s.rpm / 8000), 70);
        rp.set(s.mode);
            speed.to(k.clamp01(r.speed / r.top), 70);
            num.set(Math.round(r.speed)); unit.set(r.unit.toUpperCase()); gear.set(s.gear);
            setMode(s.mode);
            lv.set(k.levelOf(s.mode));
            lv.update(s, r, d);
        };
    }

    module.exports = { build: build, name: 'Horizon' };
