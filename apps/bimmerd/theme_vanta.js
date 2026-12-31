'use strict';
/**
 * Vanta: two bold brackets of light, speed on the left one and revs on the right, with the speed and gear
 * between them and a column of tiles outside each: two in Comfort, three in Sport, four in Sport Plus.
 * Static art: tools/bake.py road_art() "Vanta". Plain Node 8.
 */
const k = require('./draw.js');

    function build(e) {
        const C = { x: 960, y: 342 };
        const accent = e.channel(k.MODES.comfort.accent), speed = e.channel(0), revs = e.channel(0);
    const rp = k.revPoints(e);
        k.ground(e, accent, 'vanta_ground');
        const dial = [];
        k.band(e, 'vanta_speed', { val: speed, c0: accent, refs: dial });
        const mark = k.setSpeed(e, dial);
        k.revBand(e, 'vanta_rev', revs, rp);
        const scale = k.ink(e, 'vanta_mph', { cx: C.x, cy: C.y, a0: 235, sweep: 70, val: speed, col: [0.62, 0.66, 0.72] });
        k.ink(e, 'vanta_tach', { cx: C.x, cy: C.y, a0: 125, sweep: -70, val: revs, red: 7000 / 8000, redR: 300, col: [0.62, 0.66, 0.72] });
        const lv = k.levels(e);
        k.tiles(e, 'vanta', lv, k.RACE);
        const num = k.at(e, 'bc_xxl', 800, 320, 400, { color: k.WHITE, text: '0', max: 3, dash: 2 });
        const unit = k.at(e, 'cap', 800, 440, 120, { color: k.DIM, text: 'MPH', spacing: 2, max: 8 });
        const gear = k.at(e, 'bc_xl', 1130, 330, 240, { color: k.WHITE, text: 'P', max: 2 });
        const mode = k.at(e, 'cap', 1130, 440, 300, { color: k.MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 10 });
        const tune = k.tune(e, 'cap', 1130, 468, 300);
        mode.tinted = true;
        const setMode = k.modes(accent, mode), der = k.derive();
        let units = 'us';
        return function update(s) {
            const r = k.reads(s), d = der(s);
            if ((r.us ? 'us' : 'metric') !== units) { units = r.us ? 'us' : 'metric'; e.cr.bind(scale, 'u_tex', e.face(r.us ? 'vanta_mph' : 'vanta_kmh')); }
            speed.to(k.clamp01(r.speed / r.top), 70);
            revs.to(k.clamp01(s.rpm / 8000), 70);
        rp.set(s.mode);
            num.set(r.text('speed')); k.unit(unit, s, r); mark(s, r); gear.set(r.text('gear'));
            setMode(s.mode); tune(s);
            lv.set(k.levelOf(s.mode));
            lv.update(s, r, d);
        };
    }

    module.exports = { build: build, name: 'Vanta' };
