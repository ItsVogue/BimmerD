'use strict';
/**
 * Retro: a digital dash of the 1980s done properly. One phosphor colour, a rev bar that rises to the
 * right, seven-segment numbers with their unlit segments just visible.
 * With BMW's map up (s.bmw.map) the dash parts round it: a shorter rev bar, the speed, the gear and the fuel in a
 * panel at its left, every row of readings in a panel at its right, and the shift lights where they were.
 * Static art: tools/bake.py art() "Retro". Plain Node 8.
 */
const k = require('./draw.js');

const PHOSPHOR = {
    comfort: { accent: [1.00, 0.66, 0.16] },
    sport: { accent: [1.00, 0.32, 0.12] },
    sportplus: { accent: [1.00, 0.16, 0.10] },
    eco: { accent: [0.36, 1.00, 0.48] },
};
/* BMW's map, 16:9, inside the dash's own border (y 137..595) and left of the readings' column and the shift lights (x 1419 on). */
const MAP = { x: 590, y: 152, w: 760, h: 428 };
/* With the map up the right-hand panel holds every row: where the three engine rows and the level's own rows stand (y), by level. */
const ROWS = [{ base: [190, 260, 330], own: [400, 470, 540] }, { base: [186, 252, 318], own: [384, 450, 516] }, { base: [176, 224, 272], own: [320, 368, 416, 464, 512] }];

/* The dash's border as the baked frame draws it (two rounded lines), without the frame's dividers and its rev scale,
 * which the map would cut through; a rule under the short rev bar instead. The layer lies where the baked frame does. */
const BORDER_FS = k.COMMON + [
    'uniform vec3 u_col;',
    'uniform float u_a;',
    'float rr(vec2 p,vec2 h,float r){vec2 q=abs(p-0.5*u_size)-h+r;return length(max(q,0.0))+min(max(q.x,q.y),0.0)-r;}',
    'void main(){',
    '  vec2 p=v_uv*u_size;',
    '  float a=cov(abs(rr(p,0.5*u_size-1.0,22.0)+1.0)-1.0);',
    '  a=max(a,cov(abs(rr(p,0.5*u_size-9.0,15.0)+0.5)-0.5));',
    '  a=max(a,cov(abs(p.y-126.5)-0.5)*step(40.0,p.x)*step(p.x,462.0));',
    '  gl_FragColor=vec4(u_col,0.42*a*u_a);',
    '}',
].join('\n');

function build(e) {
    const accent = e.channel(PHOSPHOR.comfort.accent), revs = e.channel(0), fuel = e.channel(0), shift = e.channel(0), fuelShow = e.channel(1);
    const rp = k.revPoints(e);
    let now = PHOSPHOR.comfort.accent;
    k.ground(e, accent, 'retro_ground');

    // Levels 0..2 are the three levels of detail; 3..5 the same three with BMW's map in the middle.
    const lv = k.levels(e);
    let state = -1, beside = false, vis = 1, pending = 0;

    /* Text. Every label is in a group: the dash's own (it stays), or that of the level part that made it. A text layer
     * has no alpha a channel could drive, so the labels fade by their colour's alpha (the display animates a text
     * layer's u_color): all of them out, then, moved to where the other layout has them, in again. */
    const groups = [];
    const group = (mask) => { const g = { mask: mask, items: [], gone: null }; groups.push(g); return g; };
    const base = group(null);
    let into = base;
    const tone = (it, a) => [now[0], now[1], now[2], Math.round((it.faint ? 0.09 : 1) * (it.only === undefined || it.only === beside ? a : 0) * 1e4) / 1e4];
    const paint = (g, from, to, ms) => g.items.forEach((it) => {
        it.style(tone(it, to));
        if (ms <= 1 && !it.anim) return;        // never faded: its colour is all there is to say
        it.anim = e.cr.animate(it.lab.ref, { property: 'uniform', name: 'u_color', keys: '0:' + tone(it, from).join(',') + ' ' + ms + ':' + tone(it, to).join(','), anim: it.anim });
    });
    // o.only: true, a label of the map's layout alone; false, of the plain one alone. o.to(level): where the map's layout has it, [x, cy].
    const text = (font, x, cy, w, o, faint) => {
        const it = { faint: !!faint, only: o.only, anim: 0, font: font, w: w, align: o.align || 'center', at: [x, cy], to: o.to || null };
        o.color = tone(it, vis);
        it.lab = k.at(e, font, x, cy, w, o);
        it.style = it.lab.color;
        into.items.push(it);
        return it.lab;
    };
    const row = (x, y, name, to) => {
        const label = text('orb_sm', x, y, 200, { text: name, spacing: 2, align: 'left', max: 10, to: to && ((n) => [1420, to(n)]) });
        text('seg_md', x + 350, y, 130, { text: '8888', align: 'right', max: 5, to: to && ((n) => [1770, to(n)]) }, true);
        return { label: label, value: text('seg_md', x + 350, y, 130, { text: '0', align: 'right', max: 5, to: to && ((n) => [1770, to(n)]) }) };
    };
    // a level part of ours: its labels are a group, and what else it shows goes when gone() is called
    const part = (mask, make) => lv.part(mask, (show) => {
        const g = into = group(mask);
        const update = make(show, g);
        into = base;
        return update;
    });

    // the plain dash: the baked frame and the rev bar across it
    part('012', (show, g) => {
        const a = e.channel(0), frame = k.tint(e, 'retro_frame', 90, 128, 1, now, 0);
        accent.link(frame, 'u_col'); a.link(frame, 'u_a');
        a.to(0.42, state < 0 ? 1 : 380);
        g.gone = () => a.to(0, 260);
        k.bar(e, { x: 170, y: 172, w: 1580, h: 122, val: revs, accent: accent, segs: 52, gap: 6, rise: 1, track: 0.55, th: rp.th, show: show });
    });
    // round the map: the border alone, the map's frame, a shorter rev bar with its scale
    part('345', (show, g) => {
        const border = e.effect({ x: 90, y: 128, w: 1740, h: 476, z: 1, fs: BORDER_FS });
        accent.link(border, 'u_col'); show.link(border, 'u_a');
        const frame = k.windowFrame(e, MAP, accent, 20);
        frame.to(1, state < 0 ? 1 : 380);
        g.gone = () => frame.to(0, 260);
        k.bar(e, { x: 136, y: 162, w: 400, h: 64, val: revs, accent: accent, segs: 26, gap: 4, rise: 1, track: 0.55, th: rp.th, show: show });
        for (let i = 0; i <= 8; i += 2) text('orb_sm', 136 + i * 50, 241, 40, { text: String(i), max: 1 });
    });

    text('seg_xl', 870, 440, 300, { text: '888', align: 'right', max: 3, to: () => [450, 338] }, true);
    // the speed has dashes of its own for a missing reading (kit.js at()), which stay where they are made: one speed for each layout
    const speeds = [text('seg_xl', 870, 440, 300, { text: '0', align: 'right', max: 3, dash: 2, only: false }),
        text('seg_xl', 450, 338, 300, { text: '0', align: 'right', max: 3, dash: 2, only: true })];
    const unit = text('orb_sm', 884, 484, 80, { text: 'MPH', align: 'left', max: 4, to: () => [464, 382] });
    const gear = text('orb_xl', 330, 440, 240, { text: 'P', max: 2, to: () => [236, 462] });
    text('orb_sm', 330, 508, 120, { text: 'GEAR', spacing: 4, max: 4, to: () => [236, 524] });
    const oil = row(1000, 384, 'OIL F', (n) => ROWS[n].base[0]), cool = row(1000, 440, 'H2O F', (n) => ROWS[n].base[1]), bst = row(1000, 496, 'BOOST PSI', (n) => ROWS[n].base[2]);
    text('orb_sm', 130, 560, 80, { text: 'FUEL', spacing: 2, align: 'left', max: 5 });
    const tank = k.bar(e, { x: 210, y: 552, w: 300, h: 16, val: fuel, accent: accent, segs: 12, gap: 4, warn: 0.12, track: 0.55, show: fuelShow });
    const range = text('orb_sm', 530, 560, 160, { text: '', align: 'left', max: 10, to: () => [424, 560] });
    const mode = text('orb_sm', 1370, 560, 400, { text: 'COMFORT', spacing: 4, align: 'right', max: 18, to: () => [552, 462] });

    // the right-hand column: the journey in comfort, the run in sport, more of it in sport plus
    const column = (mask, ys, rows) => part(mask, () => {
        const made = rows.map((q, i) => ({ q: q, row: row(1420, ys[i], q[0](true, { us: true, f: true, psi: true })) }));
        return (s, r, d) => made.forEach((m) => { m.row.label.set(m.q[0](r.us, r)); m.row.value.set(m.q[1](s, r, d)); });
    });
    const f1 = (x) => x.toFixed(1), f2 = (x) => x.toFixed(2);
    const Q = {
        time: [() => 'TIME', (s, r) => r.text('time')],
        out: [(us, r) => (r.f ? 'OUTSIDE F' : 'OUTSIDE C'), (s, r) => (r.has('outsideC') ? Math.round(r.f ? s.outsideC * 9 / 5 + 32 : s.outsideC) : '--')],
        range: [(us) => (us ? 'RANGE MI' : 'RANGE KM'), (s, r) => (r.has('rangeKm') ? parseInt(r.range, 10) : '--')],
        g: [() => 'ACCEL G', (s, r, d) => (k.lacks('g', s, d) ? '-.--' : f2(Math.abs(d.g)))],
        pk: [(us, r) => (r.psi ? 'PEAK PSI' : 'PEAK BAR'), (s, r, d) => (k.lacks('boostpk', s, d) ? (r.psi ? '--.-' : '-.--') : r.psi ? f1(d.boostPk * 14.5038) : f2(d.boostPk))],
        sprint: [(us) => (us ? '0-60 S' : '0-100 S'), (s, r, d) => (d.running ? f1(d.live) : d.sprint === null ? '-.-' : f1(d.sprint))],
        rpm: [() => 'MAX RPM', (s, r, d) => (k.lacks('rpmpk', s, d) ? '----' : Math.round(d.rpmPk / 10) * 10)],
        vmax: [(us) => (us ? 'MAX MPH' : 'MAX KM/H'), (s, r, d) => (k.lacks('vmax', s, d) ? '--' : Math.round(r.us ? d.vmax * 0.621371 : d.vmax))],
    };
    const OWN = [[Q.time, Q.out, Q.range], [Q.g, Q.pk, Q.sprint], [Q.g, Q.pk, Q.sprint, Q.rpm, Q.vmax]];
    column('0', [384, 440, 496], OWN[0]);
    column('1', [384, 440, 496], OWN[1]);
    column('2', [362, 406, 450, 494, 538], OWN[2]);
    OWN.forEach((rows, n) => column(String(n + 3), ROWS[n].own, rows));
    lv.part('1245', (show) => { k.lamps(e, 'retro_leds', shift, show); });

    /* The dash's own labels and its fuel bar where the layout of level n (3..5: round the map) has them. */
    const arrange = (n) => {
        beside = n > 2;
        base.items.forEach((it) => {
            if (!it.to) return;
            const p = beside ? it.to(n - 3) : it.at;
            e.cr.set(it.lab.ref, { x: Math.round(it.align === 'left' ? p[0] : it.align === 'right' ? p[0] - it.w : p[0] - it.w / 2), y: Math.round(p[1] - e.font(it.font).mid) });
        });
        e.cr.set(tank, { w: beside ? 200 : 300 });
        e.cr.uniform(tank, 'u_size', [beside ? 200 : 300, 16]);
        e.cr.uniform(tank, 'u_seg', [beside ? 8 : 12, 0, 4, 2]);
    };
    /* To level n. Between the plain dash and the one round the map, and between that one's levels, everything fades
     * out, moves, and fades in again; between the plain levels nothing of the dash's own moves. */
    const go = (n) => {
        const first = state < 0, through = !first && (n > 2 || state > 2);
        for (let i = groups.length - 1; i > 0; i--) {
            const g = groups[i];
            if (g.mask.indexOf(String(n)) >= 0) continue;
            if (through) paint(g, vis, 0, 180);
            if (g.gone) g.gone();
            groups.splice(i, 1);
        }
        if (through) {
            groups.forEach((g) => paint(g, vis, 0, 180));
            vis = 0; fuelShow.to(0, 180); pending = Date.now() + 200;
        }
        state = n;
        if (first && n > 2) arrange(n);
        lv.set(n);
        if (first && n > 2) groups.forEach((g) => paint(g, vis, vis, 1));
    };

    let last = null;
    const der = k.derive();
    const setMode = (m) => {
        if (m === last || !PHOSPHOR[m]) return;
        now = PHOSPHOR[m].accent;
        accent.to(now, last === null ? 1 : 600);
        last = m;
        groups.forEach((g) => paint(g, vis, vis, 1));
    };
    let named = '';
    return function update(s) {
        const r = k.reads(s), d = der(s);
        revs.to(k.clamp01(s.rpm / 8000), 70);
        rp.set(s.mode);
        shift.to(rp.lamp(s.rpm), 70);
        fuel.to(k.clamp01(s.fuel), 800);
        gear.set(r.text('gear'));
        setMode(s.mode);
        const name = k.MODES[s.mode] ? k.MODES[s.mode].name + (s.tune ? '  MAP ' + s.tune : '') : named;
        if (name !== named) { named = name; mode.set(name); }
        const want = k.levelOf(s.mode) + (s.bmw && s.bmw.map ? 3 : 0);
        if (want !== state) go(want);
        if (pending && Date.now() >= pending) {
            pending = 0;
            arrange(state);
            vis = 1; fuelShow.to(1, 260);
            groups.forEach((g) => paint(g, 0, 1, 260));
        }
        lv.update(s, r, d);
        speeds.forEach((l) => l.set(r.text('speed'))); unit.set(r.us ? 'MPH' : 'KM/H');
        oil.label.set(r.f ? 'OIL F' : 'OIL C'); cool.label.set(r.f ? 'H2O F' : 'H2O C'); bst.label.set(r.psi ? 'BOOST PSI' : 'BOOST BAR');
        // a missing reading: dashes, not 0
        oil.value.set(r.has('oilC') ? Math.round(r.f ? s.oilC * 9 / 5 + 32 : s.oilC) : '--');
        cool.value.set(r.has('coolantC') ? Math.round(r.f ? s.coolantC * 9 / 5 + 32 : s.coolantC) : '--');
        bst.value.set(!r.has('boostBar') ? (r.psi ? '--.-' : '-.--') : r.psi ? (Math.max(0, s.boostBar) * 14.5038).toFixed(1) : Math.max(0, s.boostBar).toFixed(2));
        range.set(r.range.toUpperCase());
    };
}

module.exports = { build: build, name: 'Retro', map: MAP };
