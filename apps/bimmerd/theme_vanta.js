'use strict';
/**
 * Vanta: two bold brackets of light, speed on the left one and revs on the right, with the speed and gear
 * between them and a column of tiles outside each: two in Comfort, three in Sport, four in Sport Plus.
 * Static art: tools/bake.py road_art() "Vanta". Plain Node 8.
 *
 * With BMW's map up (s.bmw.map) the brackets hold the map: it fills the space between them, the speed and the gear
 * drop under it, still side by side, and the brackets' numerals and the two tiles at the foot give way. The columns
 * of tiles outside the brackets stay as they are.
 */
const k = require('./draw.js');

/* The window onto BMW's map: between the brackets, inside BMW's own map area (416..1504, 120..600). */
const MAP = { x: 640, y: 120, w: 640, h: 346 };

    function build(e) {
        const C = { x: 960, y: 342 };
        const accent = e.channel(k.MODES.comfort.accent), speed = e.channel(0), revs = e.channel(0);
    const rp = k.revPoints(e);
        k.ground(e, accent, 'vanta_ground');
        k.band(e, 'vanta_speed', { val: speed, c0: accent });
        k.revBand(e, 'vanta_rev', revs, rp);
        // the brackets' numerals reach into the map's place: they fade while it is up
        const inked = e.channel(1);
        const scale = k.ink(e, 'vanta_mph', { cx: C.x, cy: C.y, a0: 235, sweep: 70, val: speed, col: [0.62, 0.66, 0.72] });
        const tach = k.ink(e, 'vanta_tach', { cx: C.x, cy: C.y, a0: 125, sweep: -70, val: revs, red: 7000 / 8000, redR: 300, col: [0.62, 0.66, 0.72] });
        inked.link(scale, 'u_a'); inked.link(tach, 'u_a');
        const frame = k.windowFrame(e, MAP, accent, 5);
        // between the brackets: the usual layout (lv) or the one under the map (mv); the tiles outside stay (lvT)
        const lv = k.levels(e), lvT = k.levels(e), mv = k.levels(e), none = k.levels(e);
        const layout = k.meridianLayouts([lv, none], [mv, none]);
        let now = 'comfort', warned = false;
        const modeName = (cx, cy) => {
            const lab = k.at(e, 'cap', cx, cy, 300, { color: k.MODES[now].accent.concat(1), text: k.MODES[now].name, spacing: 6, max: 10 });
            let last = now;
            return { lab: lab, show: function () { if (now !== last) { last = now; lab.set(k.MODES[now].name); lab.color(k.MODES[now].accent.concat(1)); } } };
        };

        lv.part('012', () => {
            const num = k.at(e, 'bc_xxl', 800, 320, 400, { color: k.WHITE, text: '0', max: 3, dash: 2 });
            const unit = k.at(e, 'cap', 800, 440, 120, { color: k.DIM, text: 'MPH', spacing: 2, max: 5 });
            const gear = k.at(e, 'bc_xl', 1130, 330, 240, { color: k.WHITE, text: 'P', max: 2 });
            const mode = modeName(1130, 440);
            return function (s, r) { num.set(r.text('speed')); unit.set(r.unit.toUpperCase()); gear.set(r.text('gear')); mode.show(); };
        });
        k.tiles(e, 'vanta', { part: function (mask, b) { (mask === '012' ? lv : lvT).part(mask, b); } }, k.RACE);

        mv.part('012', () => {
            const num = k.at(e, 'bc_xl', 800, 541, 320, { color: k.WHITE, text: '0', max: 3, dash: 2 });
            const unit = k.at(e, 'cap', 800, 622, 120, { color: k.DIM, text: 'MPH', spacing: 2, max: 5 });
            const gear = k.at(e, 'bc_xl', 1120, 541, 240, { color: k.WHITE, text: 'P', max: 2 });
            const mode = modeName(1120, 622);
            let hid = false;
            return function (s, r) {
                num.set(r.text('speed')); gear.set(r.text('gear'));
                // BMW's warning pop-up shows through from y 595 down: the two captions there step out of its way
                if (warned !== hid) { hid = warned; mode.lab.color(k.MODES[now].accent.concat(hid ? 0 : 1)); unit.color(k.DIM.slice(0, 3).concat(hid ? 0 : 1)); }
                unit.set(r.unit.toUpperCase());
                if (!hid) mode.show();
            };
        });

        const setMode = k.modes(accent, null), der = k.derive();
        let units = 'us', map = null;
        return function update(s) {
            const r = k.reads(s), d = der(s), on = !!(s.bmw && s.bmw.map);
            if (k.MODES[s.mode]) now = s.mode;
            warned = !!(s.bmw && s.bmw.warning);
            if ((r.us ? 'us' : 'metric') !== units) { units = r.us ? 'us' : 'metric'; e.cr.bind(scale, 'u_tex', e.face(r.us ? 'vanta_mph' : 'vanta_kmh')); }
            speed.to(k.clamp01(r.speed / r.top), 70);
            revs.to(k.clamp01(s.rpm / 8000), 70);
        rp.set(s.mode);
            setMode(s.mode);
            if (on !== map) { frame.to(on ? 1 : 0, map === null ? 1 : 380); inked.to(on ? 0 : 1, map === null ? 1 : 380); map = on; }
            layout(k.levelOf(s.mode), on);
            lvT.set(k.levelOf(s.mode));
            lv.update(s, r, d); lvT.update(s, r, d); mv.update(s, r, d);
        };
    }

    module.exports = { build: build, name: 'Vanta', map: MAP };
