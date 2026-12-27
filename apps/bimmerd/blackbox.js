'use strict';
/**
 * blackbox.js - the app's own short record of what happened on the cluster, kept across starts, and the report made
 * from it (Settings > Report: main.js shows it as QR codes a phone camera reads as they are).
 *
 * It records what the app already says in its log about the cluster (runner.js: a theme up or down, the cluster going
 * away, a lock, a refusal, the panel's state), one line each, with the car's state at that moment added to the lines
 * that matter. The kit's log has the same lines among thousands of others and is cut when it grows; this file holds
 * only these, so the drive where something went wrong is still there days later.
 *
 *   const box = new BlackBox({ dir, version, snap: () => 'sportplus 82km/h 5400rpm', now });
 *   const log2 = box.tee(log);      // a log that also records; give it to the App
 *   box.add('I', 'text');           // a line of one's own
 *   box.counts()   -> { up, lost, locked, refused, errors }       (since the file began)
 *   box.headline() -> 'No trouble recorded' | '1 cluster restart, 2 refusals'
 *   box.report(status) -> the text for the codes: totals, the themes with trouble, the trouble, the last lines
 *
 * A line: "<ISO time, seconds>Z <I|W|E> <text>[ | <snap>]". Storage: one append per line and lines are rare; more than
 * BURST lines in BURST_MS are counted, not written, so a fault that repeats cannot wear the head unit's flash. Past
 * MAX_BYTES the file is cut to its last KEEP_BYTES. Nothing here throws. Plain Node 8.
 */
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 96 * 1024, KEEP_BYTES = 48 * 1024, LINE_MAX = 220, BURST = 30, BURST_MS = 60000;
const KINDS = [
    ['lost', /^the cluster went away with theme (\w+) up/],
    ['locked', /^theme (\w+) locked/],
    ['refused', /refused an? \w+ of theme (\w+)|layer \S+ of theme (\w+) in error/],
    ['up', /^theme (\w+) up/],
];
/** Which of the counted things a line's text is, and the theme it names: { kind, theme } or null. */
function kindOf(text) {
    for (let i = 0; i < KINDS.length; i++) {
        const m = KINDS[i][1].exec(text);
        if (m) return { kind: KINDS[i][0], theme: m[1] || m[2] || '' };
    }
    return null;
}
/** A stored line taken apart: { at (the time as written), day, time, lvl, text } or null. */
function parse(line) {
    const m = /^((\d{4})-(\d\d-\d\d)T(\d\d:\d\d:\d\d)Z) ([IWE]) (.*)$/.exec(line);
    return m ? { at: m[1], day: m[3], time: m[4], lvl: m[5], text: m[6] } : null;
}
const one = (s) => String(s === undefined || s === null ? '' : s).split('\n')[0].replace(/\s+/g, ' ').trim()
    .replace(/\b[A-HJ-NPR-Z0-9]{17}\b/g, '<VIN>');          // a VIN is not needed to read a record
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

function BlackBox(o) {
    o = o || {};
    this.file = o.dir ? path.join(o.dir, 'blackbox.log') : null;
    this.version = o.version || '';
    this.snap = o.snap || null;
    this.now = o.now || Date.now;
    this.win = { at: 0, n: 0, dropped: 0 };
    this.lines = [];                 // the record: what the file holds (it is small), oldest first
    this.bytes = 0;
    try {
        if (this.file) {
            this.lines = fs.readFileSync(this.file, 'utf8').split('\n').filter((l) => parse(l) !== null);
            this.bytes = this.lines.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0);
        }
    } catch (e) { /* no record yet */ }
    this._count();
}
BlackBox.prototype._count = function () {
    const c = { up: 0, lost: 0, locked: 0, refused: 0, errors: 0 }, per = {};
    this.lines.forEach((l) => {
        const p = parse(l);
        if (!p) return;
        if (p.lvl === 'E') c.errors++;
        const k = kindOf(p.text.split(' | ')[0]);
        if (!k) return;
        c[k.kind]++;
        if (k.theme) { const t = per[k.theme] || (per[k.theme] = { up: 0, lost: 0, locked: 0, refused: 0 }); t[k.kind]++; }
    });
    this.c = c; this.per = per;
};
BlackBox.prototype._write = function (line) {
    this.lines.push(line);
    this.bytes += Buffer.byteLength(line) + 1;
    if (!this.file) return;
    try {
        if (this.bytes > MAX_BYTES) {
            // the newest KEEP_BYTES of whole lines, written beside the file and moved over it: a cut never leaves half a file
            let n = 0, from = this.lines.length;
            while (from > 0 && n + Buffer.byteLength(this.lines[from - 1]) + 1 <= KEEP_BYTES) { from--; n += Buffer.byteLength(this.lines[from]) + 1; }
            this.lines = this.lines.slice(from); this.bytes = n;
            fs.writeFileSync(this.file + '.tmp', this.lines.join('\n') + '\n');
            fs.renameSync(this.file + '.tmp', this.file);
            this._count();
        } else fs.appendFileSync(this.file, line + '\n');
    } catch (e) { /* kept in memory for this run */ }
};
/** One line into the record. lvl: 'I', 'W' or 'E'. */
BlackBox.prototype.add = function (lvl, text) {
    try {
        const now = this.now();
        if (now - this.win.at >= BURST_MS) {
            const d = this.win.dropped;
            this.win = { at: now, n: 0, dropped: 0 };
            if (d) this._line(now, 'W', '(' + plural(d, 'line') + ' not recorded: too many in a minute)', false);
        }
        if (this.win.n >= BURST) { this.win.dropped++; return; }
        this.win.n++;
        this._line(now, lvl === 'W' || lvl === 'E' ? lvl : 'I', one(text), true);
    } catch (e) { /* never in the app's way */ }
};
BlackBox.prototype._line = function (now, lvl, text, snap) {
    let line = text.slice(0, LINE_MAX);
    const k = kindOf(text);
    // the car's state on the lines that matter: trouble, and a theme going up or coming down
    if (snap && this.snap && (lvl !== 'I' || k || /^theme \w+ down/.test(text))) {
        let s = '';
        try { s = one(this.snap()); } catch (e) { s = ''; }
        if (s) line += ' | ' + s.slice(0, 80);
    }
    if (lvl === 'E') this.c.errors++;
    if (k) {
        this.c[k.kind]++;
        if (k.theme) { const t = this.per[k.theme] || (this.per[k.theme] = { up: 0, lost: 0, locked: 0, refused: 0 }); t[k.kind]++; }
    }
    this._write(new Date(now).toISOString().slice(0, 19) + 'Z ' + lvl + ' ' + line);
};
/** A log like `log` whose info, warn and error lines are also recorded. */
BlackBox.prototype.tee = function (log) {
    const self = this, out = Object.create(log);
    [['info', 'I'], ['warn', 'W'], ['error', 'E']].forEach((p) => {
        out[p[0]] = function () {
            self.add(p[1], arguments[0]);
            return typeof log[p[0]] === 'function' ? log[p[0]].apply(log, arguments) : undefined;
        };
    });
    return out;
};
BlackBox.prototype.counts = function () { return { up: this.c.up, lost: this.c.lost, locked: this.c.locked, refused: this.c.refused, errors: this.c.errors }; };
/** The record in a few words, for the Settings row. */
BlackBox.prototype.headline = function () {
    const c = this.c, parts = [];
    if (c.lost) parts.push(plural(c.lost, 'cluster restart'));
    if (c.refused) parts.push(plural(c.refused, 'refusal'));
    if (c.locked) parts.push(plural(c.locked, 'lock'));
    if (!parts.length && c.errors) parts.push(plural(c.errors, 'error'));
    return parts.length ? parts.join(', ') : 'No trouble recorded';
};
/**
 * The report made short for a link (car/report.js): the totals, the themes with trouble and as much of the trouble,
 * newest first, as fits. fits(text) says whether a text still fits; the answer always does (or is '').
 */
BlackBox.prototype.brief = function (status, fits) {
    try {
        const c = this.c, all = this.lines.map(parse).filter((p) => p), out = [];
        const add = (l) => { if (fits(out.concat([l]).join('\n'))) { out.push(l); return true; } return false; };
        if (!add('Bimmer\'D ' + this.version + (all.length ? ', since ' + all[0].day + ' ' + all[0].time + ' UTC' : ''))) return '';
        add('up ' + c.up + ', restarts ' + c.lost + ', refusals ' + c.refused + ', locks ' + c.locked + ', errors ' + c.errors);
        if (status) add('now: ' + one(status).slice(0, 80));
        Object.keys(this.per).filter((t) => this.per[t].lost || this.per[t].refused || this.per[t].locked)
            .forEach((t) => { const p = this.per[t]; add(t + ': up ' + p.up + ', restarts ' + p.lost + ', refusals ' + p.refused + ', locks ' + p.locked); });
        // the trouble, each line without its long cost list; the last theme up when there is no trouble at all
        const short = (p) => p.day + ' ' + p.time + ' ' + p.lvl + ' ' + p.text.replace(/ \(\d+ layers[^)]*\)/, '').replace(/: \d+ layers.*? \| /, ' | ').slice(0, 130);
        const trouble = all.filter((p) => p.lvl !== 'I').reverse();
        for (let i = 0; i < trouble.length && i < 8; i++) if (!add(short(trouble[i]))) break;
        if (!trouble.length) { const ups = all.filter((p) => /^theme \w+ up/.test(p.text)); if (ups.length) add(short(ups[ups.length - 1])); }
        return out.join('\n');
    } catch (e) { return ''; }
};
/** The report: totals, the themes that had trouble, the trouble (newest first), then the last lines (newest first). */
BlackBox.prototype.report = function (status) {
    try {
        const c = this.c, all = this.lines.map(parse).filter((p) => p), out = [];
        const show = (p) => p.day + ' ' + p.time + (p.lvl === 'I' ? ' ' : ' ' + p.lvl + ' ') + p.text;
        out.push('Bimmer\'D ' + this.version + ' report. Times are UTC as the car has them.');
        if (status) out.push('Now: ' + one(status).slice(0, 120));
        out.push(all.length ? 'Since ' + all[0].day + ' ' + all[0].time + ': themes up ' + c.up + ', cluster restarts ' + c.lost + ', refusals ' + c.refused +
            ', locks ' + c.locked + ', errors ' + c.errors : 'Nothing recorded yet.');
        const bad = Object.keys(this.per).filter((t) => this.per[t].lost || this.per[t].refused || this.per[t].locked);
        bad.forEach((t) => { const p = this.per[t]; out.push(t + ': up ' + p.up + ', restarts ' + p.lost + ', refusals ' + p.refused + ', locks ' + p.locked); });
        const trouble = all.filter((p) => p.lvl !== 'I').slice(-10).reverse();
        if (trouble.length) { out.push('-- Trouble, newest first'); trouble.forEach((p) => out.push(show(p))); }
        const last = all.slice(-40).reverse();
        if (last.length) { out.push('-- Last lines, newest first'); last.forEach((p) => out.push(show(p))); }
        return out.join('\n');
    } catch (e) { return 'Bimmer\'D report: could not be made (' + (e && e.message || e) + ')'; }
};

module.exports = { BlackBox: BlackBox, kindOf: kindOf, parse: parse, MAX_BYTES: MAX_BYTES, KEEP_BYTES: KEEP_BYTES, BURST: BURST, BURST_MS: BURST_MS };
