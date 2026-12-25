'use strict';
/**
 * Retro: a digital dash of the 1980s done properly. One phosphor colour, a rev bar that rises to the
 * right, seven-segment numbers with their unlit segments just visible.
 * Static art: tools/bake.py art() "Retro". Plain Node 8.
 */
const k = require('./draw.js');

const PHOSPHOR = {
    comfort: { accent: [1.00, 0.66, 0.16] },
    sport: { accent: [1.00, 0.32, 0.12] },
    sportplus: { accent: [1.00, 0.16, 0.10] },
    eco: { accent: [0.36, 1.00, 0.48] },
};

function build(e) {
    const accent = e.channel(PHOSPHOR.comfort.accent), revs = e.channel(0), fuel = e.channel(0), shift = e.channel(0);
    const rp = k.revPoints(e);
    let now = PHOSPHOR.comfort.accent;
    k.ground(e, accent, 'retro_ground');
    const frame = k.tint(e, 'retro_frame', 90, 128, 1, now, 0.42);
    accent.link(frame, 'u_col');
    k.bar(e, { x: 170, y: 172, w: 1580, h: 122, val: revs, accent: accent, segs: 52, gap: 6, rise: 1, track: 0.55, th: rp.th });

    let lit = [], dim = [];
    const text = (font, x, cy, w, o, faint) => { o.color = now.concat(faint ? 0.09 : 1); const l = k.at(e, font, x, cy, w, o); (faint ? dim : lit).push(l); return l; };
    const row = (x, y, name) => {
        const label = text('orb_sm', x, y, 200, { text: name, spacing: 2, align: 'left', max: 10 });
        text('seg_md', x + 350, y, 130, { text: '8888', align: 'right', max: 5 }, true);
        return { label: label, value: text('seg_md', x + 350, y, 130, { text: '0', align: 'right', max: 5 }) };
    };
    text('seg_xl', 870, 440, 300, { text: '888', align: 'right', max: 3 }, true);
    const speed = text('seg_xl', 870, 440, 300, { text: '0', align: 'right', max: 3 });
    const unit = text('orb_sm', 884, 484, 80, { text: 'MPH', align: 'left', max: 4 });
    const gear = text('orb_xl', 330, 440, 240, { text: 'P', max: 2 });
    text('orb_sm', 330, 508, 120, { text: 'GEAR', spacing: 4, max: 4 });
    const oil = row(1000, 384, 'OIL F'), cool = row(1000, 440, 'H2O F'), bst = row(1000, 496, 'BOOST PSI');
    text('orb_sm', 130, 560, 80, { text: 'FUEL', spacing: 2, align: 'left', max: 5 });
    k.bar(e, { x: 210, y: 552, w: 300, h: 16, val: fuel, accent: accent, segs: 12, gap: 4, warn: 0.12, track: 0.55 });
    const range = text('orb_sm', 530, 560, 160, { text: '', align: 'left', max: 10 });
    const mode = text('orb_sm', 1370, 560, 240, { text: 'COMFORT', spacing: 4, align: 'right', max: 10 });

    // the right-hand column: the journey in comfort, the run in sport, more of it in sport plus
    const lv = k.levels(e), base = { lit: lit, dim: dim };
    const column = (mask, ys, rows) => lv.part(mask, () => {
        const mine = { lit: [], dim: [] };
        lit = mine.lit; dim = mine.dim;
        const made = rows.map((q, i) => ({ q: q, row: row(1420, ys[i], q[0](true)) }));
        lit = base.lit; dim = base.dim;
        column.live = mine;
        return (s, r, d) => made.forEach((m) => { m.row.label.set(m.q[0](r.us)); m.row.value.set(m.q[1](s, r, d)); });
    });
    const f1 = (x) => x.toFixed(1), f2 = (x) => x.toFixed(2);
    const Q = {
        time: [() => 'TIME', (s) => s.time || '0'],
        out: [(us) => (us ? 'OUTSIDE F' : 'OUTSIDE C'), (s, r) => Math.round(r.us ? s.outsideC * 9 / 5 + 32 : s.outsideC)],
        range: [(us) => (us ? 'RANGE MI' : 'RANGE KM'), (s, r) => parseInt(r.range, 10)],
        g: [() => 'ACCEL G', (s, r, d) => f2(Math.abs(d.g))],
        pk: [(us) => (us ? 'PEAK PSI' : 'PEAK BAR'), (s, r, d) => (r.us ? f1(d.boostPk * 14.5038) : f2(d.boostPk))],
        sprint: [(us) => (us ? '0-60 S' : '0-100 S'), (s, r, d) => (d.running ? f1(d.live) : d.sprint === null ? '-.-' : f1(d.sprint))],
        rpm: [() => 'MAX RPM', (s, r, d) => Math.round(d.rpmPk / 10) * 10],
        vmax: [(us) => (us ? 'MAX MPH' : 'MAX KM/H'), (s, r, d) => Math.round(r.us ? d.vmax * 0.621371 : d.vmax)],
    };
    column('0', [384, 440, 496], [Q.time, Q.out, Q.range]);
    column('1', [384, 440, 496], [Q.g, Q.pk, Q.sprint]);
    column('2', [362, 406, 450, 494, 538], [Q.g, Q.pk, Q.sprint, Q.rpm, Q.vmax]);
    lv.part('12', (show) => { k.lamps(e, 'retro_leds', shift, show); });

    let last = null;
    const der = k.derive();
    const setMode = (m) => {
        if (m === last || !PHOSPHOR[m]) return;
        now = PHOSPHOR[m].accent;
        accent.to(now, last === null ? 1 : 600);
        last = m;
        const all = column.live ? [base, column.live] : [base];
        all.forEach((g) => { g.lit.forEach((l) => l.color(now.concat(1))); g.dim.forEach((l) => l.color(now.concat(0.09))); });
        mode.set(k.MODES[m].name);
    };
    return function update(s) {
        const r = k.reads(s), d = der(s);
        revs.to(k.clamp01(s.rpm / 8000), 70);
        rp.set(s.mode);
        shift.to(rp.lamp(s.rpm), 70);
        fuel.to(k.clamp01(s.fuel), 800);
        gear.set(s.gear);
        setMode(s.mode);
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, d);
        speed.set(Math.round(r.speed)); unit.set(r.us ? 'MPH' : 'KM/H');
        oil.label.set(r.us ? 'OIL F' : 'OIL C'); cool.label.set(r.us ? 'H2O F' : 'H2O C'); bst.label.set(r.us ? 'BOOST PSI' : 'BOOST BAR');
        oil.value.set(Math.round(r.us ? s.oilC * 9 / 5 + 32 : s.oilC));
        cool.value.set(Math.round(r.us ? s.coolantC * 9 / 5 + 32 : s.coolantC));
        bst.value.set(r.us ? (Math.max(0, s.boostBar) * 14.5038).toFixed(1) : Math.max(0, s.boostBar).toFixed(2));
        range.set(r.range.toUpperCase());
    };
}

module.exports = { build: build, name: 'Retro' };
