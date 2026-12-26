'use strict';
/**
 * Tourer: for long drives. Two flat rings at the sides (speed, revs) and a calm middle: the time, the
 * temperature outside, range, and the engine's temperatures on a glass card.
 * With BMW's map up (s.bmw.map) the middle is the map's: the tiles give way to one pane of readings under it,
 * the time and the mode's name to a line over it, and Sport Plus puts its revs and its 0-60 time in the rings.
 * Static art: tools/bake.py art() "Tourer". Plain Node 8.
 */
const k = require('./draw.js');

const WARM = {
    comfort: { accent: [0.96, 0.86, 0.68] },
    sport: { accent: [1.00, 0.42, 0.16] },
    sportplus: { accent: [1.00, 0.18, 0.10] },
    eco: { accent: [0.40, 0.86, 0.66] },
};
/* BMW's map between the rings (they reach x 584 and 1336), 16:9, where the tiles were; the pane of readings under it. */
const MAP = { x: 608, y: 126, w: 704, h: 396 };
const SILL = { x: 520, y: 542, w: 880, h: 98 };

/* The pane under the map: dark glass with a line in the mode's colour and dividers between u_div columns. */
const SILL_FS = k.COMMON + [
    'uniform vec3 u_accent;',
    'uniform float u_div;',
    'uniform float u_a;',
    'const float RAD=12.0;',
    'void main(){',
    '  vec2 p=v_uv*u_size;',
    '  vec2 q=abs(p-0.5*u_size)-(0.5*u_size-1.0)+RAD;',
    '  float d=length(max(q,0.0))+min(max(q.x,q.y),0.0)-RAD;',
    '  float v=p.y/u_size.y;',
    '  vec3 c=mix(vec3(0.040,0.046,0.058),vec3(0.018,0.021,0.027),v)+u_accent*0.020*(1.0-v);',
    '  float cw=u_size.x/u_div,fx=p.x/cw;',
    '  float fade=smoothstep(0.10,0.30,v)*(1.0-smoothstep(0.70,0.90,v));',
    '  c+=vec3(0.13,0.14,0.16)*fade*cov(abs(fract(fx+0.5)-0.5)*cw-0.5)*step(0.5,fx)*step(fx,u_div-0.5);',
    '  c=mix(c,u_accent*0.80,cov(abs(d+1.2)-0.8));',
    '  gl_FragColor=vec4(dither(c),0.94*cov(d)*u_a);',
    '}',
].join('\n');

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

/* What the pane shows: its caption, its colour in the race palette, and when its number turns to a warning's colour. */
const READ = {
    outside: ['OUTSIDE', 'c1'], range: ['RANGE', 'c1'], coolant: ['WATER', 'c1', (s) => (s.coolantC > 112 ? k.RED : null)],
    fuel: ['FUEL', 'c2', (s) => (s.fuel < 0.12 ? k.AMBER : null)], oil: ['OIL', 'c4', (s) => (s.oilC > 128 ? k.RED : null)],
    boost: ['BOOST', 'c3'], boostpk: ['PEAK', 'c3'], g: ['ACCEL G', 'c2', (s, d) => (d.g < -0.05 ? k.RED : null)], gpk: ['PEAK G', 'c2'],
};
const BAR = { boost: (s) => k.clamp01(s.boostBar / 1.4), fuel: (s) => k.clamp01(s.fuel), g: (s, d) => k.clamp01(Math.abs(d.g) / 0.8) };

function build(e) {
    const L = { x: 350, y: 360 }, R = { x: 1570, y: 360 };
    const accent = e.channel(WARM.comfort.accent), speed = e.channel(0), revs = e.channel(0);
    const rp = k.revPoints(e);
    k.ground(e, accent, 'tourer_ground');
    const ring = { R: 198, hw: 9, a0: -140, sweep: 280, accent: accent, look: [0.9, 9, 0.8, 0.6] };
    k.arc(e, Object.assign({ cx: L.x, cy: L.y, val: speed }, ring));
    k.arc(e, Object.assign({ cx: R.x, cy: R.y, val: revs, th: rp.th }, ring));
    const scale = k.ink(e, 'tourer_mph', { cx: L.x, cy: L.y, a0: -140, sweep: 280, val: speed });
    k.ink(e, 'tourer_tach', { cx: R.x, cy: R.y, a0: -140, sweep: 280, val: revs, red: 7000 / 8000, redR: 165 });
    const num = k.at(e, 'out_l', L.x, L.y - 6, 230, { color: k.WHITE, text: '0', max: 3 });
    const unit = k.at(e, 'cap', L.x, L.y + 62, 120, { color: k.DIM, text: 'MPH', spacing: 2, max: 5 });
    const gear = k.at(e, 'out_l', R.x, R.y - 6, 230, { color: k.WHITE, text: 'P', max: 2 });
    k.at(e, 'cap', R.x, R.y + 62, 160, { color: k.DIM, text: 'X1000 RPM', spacing: 2, max: 9 });

    // Levels 0..2 are the three levels of detail; 3..5 the same three with BMW's map in the middle.
    const lv = k.levels(e), mine = [];
    let state = -1, modeNow = 'comfort';
    // a part of ours: build(show, text) makes it; text(font, x, cy, w, o) is a label that fades with the part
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
    // the time and the drive mode's name: in the middle, or as a line over the map
    const head = (mask, timeAt, modeAt) => part(mask, (show, text) => {
        const time = text(timeAt[0], timeAt[1], timeAt[2], 260, { color: k.WHITE, text: '', max: 5, align: timeAt[3] });
        const mode = text('cap', modeAt[0], modeAt[1], 300, { color: WARM[modeNow].accent.concat(1), text: k.MODES[modeNow].name, spacing: 6, max: 10, align: modeAt[2] });
        let shown = modeNow;
        return (s, r) => {
            time.set(r.text('time'));
            if (modeNow !== shown) { shown = modeNow; mode.set(k.MODES[shown].name); mode.color(WARM[shown].accent.concat(1)); }
        };
    });
    head('012', ['out_lg', 960, 208, 'center'], [960, 262, 'center']);
    head('345', ['out_md', MAP.x + 2, MAP.y - 30, 'left'], [MAP.x + MAP.w - 2, MAP.y - 30, 'right']);
    k.tiles(e, 'tourer', lv, k.RACE);

    // BMW's map: its frame in the mode's colour, and under it one pane with the level's readings
    part('345', (show, text, p) => {
        const frame = k.windowFrame(e, MAP, accent, 20);
        frame.to(1, state < 0 ? 1 : 380);
        p.gone = () => frame.to(0, 260);
    });
    const sill = (mask, font, whats, more) => part(mask, (show, text) => {
        const n = whats.length, cw = SILL.w / n;
        const pane = e.effect({ x: SILL.x, y: SILL.y, w: SILL.w, h: SILL.h, z: 1, fs: SILL_FS, uniforms: { u_div: n } });
        accent.link(pane, 'u_accent'); show.link(pane, 'u_a');
        const cols = whats.map((what, i) => {
            const x0 = SILL.x + i * cw, q = READ[what], col = k.RACE[q[1]];
            const c = { what: what, warn: null, bar: null,
                cap: text('cap', x0 + 15, SILL.y + 16, cw - 20, { color: col.concat(1), text: q[0], spacing: 2, align: 'left', max: 12 }),
                val: text(font, x0 + cw / 2, SILL.y + (font === 'out_lg' ? 56 : 52), cw - 8, { color: k.WHITE, text: '', max: 8 }) };
            if (BAR[what]) {
                c.bar = e.channel(0); c.col = e.channel(col);
                k.bar(e, { x: Math.round(x0 + 15), y: SILL.y + 85, w: Math.round(cw - 30), h: 6, val: c.bar, accent: c.col, z: 3, show: show });
            }
            return c;
        });
        const extra = more ? more(text) : null;
        let tick = 0;
        return (s, r, d) => {
            cols.forEach((c) => {
                const miss = k.lacks(c.what, s, d), q = READ[c.what], w = !miss && q[2] ? q[2](s, d) : null;
                if (c.bar) { c.bar.to(miss ? 0 : BAR[c.what](s, d), 120); if (q[2]) c.col.to(w || k.RACE[q[1]], 200); }
                if (tick % 2) return;
                const unit = /^boost/.test(c.what) && n > 4;       // narrow columns: the unit goes up into the caption
                c.val.set(unit ? k.print(c.what, s, r, d).replace(/ \w+$/, '') : k.print(c.what, s, r, d));
                if (unit) c.cap.set(q[0] + (r.psi ? ' PSI' : ' BAR'));
                if (w !== c.warn) { c.warn = w; c.val.color((w || k.WHITE).slice(0, 3).concat(1)); }
            });
            if (extra && !(tick % 2)) extra(s, r, d);
            tick++;
        };
    });
    sill('3', 'out_lg', ['outside', 'range', 'fuel', 'coolant']);
    sill('4', 'out_md', ['boost', 'g', 'oil', 'coolant', 'fuel', 'range']);
    // Sport Plus: its revs as a number in the rev ring, its 0-60 time in the speed ring
    sill('5', 'out_md', ['boost', 'boostpk', 'g', 'gpk', 'oil', 'coolant', 'fuel'], (text) => {
        const rpm = text('out_md', R.x, R.y + 112, 150, { color: k.WHITE, text: '', max: 4 });
        const run = text('cap', L.x, L.y + 96, 150, { color: k.RACE.c5.concat(1), text: '0-60 MPH', spacing: 2, max: 12 });
        const took = text('out_md', L.x, L.y + 128, 150, { color: k.WHITE, text: '', max: 4 });
        return (s, r, d) => { rpm.set(k.print('rpm', s, r, d)); run.set(k.print('sprint_t', s, r, d)); took.set(k.print('sprint', s, r, d)); };
    });

    const setMode = k.modes(accent, null, WARM), der = k.derive();
    let units = 'us';
    return function update(s) {
        const r = k.reads(s), d = der(s);
        if ((r.us ? 'us' : 'metric') !== units) { units = r.us ? 'us' : 'metric'; e.cr.bind(scale, 'u_tex', e.face(r.us ? 'tourer_mph' : 'tourer_kmh')); }
        speed.to(k.clamp01(r.speed / r.top), 70);
        revs.to(k.clamp01(s.rpm / 8000), 70);
        rp.set(s.mode);
        num.set(r.text('speed')); unit.set(r.unit.toUpperCase()); gear.set(r.text('gear'));
        setMode(s.mode);
        if (WARM[s.mode]) modeNow = s.mode;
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

module.exports = { build: build, name: 'Tourer', map: MAP };
