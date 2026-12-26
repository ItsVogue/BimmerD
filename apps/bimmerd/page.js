'use strict';
/**
 * page.js - Bimmer'D's own page on the centre display (a kit canvas screen, 1600 x 520).
 *
 * One job: pick a theme. Fifteen cells, five across: Off (BMW's own cluster), the thirteen themes each with its
 * picture, and a status cell. A tap, or the controller pressed on a cell, saves the choice as the setting "look";
 * runner.js reads it at its next tick and the cluster changes. Everything else (units, clock, start with the car,
 * the start-up sweep and what of BMW's own to keep) is in the kit's settings sheet, opened by the page's Settings (the kit draws the header: title, Settings, badges).
 *
 * Pictures: previews.js (tools/previews.py), one small RGBA picture a theme, inflated when first drawn and handed
 * to the kit as a pixel image (record.js setImage). Drawn at its own size: the kit scales to the nearest pixel.
 *
 * Nothing here may throw: a page that cannot draw leaves the cluster running. Plain Node 8 (the car's 8.16.2).
 */
const zlib = require('zlib');
const G = require('./kit/gauges');
const rec = require('./kit/record');

const W = 1600, H = 520;
const COLS = 5, CW = 296, GAP = 16, X0 = (W - COLS * CW - (COLS - 1) * GAP) / 2, Y0 = 54;
const PAD = 4, FOOT = 38, ROW_GAP = 12;
const BASE = 0x42440000;            // our image ids ('BD' + n): clear of the kit's own
const C = { bg: '#07080a', card: '#14161b', cardOn: '#1b2230', line: '#ffffff14', text: '#ffffff', dim: '#8d95a3', on: '#3ddc84', accent: '#4aa3ff', warn: '#ffb020' };
// the three themes that can keep BMW's map in a window (they export `map`)
const MAP_NOTE = 'BMW map';

let pictures = null;
const cache = Object.create(null);
let next = 0;
/** { id, w, h } of a theme's picture, or null. */
function picture(id) {
    if (cache[id] !== undefined) return cache[id];
    let out = null;
    try {
        if (!pictures) pictures = require('./previews.js');
        const z = pictures.z[id];
        if (z) {
            const px = zlib.inflateSync(Buffer.from(z, 'base64'));
            if (px.length === pictures.w * pictures.h * 4) {
                out = { id: BASE + next++, w: pictures.w, h: pictures.h };
                rec.setImage(out.id, out.w, out.h, px);
            }
        }
    } catch (e) { out = null; }
    cache[id] = out;
    return out;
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

    // the cells fill the page's height: three rows
    const rows = Math.ceil((this.themes.length + 1) / COLS);
    const ch = Math.min(150, Math.floor((bottom - Y0 - 6 - (rows - 1) * ROW_GAP) / rows));
    const ih = ch - FOOT - PAD, iw = CW - 2 * PAD;
    const cell = (i) => ({ x: X0 + (i % COLS) * (CW + GAP), y: Y0 + Math.floor(i / COLS) * (ch + ROW_GAP) });

    this.themes.forEach((t, i) => {
        const id = t[0], sel = id === look, p = cell(i);
        cv.roundRect(p.x, p.y, CW, ch, 12, sel ? C.cardOn : C.card);
        cv.roundRect(p.x + PAD, p.y + PAD, iw, ih, 9, '#000000');
        const pic = id !== 'off' && picture(id);
        if (pic) {
            // at its own size, centred: never stretched
            const w = Math.min(iw, pic.w), h = Math.min(ih, pic.h);
            cv.image(pic.id, p.x + PAD + Math.round((iw - w) / 2), p.y + PAD + Math.round((ih - h) / 2), w, h);
        } else {
            cv.text(id === 'off' ? "BMW's own cluster" : t[1], p.x + CW / 2, p.y + PAD + ih / 2 + 6, 17, C.dim, { align: 'center', literal: true });
        }
        const ty = p.y + ch - 13;
        cv.text(id === 'off' ? 'Off' : t[1], p.x + 14, ty, 18, sel ? C.text : '#d7dbe2', { font: 'bold', literal: true });
        if (sel) cv.text('SHOWING', p.x + CW - 14, ty - 1, 12, C.on, { align: 'right', font: 'bold', spacing: 1.5, literal: true });
        else if (this.o.maps && this.o.maps[id]) cv.text(MAP_NOTE, p.x + CW - 14, ty - 1, 12, C.dim, { align: 'right', literal: true });
        cv.strokeRoundRect(p.x, p.y, CW, ch, 12, sel ? 2 : 1, sel ? C.accent : C.line);
        cv.target(p.x, p.y, CW, ch, () => this.pick(id), 'look:' + id, 12);
    });

    // the last cell: what the app is doing, and where the rest of the settings are
    const s = cell(this.themes.length);
    cv.roundRect(s.x, s.y, CW, ch, 12, '#0d0f13');
    cv.strokeRoundRect(s.x, s.y, CW, ch, 12, 1, C.line);
    cv.text('STATUS', s.x + 16, s.y + 28, 12, C.dim, { font: 'bold', spacing: 1.5, literal: true });
    wrap(cv, status || (on ? 'Running' : 'Off'), CW - 32, 16, 2).forEach((line, n) => cv.text(line, s.x + 16, s.y + 54 + n * 22, 16, C.text, { literal: true }));
    cv.text('Units, clock, start-up and BMW map:', s.x + 16, s.y + ch - 34, 13, C.dim, { literal: true });
    cv.text('open Settings', s.x + 16, s.y + ch - 14, 13, C.accent, { font: 'bold', literal: true });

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
