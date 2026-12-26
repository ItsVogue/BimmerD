'use strict';
/**
 * page.js - Bimmer'D's own page on the centre display (a kit canvas screen, 1600 x 520).
 *
 * One job: pick a theme. Left, a large picture of the theme that is showing, its name and what the app is doing.
 * Right, every theme by name in two columns, Off (BMW's own cluster) first. A tap, or the controller pressed on a
 * name, saves the choice as the setting "look"; runner.js reads it at its next tick and the cluster changes.
 * Everything else (units, clock, start with the car, the start-up sweep and what of BMW's own to keep) is in the
 * kit's settings sheet, opened by the page's Settings (the kit draws the header: title, Settings, badges).
 *
 * Pictures: pv/ (tools/previews.py), one RGBA picture a theme at the size it has on the display (the kit shows its
 * 1600-wide canvas 1.164 times as large, and scales a picture to the nearest pixel: so 1164 wide for 1000). Only the
 * one showing is held: it is read when first drawn and handed to the kit as a pixel image (record.js setImage).
 *
 * Nothing here may throw: a page that cannot draw leaves the cluster running. Plain Node 8 (the car's 8.16.2).
 */
const path = require('path');
const G = require('./kit/gauges');
const rec = require('./kit/record');
const artpack = require('./artpack.js');

const W = 1600, H = 520;
const PIC = { x: 24, y: 56, w: 1000, h: 335 };          // the picture: 1920 x 644 at 0.52
const LIST = { x: 1048, y: 56, w: 528, gap: 8 };        // the names: two columns
const IMAGE = 0x42440001;           // our one image id ('BD' + 1): clear of the kit's own
const C = { bg: '#07080a', card: '#14161b', cardOn: '#16263c', line: '#ffffff14', text: '#ffffff', soft: '#d7dbe2', dim: '#8d95a3', on: '#3ddc84', accent: '#4aa3ff' };

let read = null, size = null, held = null;
/** Makes theme `id`'s picture the kit's image IMAGE. Returns { w, h } or null when there is none. */
function picture(id) {
    if (held === id) return size;
    held = id;
    try {
        if (!read) { read = artpack.open(path.join(__dirname, 'pv')); size = JSON.parse(read('index.json').toString('utf8')); }
        const px = read(id + '.rgba');
        if (px.length !== size.w * size.h * 4) throw new Error('size');
        rec.setImage(IMAGE, size.w, size.h, px);
        return size;
    } catch (e) { held = null; return null; }
}

/**
 * ctx: the kit's (ui, settings, canvas, loop, theme, spec, log).
 * o: { status(): one line, maps: { themeId: true } for the themes that keep BMW's map }.
 */
function Page(ctx, o) {
    this.ctx = ctx;
    this.o = o || {};
    this.loop = null;
    const item = (ctx.spec.settings || []).filter((s) => s.key === 'look')[0];
    this.themes = item ? item.options : [['off', 'Off']];       // [[id, name]], Off first
}

Page.prototype.start = function () {
    const ctx = this.ctx, draw = () => this.render();
    try {
        this.loop = ctx.loop('MAIN', 2, draw);
        const kick = () => { if (this.loop && this.loop.kick) this.loop.kick(); };
        if (ctx.settings.onChange) ctx.settings.onChange(kick);
        if (ctx.onLayout) ctx.onLayout(kick);
        this.kick = kick;
        // without the Store's renderer the page is a picture that takes no taps: the HMI's own two buttons step through the themes
        const step = (d) => () => {
            let i = 0;
            try { const look = ctx.settings.get('look'); this.themes.forEach((t, n) => { if (t[0] === look) i = n; }); } catch (e) { /* from Off */ }
            this.pick(this.themes[(i + d + this.themes.length) % this.themes.length][0]);
        };
        try { ctx.ui.onClick('BTN_PAGE', step(1)); ctx.ui.onClick('BTN_PREV', step(-1)); } catch (e) { ctx.log.warn('page: ' + (e && e.message || e)); }
        draw();
    } catch (e) { ctx.log.error('page: ' + (e && e.stack || e)); }
};

Page.prototype.pick = function (id) {
    try { if (this.ctx.settings.get('look') !== id) this.ctx.settings.set('look', id); } catch (e) { this.ctx.log.warn('page: ' + (e && e.message || e)); }
    if (this.kick) this.kick();
};

Page.prototype.render = function () {
    const ctx = this.ctx, cv = ctx.canvas(W, H);
    const bottom = G.pageBottom(cv);
    let look = 'off', status = '';
    try { look = ctx.settings.get('look') || 'off'; } catch (e) { /* as off */ }
    try { status = String(this.o.status ? this.o.status() : ''); } catch (e) { status = ''; }
    const on = look !== 'off';
    cv.clear(C.bg);
    cv.gradientRect(0, 0, W, bottom + 8, [[0, '#0d1017'], [0.6, C.bg], [1, C.bg]]);
    G.frame(cv, ctx.theme(), [], -1, [{ text: on ? 'ON THE CLUSTER' : 'CLUSTER OFF', color: on ? C.on : C.dim }]);

    // left: the theme that is showing, large
    const now = this.themes.filter((t) => t[0] === look)[0] || this.themes[0];
    cv.roundRect(PIC.x - 4, PIC.y - 4, PIC.w + 8, PIC.h + 8, 12, C.card);
    cv.roundRect(PIC.x, PIC.y, PIC.w, PIC.h, 9, '#000000');
    if (on && picture(look)) cv.image(IMAGE, PIC.x, PIC.y, PIC.w, PIC.h);
    else cv.text(on ? now[1] : "BMW's own cluster", PIC.x + PIC.w / 2, PIC.y + PIC.h / 2 + 8, 24, C.dim, { align: 'center', literal: true });
    cv.strokeRoundRect(PIC.x - 4, PIC.y - 4, PIC.w + 8, PIC.h + 8, 12, 1, C.line);
    const ty = PIC.y + PIC.h + 48;
    cv.text(on ? now[1] : 'Off', PIC.x, ty, 30, C.text, { font: 'bold', literal: true });
    if (on && this.o.maps && this.o.maps[look]) cv.text("can keep BMW's map (Settings)", PIC.x + PIC.w, ty - 4, 14, C.dim, { align: 'right', literal: true });
    // (cv.chrome: the kit runs the page itself and taps land on it)
    const hint = cv.chrome ? '' : 'Use Next theme and Previous theme below to change. ';
    wrap(cv, hint + (status || (on ? 'Running' : 'Off')), PIC.w, 16, 2).forEach((line, n) => cv.text(line, PIC.x, ty + 30 + n * 22, 16, C.dim, { literal: true }));

    // right: every theme by name
    const rows = Math.ceil(this.themes.length / 2);
    const bw = (LIST.w - LIST.gap) / 2, bh = Math.min(64, Math.floor((bottom - LIST.y - 8 - (rows - 1) * LIST.gap) / rows));
    this.themes.forEach((t, i) => {
        const id = t[0], sel = id === look;
        const x = LIST.x + Math.floor(i / rows) * (bw + LIST.gap), y = LIST.y - 4 + (i % rows) * (bh + LIST.gap);
        cv.roundRect(x, y, bw, bh, 10, sel ? C.cardOn : C.card);
        cv.strokeRoundRect(x, y, bw, bh, 10, sel ? 2 : 1, sel ? C.accent : C.line);
        cv.text(id === 'off' ? 'Off' : t[1], x + 18, y + bh / 2 + 7, 20, sel ? C.text : C.soft, { font: 'bold', literal: true });
        if (sel) cv.text('SHOWING', x + bw - 16, y + bh / 2 + 5, 12, C.on, { align: 'right', font: 'bold', spacing: 1.5, literal: true });
        else if (id === 'off') cv.text("BMW's own", x + bw - 16, y + bh / 2 + 5, 13, C.dim, { align: 'right', literal: true });
        cv.target(x, y, bw, bh, () => this.pick(id), 'look:' + id, 10);
    });

    return ctx.ui.image('MAIN_GFX', cv);
};

/** Breaks text into at most `max` lines no wider than w px at `size`; the last one ends in an ellipsis if cut. */
function wrap(cv, text, w, size, max) {
    const words = String(text).split(/\s+/), lines = [];
    let cur = '';
    words.forEach((word) => {
        const t = cur ? cur + ' ' + word : word;
        if (cv.textWidth(t, size, { literal: true }) <= w || !cur) cur = t;
        else { lines.push(cur); cur = word; }
    });
    if (cur) lines.push(cur);
    if (lines.length > max) { lines.length = max; lines[max - 1] = lines[max - 1].replace(/.{0,3}$/, '') + '...'; }
    return lines;
}

module.exports = Page;
