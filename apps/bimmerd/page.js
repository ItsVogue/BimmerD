'use strict';
/**
 * page.js - Bimmer'D's own page on the centre display (a kit canvas screen, 1600 x 520).
 *
 * One job: pick a theme. Left, a large picture of a theme, its name and what the app is doing. Right, every theme by
 * name in two columns, Off (BMW's own cluster) first. Two steps, so looking through the list sends the cluster
 * nothing: a tap, or the controller pressed on a name, only brings its picture up here (a preview); the same again,
 * or "Show on cluster" under the picture, saves it as the setting "look", which runner.js reads at its next tick.
 * Everything else (units, clock, start with the car, the start-up sweep and what of BMW's own to keep) is in the
 * kit's settings sheet, opened by the page's Settings (the kit draws the header: title, Settings, badges).
 *
 * Pictures: pv/ (tools/previews.py), one RGBA picture a theme at the size it has on the display (the kit shows its
 * 1600-wide canvas 1.164 times as large, and scales a picture to the nearest pixel: so 1094 wide for 940). Only the
 * one showing is held: it is read when first drawn and handed to the kit as a pixel image (record.js setImage).
 *
 * Nothing here may throw: a page that cannot draw leaves the cluster running. Plain Node 8 (the car's 8.16.2).
 */
const path = require('path');
const G = require('./kit/gauges');
const rec = require('./kit/record');
const artpack = require('./artpack.js');

const W = 1600, H = 520;
const PIC = { x: 24, y: 56, w: 940, h: 315 };           // the picture: 1920 x 644 at 0.49
const LIST = { x: 988, y: 56, w: 588, gap: 8 };        // the names: two columns
const IMAGE = 0x42440001;           // our one image id ('BD' + 1): clear of the kit's own
const C = { bg: '#07080a', card: '#14161b', cardOn: '#16263c', line: '#ffffff14', text: '#ffffff', soft: '#d7dbe2', dim: '#8d95a3', on: '#3ddc84', accent: '#4aa3ff', warn: '#ffb020' };

let read = null, size = null, held = null;
const none = {};            // themes whose picture could not be read: not tried again at every frame
/** Makes theme `id`'s picture the kit's image IMAGE. Returns { w, h } or null when there is none. */
function picture(id) {
    if (held === id) return size;
    if (none[id] || none['*']) return null;
    held = id;
    try {
        if (!read) { read = artpack.open(path.join(__dirname, 'pv')); size = JSON.parse(read('index.json').toString('utf8')); }
        const px = read(id + '.rgba');
        if (px.length !== size.w * size.h * 4) throw new Error('size');
        rec.setImage(IMAGE, size.w, size.h, px);
        return size;
    } catch (e) { held = null; none[read ? id : '*'] = true; return null; }
}

/**
 * ctx: the kit's (ui, settings, canvas, loop, theme, spec, log).
 * o: { status(): one line, maps: { themeId: true } for the themes that keep BMW's map }.
 */
function Page(ctx, o) {
    this.ctx = ctx;
    this.o = o || {};
    this.loop = null;
    this.preview = null;       // the theme looked at but not sent to the cluster yet (its id), or null
    this.ver = 0; this.drawn = '';     // a frame is drawn only when what it shows has changed
    const item = (ctx.spec.settings || []).filter((s) => s.key === 'look')[0];
    this.themes = item ? item.options : [['off', 'Off']];       // [[id, name]], Off first
}

Page.prototype.start = function () {
    const ctx = this.ctx, draw = () => this.render();
    try {
        this.loop = ctx.loop('MAIN', 2, draw);
        const kick = () => { this.ver++; if (this.loop && this.loop.kick) this.loop.kick(); };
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
        // the page closed: a preview left behind would make the next single press switch the cluster
        try { if (ctx.ui.onVisible) ctx.ui.onVisible((name, on) => { if (name === 'MAIN') { if (!on) this.preview = null; this.ver++; } }); } catch (e) { /* no such event here */ }
        try { if (ctx.onPanic) ctx.onPanic(kick); } catch (e) { /* older kit */ }
    } catch (e) { ctx.log.error('page: ' + (e && e.stack || e)); }
};

/** A name pressed: the first time its picture only, the second time (or for the one already showing) the cluster. */
Page.prototype.press = function (id) {
    let look = 'off';
    try { look = this.ctx.settings.get('look') || 'off'; } catch (e) { /* as off */ }
    if (id === look) this.preview = null;
    else if (this.preview === id) { this.pick(id); return; }
    else this.preview = id;
    if (this.kick) this.kick();
};

Page.prototype.pick = function (id) {
    this.preview = null;
    try { if (this.ctx.settings.get('look') !== id) this.ctx.settings.set('look', id, 'user'); } catch (e) { this.ctx.log.warn('page: ' + (e && e.message || e)); }
    if (this.kick) this.kick();
};

Page.prototype.render = function () {
    const ctx = this.ctx;
    let look = 'off', status = '';
    try { look = ctx.settings.get('look') || 'off'; } catch (e) { /* as off */ }
    if (!this.themes.some((t) => t[0] === look)) look = 'off';       // a theme saved by another version that is not here
    try { status = String(this.o.status ? this.o.status() : ''); } catch (e) { status = ''; }
    // nothing shown has changed: no frame (the kit sends its last one again by itself). The kit calls this as fast as
    // the display draws, on the thread that also feeds the cluster twenty times a second.
    const key = [this.ver, look, this.preview, status].join('|');
    if (key === this.drawn) return undefined;
    this.drawn = key;
    const cv = ctx.canvas(W, H);
    const bottom = G.pageBottom(cv);
    if (this.preview === look) this.preview = null;
    const view = this.preview || look, pre = this.preview !== null, on = view !== 'off';
    cv.clear(C.bg);
    cv.gradientRect(0, 0, W, bottom + 8, [[0, '#0d1017'], [0.6, C.bg], [1, C.bg]]);
    G.frame(cv, ctx.theme(), ['Themes'], 0, []);       // the kit adds Settings as the header's last tab, right of this one

    // left: the theme looked at (the one on the cluster, or the preview), large
    const now = this.themes.filter((t) => t[0] === view)[0] || this.themes[0];
    cv.roundRect(PIC.x - 4, PIC.y - 4, PIC.w + 8, PIC.h + 8, 12, C.card);
    cv.roundRect(PIC.x, PIC.y, PIC.w, PIC.h, 9, '#000000');
    if (on && picture(view)) cv.image(IMAGE, PIC.x, PIC.y, PIC.w, PIC.h);
    else cv.text(on ? now[1] : "BMW's own cluster", PIC.x + PIC.w / 2, PIC.y + PIC.h / 2 + 8, 24, C.dim, { align: 'center', literal: true });
    cv.strokeRoundRect(PIC.x - 4, PIC.y - 4, PIC.w + 8, PIC.h + 8, 12, pre ? 2 : 1, pre ? C.warn : C.line);
    const ty = PIC.y + PIC.h + 48;
    cv.text(on ? now[1] : 'Off', PIC.x, ty, 30, C.text, { font: 'bold', literal: true });
    const nameW = cv.textWidth(on ? now[1] : 'Off', 30, { font: 'bold', literal: true });
    cv.text(pre ? 'PREVIEW' : look === 'off' ? 'CLUSTER OFF' : 'ON THE CLUSTER', PIC.x + nameW + 18, ty - 3, 14, pre ? C.warn : look === 'off' ? C.dim : C.on, { font: 'bold', spacing: 1.5, literal: true });
    // (cv.own: the kit runs the page itself and taps land on it)
    const hint = cv.own ? '' : 'Use Next theme and Previous theme below to change. ';
    const say = pre ? 'Not on the instrument cluster yet. Press ' + (on ? now[1] : 'Off') + ' again, or Show on cluster, to switch.'
        : hint + (status || (on ? 'Running' : 'Off')) + (on && this.o.maps && this.o.maps[view] ? " Can keep BMW's map (Settings)." : '');
    wrap(cv, say, PIC.w - (pre ? 300 : 0), 16, 2).forEach((line, n) => cv.text(line, PIC.x, ty + 30 + n * 22, 16, C.dim, { literal: true }));

    // right: every theme by name
    const rows = Math.ceil(this.themes.length / 2);
    const bw = (LIST.w - LIST.gap) / 2, bh = Math.min(72, Math.floor((bottom - LIST.y - 8 - (rows - 1) * LIST.gap) / rows));
    this.themes.forEach((t, i) => {
        const id = t[0], sel = id === look, pv = id === this.preview;
        const x = LIST.x + Math.floor(i / rows) * (bw + LIST.gap), y = LIST.y - 4 + (i % rows) * (bh + LIST.gap);
        cv.roundRect(x, y, bw, bh, 10, sel ? C.cardOn : C.card);
        cv.strokeRoundRect(x, y, bw, bh, 10, sel || pv ? 2 : 1, pv ? C.warn : sel ? C.accent : C.line);
        cv.text(id === 'off' ? 'Off' : t[1], x + 18, y + bh / 2 + 8, 24, sel || pv ? C.text : C.soft, { font: 'bold', literal: true });
        if (pv) cv.text('PRESS AGAIN', x + bw - 16, y + bh / 2 + 5, 12, C.warn, { align: 'right', font: 'bold', spacing: 1.5, literal: true });
        else if (sel) cv.text('SHOWING', x + bw - 16, y + bh / 2 + 5, 12, C.on, { align: 'right', font: 'bold', spacing: 1.5, literal: true });
        else if (id === 'off') cv.text("BMW's own", x + bw - 16, y + bh / 2 + 5, 13, C.dim, { align: 'right', literal: true });
        cv.target(x, y, bw, bh, () => this.press(id), 'look:' + id, 10);
    });
    // the second step, as a button of its own under the picture (after the names, so the controller reaches it last)
    if (pre) {
        const bx = PIC.x + PIC.w - 280, by = ty - 6, id = this.preview;
        cv.roundRect(bx, by, 280, 52, 10, '#3a2a08');
        cv.strokeRoundRect(bx, by, 280, 52, 10, 2, C.warn);
        cv.text(id === 'off' ? 'Switch cluster off' : 'Show on cluster', bx + 140, by + 34, 20, C.text, { align: 'center', font: 'bold', literal: true });
        cv.target(bx, by, 280, 52, () => this.pick(id), 'send', 10);
    }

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
