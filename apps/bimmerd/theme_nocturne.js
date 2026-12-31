'use strict';
/**
 * Nocturne: for night driving. Almost nothing is lit: the speed, a hairline of revs under it, the gear,
 * the time and the range. Colours are held back so the panel does not light the cabin.
 * With BMW's map up (s.bmw.map) the middle is the map's: the speed stands at its left and the gear, as tall, at its
 * right with the time and the range under it; the revs run under the map at its own width, and the quiet readings
 * line up under the speed and the gear.
 * Static art: tools/bake.py art() "Nocturne". Plain Node 8.
 */
const k = require('./draw.js');

const NIGHT = {
    comfort: { accent: [0.50, 0.60, 0.74] },
    sport: { accent: [0.86, 0.32, 0.16] },
    sportplus: { accent: [0.86, 0.18, 0.12] },
    eco: { accent: [0.26, 0.66, 0.56] },
};
const SOFT = [0.80, 0.82, 0.85, 1], LOW = [0.34, 0.37, 0.42, 1], AMBER = [0.95, 0.55, 0.14, 1], GEAR = [0.62, 0.65, 0.70, 1];

// the race palette at night strength
const QUIET = {};
Object.keys(k.RACE).forEach((n) => { QUIET[n] = k.RACE[n].map((x) => x * (n === 'top' || n === 'bottom' ? 1 : 0.62)); });

/* BMW's map: 16:9, as wide as the baked rev band, which moves under it. The columns beside it are centred on LX, RX. */
const MAP = { x: 560, y: 126, w: 800, h: 450 };
const LX = 300, RX = 1620, REV_Y = 600;

/* Where the speed, its unit, the gear, the time and the range stand: [x, the middle's y], and for the last two the side they start from. */
const PLAIN = { speed: [960, 322], unit: [960, 430], gear: [960, 548], time: [610, 548, 'left'], range: [1310, 548, 'right'] };
// beside the map the gear is in the speed's own face (xxl carries the gear's letters), as tall and on the same line, a step dimmer
const BESIDE = (y) => ({ speed: [LX, y], unit: [LX, y + 108], gear: [RX, y], gearFont: 'xxl', time: [RX - 14, y + 108, 'right'], range: [RX + 14, y + 108, 'left'] });

/* The quiet readings beside the map: caption, colour, and when the number takes a warning's colour (as the baked tiles do). */
const READ = {
    oil: ['OIL', 'c4', (s) => (s.oilC > 128 ? k.RED : null)], coolant: ['WATER', 'c1', (s) => (s.coolantC > 112 ? k.RED : null)],
    boost: ['BOOST', 'c3'], boostpk: ['PEAK BOOST', 'c3'], g: ['ACCEL G', 'c2', (s, d) => (d.g < -0.05 ? k.RED : null)], sprint: ['POWER HP', 'c5'], vmax: ['TOP SPEED', 'c3'],
};

/* A text layer has no alpha a channel could drive: labels that come and go together fade by their colour's alpha
 * (the display animates a text layer's u_color). a0: how visible they are made (0 | 1); add(label, colour); to(0 | 1, ms).
 * Labels that are never faded are never animated: their colour is all the display is told. */
function fades(e, a0) {
    const all = [];
    let a = a0;
    const at = (c, x) => [c[0], c[1], c[2], Math.round((c[3] === undefined ? 1 : c[3]) * x * 1e4) / 1e4];
    const put = (it, from, ms) => {
        it.style(at(it.col, a));
        if (ms <= 1 && !it.anim) return;
        it.anim = e.cr.animate(it.lab.ref, { property: 'uniform', name: 'u_color', keys: '0:' + at(it.col, from).join(',') + ' ' + ms + ':' + at(it.col, a).join(','), anim: it.anim });
    };
    return {
        at: function (col) { return at(col, a); },
        add: function (lab, col) {
            const it = { lab: lab, col: col.slice(), anim: 0, style: lab.color };
            all.push(it);
            lab.color = function (c) { it.col = c.slice(); put(it, a, 1); };
            return lab;
        },
        to: function (v, ms) { const from = a; if (v === a) return; a = v; all.forEach((it) => put(it, from, ms)); },
    };
}

function build(e) {
    const accent = e.channel(NIGHT.comfort.accent), revs = e.channel(0);
    const rp = k.revPoints(e);
    k.ground(e, accent, 'nocturne_ground');

    // Levels 0..2 are the three levels of detail; 3..5 the same three with BMW's map in the middle.
    const lv = k.levels(e), mine = [];
    let state = -1;
    // a part of ours: make(show, text, part) builds it; text(font, x, cy, w, o) is a label that fades with the part
    const part = (mask, make) => {
        const p = { mask: mask, f: null, gone: null };
        mine.push(p);
        lv.part(mask, (show) => {
            const f = p.f = fades(e, state < 0 ? 1 : 0);
            p.gone = null;
            const text = (font, x, cy, w, o) => { const col = o.color; o.color = f.at(col); return f.add(k.at(e, font, x, cy, w, o), col); };
            const update = make(show, text, p);
            f.to(1, 380);
            return update;
        });
    };
    // the speed, the gear, the time and the range, at P
    const core = (mask, P) => part(mask, (show, text) => {
        const speed = text('xxl', P.speed[0], P.speed[1], 520, { color: SOFT, text: '0', max: 3, dash: 2 });
        const unit = text('sm', P.unit[0], P.unit[1], 120, { color: LOW, text: 'mph', spacing: 2, max: 8 });
        const gear = text(P.gearFont || 'lg', P.gear[0], P.gear[1], P.gearFont ? 360 : 160, { color: GEAR, text: 'P', max: 2 });
        const time = text('sm', P.time[0], P.time[1], 160, { color: LOW, text: '', align: P.time[2], max: 6 });
        const range = text('sm', P.range[0], P.range[1], 200, { color: LOW, text: '', align: P.range[2], max: 9 });
        const tune = text('cap', P.time[0], P.time[1] + 28, 160, { color: LOW, text: '', align: P.time[2], spacing: 2, max: 5 });
        let low = -1;
        return (s, r) => {
            gear.set(r.text('gear'));
            speed.set(r.text('speed'));
            unit.set((k.cruiseText(s, r) || r.unit).toLowerCase());
            time.set(r.text('time'));
            tune.set(s.tune ? 'MAP ' + s.tune : '');
            range.set(r.range);
            const l = r.has('fuel') && s.fuel < 0.12 ? 1 : 0;
            if (l !== low) { low = l; range.color(l ? AMBER : LOW); }
        };
    });
    core('012', PLAIN);
    lv.part('0', (show) => { k.bar(e, { x: 610, y: 484, w: 700, h: 4, val: revs, accent: accent, track: 0.7, show: show, th: rp.th }); });
    lv.part('12', (show) => { k.revBand(e, 'nocturne_rev', revs, rp); });
    k.tiles(e, 'nocturne', lv, QUIET);

    // BMW's map: its frame in the mode's colour, the revs under it at its width
    part('345', (show, text, p) => {
        const frame = k.windowFrame(e, MAP, accent, 20);
        frame.to(1, state < 0 ? 1 : 380);
        p.gone = () => frame.to(0, 260);
    });
    lv.part('3', (show) => { k.bar(e, { x: MAP.x, y: REV_Y + 8, w: MAP.w, h: 4, val: revs, accent: accent, track: 0.7, show: show, th: rp.th }); });
    lv.part('45', (show) => { e.cr.set(k.revBand(e, 'nocturne_rev', revs, rp, { show: show }), { x: MAP.x, y: REV_Y }); });   // the band is as wide as the map
    core('3', BESIDE(330));
    core('45', BESIDE(222));
    // the readings the baked tiles hold beside the speed, here under the speed (left) and under the gear (right)
    const quiet = (mask, ys, left, right) => part(mask, (show, text) => {
        const made = [];
        [left, right].forEach((col, side) => col.forEach((what, i) => {
            const q = READ[what], x = side ? RX : LX;
            made.push({ what: what, warn: null,
                cap: text('cap', x, ys[i] - 41, 220, { color: QUIET[q[1]].concat(1), text: q[0], spacing: 2, max: 12 }),
                val: text('lg', x, ys[i], 300, { color: QUIET.white.concat(1), text: '', max: 8 }) });
        }));
        let tick = 0;
        return (s, r, d) => {
            if (tick++ % 2) return;
            made.forEach((m) => {
                m.val.set(k.print(m.what, s, r, d));
                if (m.what === 'sprint' || m.what === 'vmax') m.cap.set(k.print(m.what + '_t', s, r, d));
                const q = READ[m.what], w = q[2] && !k.lacks(m.what, s, d) ? q[2](s, d) : null;
                if (w !== m.warn) { m.warn = w; m.val.color((w || QUIET.white).concat(1)); }
            });
        };
    });
    quiet('4', [450, 566], ['oil', 'coolant'], ['boost', 'g']);
    quiet('5', [408, 500, 592], ['oil', 'coolant', 'sprint'], ['boost', 'vmax', 'g']);

    const setMode = k.modes(accent, null, NIGHT), der = k.derive();
    return function update(s) {
        const r = k.reads(s), d = der(s);
        revs.to(k.clamp01(s.rpm / 8000), 70);
        rp.set(s.mode);
        setMode(s.mode);
        const want = k.levelOf(s.mode) + (s.bmw && s.bmw.map ? 3 : 0);
        if (want !== state) {
            // what leaves fades its text out; its layers go with the level (kit.js levels())
            mine.forEach((p) => { if (p.f && p.mask.indexOf(String(want)) < 0) { p.f.to(0, 260); p.f = null; if (p.gone) p.gone(); } });
            lv.set(want);
            state = want;
        }
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Nocturne', map: MAP };
