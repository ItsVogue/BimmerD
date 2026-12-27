'use strict';
/**
 * The small engine under every theme: it owns the connection to cluster-render and gives a theme
 * three things the picture's quality rests on.
 *
 *   Channel   a number (or colour) the DISPLAY animates. The app says "go to 3200 rpm over 70 ms" a
 *             few times a second; the cluster's own renderer moves the needle every frame in between
 *             (PROTOCOL.md "Animations", "Shared values"). Nothing is sent per frame, and every shader
 *             that follows the channel moves together.
 *   Label     a line of text the display lays out from a font atlas sent once (PROTOCOL.md "Text").
 *             A new string is a message of a few dozen bytes, never pixels.
 *   art       fonts and dial faces baked on a PC by tools/bake.py, uploaded once as one-byte assets.
 *
 * Plain Node 8 (the head unit's 8.16.2): no optional chaining, no ??, no dependencies but vendor/.
 */
const fs = require('fs');
const path = require('path');
const { ClusterRender } = require('./cluster_render_client.js');

const ASSETS = path.join(__dirname, '..', 'assets');

function Channel(engine, width, v0) {
    this.e = engine;
    this.width = width;
    this.from = v0.slice();
    this.goal = v0.slice();
    this.t0 = 0;
    this.dur = 0;
    this.ref = 0;          // the shared value, where the service has them
    this.anim = 0;
    this.links = [];       // { layer, name, anim }: the uniforms that follow
}
/** Where the display has the value now, as far as the app can tell. */
Channel.prototype.now = function () {
    if (!this.dur) return this.goal.slice();
    const k = Math.min(1, (Date.now() - this.t0) / this.dur);
    return this.from.map((a, i) => a + (this.goal[i] - a) * k);
};
Channel.prototype.link = function (layer, name) {
    const cr = this.e.cr;
    if (this.ref) cr.link(layer, name, this.ref);
    else cr.uniform(layer, name, this.goal);
    this.links.push({ layer: layer, name: name, anim: 0 });
};
/** Run from a to b over ms, whatever the value was. */
Channel.prototype.run = function (a, b, ms) {
    this.goal = [a]; this.dur = 0;
    this.to(b, ms);
};
/** Move to v over ms, from wherever the value is now. */
Channel.prototype.to = function (v, ms) {
    v = [].concat(v);
    if (v.every((x, i) => Math.abs(x - this.goal[i]) < 1e-5)) return;
    const cr = this.e.cr, cur = this.now();
    this.from = cur; this.goal = v; this.t0 = Date.now(); this.dur = Math.max(1, ms | 0);
    const r = (x) => Math.round(x * 1e5) / 1e5;
    const keys = '0:' + cur.map(r).join(',') + ' ' + this.dur + ':' + v.map(r).join(',');
    // a two-wide uniform cannot be animated (the service takes 1, 3 or 4 values): it is set
    if (!this.ref && this.width === 2) { this.dur = 0; this.links.forEach((l) => cr.uniform(l.layer, l.name, v)); return; }
    if (this.ref) this.anim = cr.animate(this.ref, { property: 'value', keys: keys, anim: this.anim });
    else this.links.forEach((l) => { l.anim = cr.animate(l.layer, { property: 'uniform', name: l.name, keys: keys, anim: l.anim }); });
};

/** read(name) gives one baked file's bytes; left out, they come from the assets folder (the car reads its data pack). */
function Engine(app, socketPath, log, read) {
    this.read = read || function (name) { return fs.readFileSync(path.join(ASSETS, name)); };
    this.cr = new ClusterRender(app, socketPath);
    this.log = log || function () {};
    this.target = 'panel';
    this.art = JSON.parse(this.read('assets.json').toString('utf8'));
    this.fonts = {};
    this.cache = {};       // baked art already uploaded, by name
    this.made = { layers: [], values: [], fonts: [], assets: [] };
    this.bytes = 0;        // uncompressed asset bytes uploaded for this theme
    this.channels = [];
    this.gen = 0;          // goes up at every clear(): a timer from an earlier theme sees it is stale
    this.cr.on('refused', (op, ref, reason) => this.log('cluster-render refused ' + op + ' (ref ' + ref + '): ' + reason));
}

/** Calls build(engine) once the service has said what it can do, then connects for good. */
Engine.prototype.start = function (build) {
    let built = false;
    this.cr.on('ready', () => {
        if (built) return;      // after a reconnect the client makes everything again by itself
        built = true;
        this.log('cluster-render ' + (this.cr.backend || '?') + ': text ' + (this.cr.texts ? 'yes' : 'NO') + ', shared values ' + (this.cr.values ? 'yes' : 'no (per-layer animations)'));
        build(this);
    });
    this.cr.connect();
};

/** Opens (r = {x, y, w, h}) or closes (r = null) one window through every layer of ours, so BMW's own picture
 *  shows there. id 0..7. False when the service cannot cut windows (older than 0.8.19): the caller steps aside. */
Engine.prototype.cutout = function (id, r) {
    if (!this.cuts) this.cuts = {};
    const key = r ? [r.x, r.y, r.w, r.h].join(',') : '';
    if ((this.cuts[id] || '') === key) return !!this.cr.cuts;
    this.cuts[id] = key;
    this.cr.cutout(this.target, r, id);
    return !!this.cr.cuts;
};

/** Asks the service for its status text (BMW's slot table is in it); fn(text) gets each answer. */
Engine.prototype.status = function (fn) {
    if (!this.statusFn) { const self = this; this.cr.on('status', function (text) { try { self.statusFn(String(text || '')); } catch (err) { self.log('status: ' + (err && err.message)); } }); }
    this.statusFn = fn;
    if (this.cr.ready) this.cr.status();
};

Engine.prototype.channel = function (v0) {
    const v = [].concat(v0);
    const c = new Channel(this, v.length, v);
    this.channels.push(c);
    if (this.cr.values && v.length !== 2) { c.ref = this.cr.value({ target: this.target, type: v.length === 1 ? 'float' : 'vec' + v.length, v: v }); this.made.values.push(c.ref); }
    return c;
};

/** A one-byte asset from assets/: a dial face, sampled bilinear. */
Engine.prototype.face = function (name) {
    if (this.cache['f:' + name]) return this.cache['f:' + name];
    const a = this.art.faces[name];
    if (!a) throw new Error('no baked ink "' + name + '" (run tools/bake.py)');
    const ref = this.cr.asset({ target: this.target, format: 'r8', w: a.w, h: a.h, sampling: 'bilinear' });
    this.cr.pixels(ref, null, this.read(a.file));
    this.made.assets.push(ref); this.bytes += a.w * a.h;
    return (this.cache['f:' + name] = ref);
};

/** A colour picture from assets/ (static art baked by tools/bake.py), sampled bilinear. */
Engine.prototype.picture = function (name) {
    if (this.cache['p:' + name]) return this.cache['p:' + name];
    const a = this.art.pictures[name];
    if (!a) throw new Error('no baked picture "' + name + '" (run tools/bake.py)');
    const r8 = a.format === 'r8';
    const ref = this.cr.asset({ target: this.target, format: r8 ? 'r8' : 'rgba8', w: a.w, h: a.h, sampling: a.sampling || 'bilinear' });
    this.cr.pixels(ref, null, this.read(a.file));
    this.made.assets.push(ref); this.bytes += a.w * a.h * (r8 ? 1 : 4);
    return (this.cache['p:' + name] = ref);
};

/** Takes a picture out of the display's memory again (a detail level's own art, once the level is left). */
Engine.prototype.release = function (name) {
    const ref = this.cache['p:' + name], a = this.art.pictures[name];
    if (!ref) return;
    this.cr.drop(ref);
    delete this.cache['p:' + name];
    this.made.assets = this.made.assets.filter((r) => r !== ref);
    this.bytes -= a.w * a.h * (a.format === 'r8' ? 1 : 4);
};

Engine.prototype.font = function (name) {
    if (!this.fonts[name]) {
        const a = this.art.fonts[name];
        if (!a) throw new Error('no baked font "' + name + '" (run tools/bake.py)');
        // the vertical middle of the digits (or capitals), from the line's top: what a readout is centred by
        const g = / (?:48|72):(-?\d+),(-?\d+),(-?\d+),(-?\d+),(-?\d+),(-?\d+),/.exec(' ' + a.glyphs);
        this.fonts[name] = { line: a.line, mid: g ? +g[6] + g[4] / 2 : a.line / 2, ref: this.cr.font({ target: this.target, w: a.w, h: a.h, line: a.line, glyphs: a.glyphs,
            pixels: this.read(a.file) }) };
        this.made.fonts.push(this.fonts[name].ref); this.bytes += a.w * a.h;
    }
    return this.fonts[name];
};

/** An effect layer: opts x, y, w, h, z, fs, uniforms { name: number | [numbers] }. Gets u_size by itself. */
Engine.prototype.effect = function (opts) {
    const ref = this.cr.effect({ target: this.target, x: opts.x, y: opts.y, w: opts.w, h: opts.h, z: opts.z || 0, fs: opts.fs, blend: opts.blend || 'alpha' });
    this.cr.uniform(ref, 'u_size', [opts.w, opts.h]);
    Object.keys(opts.uniforms || {}).forEach((k) => this.cr.uniform(ref, k, [].concat(opts.uniforms[k])));
    this.made.layers.push(ref);
    if (this.hidden) this.cr.set(ref, { visible: 0 });
    return ref;
};

/** A line of text at the font's own size (each texel a pixel): opts x, y (the line's top), w, font, align, color, spacing, z. */
Engine.prototype.label = function (opts) {
    const f = this.font(opts.font), cr = this.cr;
    const ref = cr.text({ target: this.target, x: opts.x, y: opts.y, w: opts.w, h: f.line, z: opts.z === undefined ? 10 : opts.z, font: f.ref,
        max: opts.max || 16, align: opts.align || 'center', spacing: opts.spacing || 0, color: opts.color || [1, 1, 1, 1], text: opts.text || '' });
    let last = opts.text || '';
    this.made.layers.push(ref);
    if (this.hidden) cr.set(ref, { visible: 0 });
    return {
        ref: ref,
        set: function (s) { s = String(s); if (s !== last) { last = s; cr.setText(ref, s); } },
        color: function (c) { cr.textStyle(ref, { color: c }); },
    };
};

/** A small picture the app rewrites as it runs (a trace's history): w x h RGBA, filtered. put(buffer) sends it whole. */
Engine.prototype.live = function (w, h) {
    const cr = this.cr, buf = Buffer.alloc(w * h * 4);
    const ref = cr.asset({ target: this.target, format: 'rgba8', w: w, h: h, sampling: 'bilinear' });
    cr.pixels(ref, null, buf);
    this.made.assets.push(ref); this.bytes += w * h * 4;
    return { ref: ref, put: function (b) { cr.pixels(ref, null, b); } };
};

/** Runs fn and returns what it made, so that much can be taken down again with dropGroup (a detail level). */
Engine.prototype.group = function (fn) {
    const m = this.made, a = m.layers.length, b = m.values.length;
    fn();
    return { layers: m.layers.slice(a), values: m.values.slice(b) };
};
Engine.prototype.dropGroup = function (g) {
    const m = this.made, cr = this.cr, gone = {};
    g.layers.concat(g.values).forEach((ref) => { gone[ref] = 1; cr.drop(ref); });
    m.layers = m.layers.filter((r) => !gone[r]);
    m.values = m.values.filter((r) => !gone[r]);
    this.channels = this.channels.filter((c) => !(c.ref && gone[c.ref]));
    this.channels.forEach((c) => { c.links = c.links.filter((l) => !gone[l.layer]); });
};

/** Ends every move that is over: the value is set and the animation stopped. A finished animation holds its last key
 *  and plays again whenever the display service publishes the scene again, so a steady needle would jump. */
Engine.prototype.settle = function () {
    const cr = this.cr, now = Date.now();
    this.channels.forEach((c) => {
        if (!c.dur || now - c.t0 < c.dur + 120) return;
        c.dur = 0;
        if (c.ref) { if (c.anim) { cr.setValue(c.ref, c.goal); cr.stop(c.ref, c.anim); c.anim = 0; } }
        else c.links.forEach((l) => { if (l.anim) { cr.uniform(l.layer, l.name, c.goal); cr.stop(l.layer, l.anim); l.anim = 0; } });
    });
};

/** Hides (or shows again) every layer of the theme, and those made while hidden: BMW's own content has the cluster. */
Engine.prototype.hide = function (on) {
    this.hidden = !!on;
    this.made.layers.forEach((ref) => this.cr.set(ref, { visible: on ? 0 : 1 }));
};

/** Takes down everything a theme made, so the next can be built on the same connection. */
Engine.prototype.clear = function () {
    const m = this.made, cr = this.cr;
    m.layers.concat(m.values, m.fonts, m.assets).forEach((ref) => cr.drop(ref));
    this.made = { layers: [], values: [], fonts: [], assets: [] };
    this.fonts = {}; this.cache = {}; this.bytes = 0; this.channels = []; this.gen++; this.hidden = false;
};

/** What the theme built costs, against cluster-render's limits for one client (PROTOCOL.md "Limits"). */
Engine.prototype.cost = function () {
    const m = this.made, mb = this.bytes * 2 / 1048576;      // uncompressed assets count twice
    const over = [];
    if (m.layers.length > 64) over.push('layers');
    if (m.fonts.length + m.assets.length > 16) over.push('assets');
    if (m.fonts.length > 8) over.push('fonts');
    if (m.values.length > 32) over.push('values');
    if (mb > 16) over.push('pixel memory');
    return m.layers.length + ' layers, ' + (m.fonts.length + m.assets.length) + ' assets (' + m.fonts.length + ' fonts), ' + m.values.length + ' values, ' +
        mb.toFixed(1) + ' MB of 16' + (over.length ? '  OVER THE LIMIT: ' + over.join(', ') : '');
};

module.exports = { Engine: Engine };
