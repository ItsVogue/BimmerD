'use strict';
/**
 * blackbox.js - the app's own short record of what happened on the cluster, kept across starts, the trouble codes
 * made from it (a line short enough to type: codeLine(), explain()) and the report (Settings > Send report).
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
 *   box.codeLine() -> 'BD013 OK' | 'BD013 C2-CIR-P2 L1-CIR-P2'      (codes(): each with its meaning in words)
 *   box.headline() -> 'No trouble recorded' | '1 cluster restart, 2 refusals'
 *   box.report(status) -> the text for the codes: totals, the themes with trouble, the trouble, the last lines
 *
 * The record holds the last 3 drives (power on to off): drives() gives them apart, full() is all of it as a file's text.
 *
 * A line: "<ISO time, seconds>Z <I|W|E> <text>[ | <snap>]". Storage: one append per line and lines are rare; more than
 * BURST lines in BURST_MS are counted, not written, so a fault that repeats cannot wear the head unit's flash. Past
 * MAX_BYTES the file is cut to its last KEEP_BYTES. Nothing here throws. Plain Node 8.
 */
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 96 * 1024, KEEP_BYTES = 48 * 1024, LINE_MAX = 220, BURST = 30, BURST_MS = 60000;
// The record is kept by drive, power on to off, and holds the last DRIVES of them. A drive begins when the app starts
// (it starts with the car) and, where the head unit stays up between two drives, when the car comes on again after
// it went off: the lines "drive started" and "drive ended" (car/main.js writes them as the car's state changes).
const DRIVES = 3;
/** Where the drives begin in a list of line texts: indexes, oldest first (the first line always begins one). */
function driveStarts(texts) {
    const at = [];
    let ended = false;
    texts.forEach((t, i) => {
        if (i === 0 || /^app started/.test(t) || (ended && /^drive started/.test(t))) { at.push(i); ended = false; }
        if (/^drive ended/.test(t)) ended = true;
    });
    return at;
}
const KINDS = [
    ['lost', /^the cluster went away with theme (\w+) up/],
    ['locked', /^theme (\w+) locked|^theme (\w+) was up when the app last stopped, twice/],
    ['refused', /refused an? \w+ of theme (\w+)|layer \S+ of theme (\w+) in error/],
    ['build', /^theme (\w+) failed to build|^theme (\w+): this cluster-render has no text layers/],
    ['draw', /^theme (\w+) draw/],
    ['shut', /^display service: quarantined()/],
    ['up', /^theme (\w+) up/],
];
/**
 * Trouble codes: the record made short enough to type or say. One code for each kind of trouble on each theme:
 *   <letter><how often, 9 = nine or more>-<the theme's first three letters>-<drive mode><speed> at the last time
 *   C2-CIR-P2 = the cluster restarted twice with Circuit up, the last time in Sport Plus at 50 to 100 km/h
 * and the line shown in the car is "BD<version> <codes, worst first>" or "BD<version> OK". explain() reads one back.
 */
const LETTER = { locked: 'L', shut: 'Q', lost: 'C', refused: 'R', build: 'B', draw: 'D', other: 'E' };
const ORDER = ['locked', 'shut', 'lost', 'refused', 'build', 'draw', 'other'];
const MEANS = {
    L: ['theme locked after cluster restarts', 'lock'], Q: ['display service shut the app out', 'shut out'],
    C: ['cluster restarted with the theme up', 'cluster restart'], R: ['cluster refused part of the theme', 'refusal'],
    B: ['theme could not be built', 'build failure'], D: ['theme failed while drawing', 'draw failure'], E: ['other error in the app', 'other error'],
};
const MODES = { comfort: 'C', sport: 'S', sportplus: 'P', eco: 'E' };
const MODE_NAMES = { C: 'Comfort', S: 'Sport', P: 'Sport Plus', E: 'Eco Pro', X: 'mode not known' };
const SPEEDS = ['standing', 'under 50 km/h', '50 to 100 km/h', '100 to 150 km/h', 'over 150 km/h'];
/** The two characters for a line's car state ("sportplus 82km/h ..."): mode letter and speed band, '' with no state. */
function where(snap) {
    if (!snap) return '';
    const mode = MODES[String(snap).split(' ')[0]] || 'X', m = /(\d+)km\/h/.exec(snap);
    if (!m) return mode + 'X';
    const v = +m[1];
    return mode + (v < 3 ? 0 : v < 50 ? 1 : v < 100 ? 2 : v < 150 ? 3 : 4);
}
/** "0.1.3" -> "013"; a version with a number past 9 stays as written. */
const vcode = (v) => (/^\d\.\d\.\d$/.test(v) ? String(v).replace(/\./g, '') : String(v || '?'));
/** What a code line or one code means, in plain words: an array of lines (never throws; unknown parts are said so). */
function explain(line) {
    const out = [];
    String(line || '').trim().split(/[\s,]+/).forEach((w) => {
        if (!w) return;
        let m = /^BD(\d)(\d)(\d)$/i.exec(w);
        if (m) { out.push('Bimmer\'D ' + m[1] + '.' + m[2] + '.' + m[3]); return; }
        if (/^BD[\d.]+$/i.test(w)) { out.push('Bimmer\'D ' + w.slice(2)); return; }
        if (/^OK$/i.test(w)) { out.push('No trouble recorded'); return; }
        if (/^\+\d+$/.test(w)) { out.push('and ' + w.slice(1) + ' more (open Send report for all of them)'); return; }
        m = /^([LQCRBDE])(\d)(?:-([A-Z]{2,3}))?(?:-([CSPEX])([0-4X]))?$/i.exec(w);
        if (!m) { out.push(w + ': not a Bimmer\'D code'); return; }
        const k = m[1].toUpperCase(), n = +m[2];
        let t = w.toUpperCase() + ': ' + MEANS[k][0] + ', ' + (n >= 9 ? '9 times or more' : n === 1 ? 'once' : n + ' times');
        if (m[3]) t += ', theme ' + m[3].toUpperCase();
        if (m[4]) t += ', last in ' + MODE_NAMES[m[4].toUpperCase()] + (m[5].toUpperCase() === 'X' ? '' : ', ' + SPEEDS[+m[5]]);
        out.push(t);
    });
    return out;
}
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
    const st = tallyOf(this.lines.map(parse));
    this.c = st.c; this.per = st.per; this.tc = st.tc;
};
/** The counts of a list of parsed lines: { c, per, tc } as a BlackBox keeps them. */
function tallyOf(parsed) {
    const st = { c: { up: 0, lost: 0, locked: 0, refused: 0, build: 0, draw: 0, shut: 0, errors: 0 }, per: {}, tc: {} };
    parsed.forEach((p) => {
        if (!p) return;
        const at = p.text.indexOf(' | ');
        BlackBox.prototype._tally.call(st, p.lvl, at < 0 ? p.text : p.text.slice(0, at), at < 0 ? '' : p.text.slice(at + 3));
    });
    return st;
}
/** Trouble codes from a tally's tc, worst first: [{ code, text }]. */
function codesOf(tc) {
    return Object.keys(tc).map((k) => tc[k])
        .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.n - a.n || (a.theme < b.theme ? -1 : 1))
        .map((e) => {
            const L = LETTER[e.kind], code = L + Math.min(9, e.n) + (e.theme ? '-' + e.theme.slice(0, 3).toUpperCase() : '') + (e.where ? '-' + e.where : '');
            let text = plural(e.n, MEANS[L][1]) + (e.theme ? ' on ' + e.theme.charAt(0).toUpperCase() + e.theme.slice(1) : '');
            if (e.where) text += ', last in ' + MODE_NAMES[e.where.charAt(0)] + (e.where.charAt(1) === 'X' ? '' : ', ' + SPEEDS[+e.where.charAt(1)]);
            return { code: code, text: text };
        });
}
/** One line into the counts: the totals, the totals of its theme, and its trouble code (kind and theme) with where it last was. */
BlackBox.prototype._tally = function (lvl, text, snap) {
    const c = this.c, k = kindOf(text);
    if (lvl === 'E') c.errors++;
    if (k) {
        c[k.kind]++;
        if (k.theme) { const t = this.per[k.theme] || (this.per[k.theme] = { up: 0, lost: 0, locked: 0, refused: 0, build: 0, draw: 0 }); t[k.kind]++; }
    }
    const kind = k ? k.kind : lvl === 'E' ? 'other' : '';
    if (!kind || kind === 'up') return;
    const theme = (k && k.theme) || '', key = kind + ' ' + theme;
    const e = this.tc[key] || (this.tc[key] = { kind: kind, theme: theme, n: 0, where: '' });
    e.n++; e.where = where(snap);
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
    let s = '';
    // the car's state on the lines that matter: trouble, and a theme going up or coming down
    if (snap && this.snap && (lvl !== 'I' || k || /^theme \w+ down/.test(text))) {
        try { s = one(this.snap()).slice(0, 80); } catch (e) { s = ''; }
        if (s) line += ' | ' + s;
    }
    this._tally(lvl, text, s);
    this._write(new Date(now).toISOString().slice(0, 19) + 'Z ' + lvl + ' ' + line);
    if (/^app started|^drive started/.test(text)) this._keep();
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
BlackBox.prototype.counts = function () { const c = this.c; return { up: c.up, lost: c.lost, locked: c.locked, refused: c.refused, build: c.build, draw: c.draw, shut: c.shut, errors: c.errors }; };
/** The trouble codes, worst first: [{ code, text }] where text says it in plain words. Empty with no trouble. */
BlackBox.prototype.codes = function () {
    try {
        return codesOf(this.tc);
    } catch (e) { return []; }
};
/**
 * The record by drive, oldest first: [{ began: 'MM-DD hh:mm:ss', lines: [parsed], codes: [{ code, text }] }]. At most
 * DRIVES of them: older drives are dropped from the record as a new one begins.
 */
BlackBox.prototype.drives = function () {
    try {
        const all = this.lines.map(parse).filter((p) => p), at = driveStarts(all.map((p) => p.text));
        return at.map((from, i) => {
            const lines = all.slice(from, i + 1 < at.length ? at[i + 1] : all.length);
            return { began: lines[0].day + ' ' + lines[0].time, lines: lines, codes: codesOf(tallyOf(lines).tc) };
        });
    } catch (e) { return []; }
};
/** A new drive has begun: keep the last DRIVES drives, the file rewritten whole (once a drive, at most). */
BlackBox.prototype._keep = function () {
    try {
        const at = driveStarts(this.lines.map((l) => { const p = parse(l); return p ? p.text : ''; }));
        if (at.length <= DRIVES) return;
        this.lines = this.lines.slice(at[at.length - DRIVES]);
        this.bytes = this.lines.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0);
        this._count();
        if (!this.file) return;
        fs.writeFileSync(this.file + '.tmp', this.lines.join('\n') + '\n');
        fs.renameSync(this.file + '.tmp', this.file);
    } catch (e) { /* kept as it is */ }
};
/**
 * Everything kept, as text for a file (Settings > Send report > Save to USB): the code, then each drive, the latest
 * first, with its own code and every line of it in the order it happened.
 */
BlackBox.prototype.full = function (status) {
    try {
        const out = [], ds = this.drives(), show = (p) => p.day + ' ' + p.time + ' ' + p.lvl + ' ' + p.text;
        out.push('Bimmer\'D ' + this.version + ' record. Times are UTC as the car has them. No VIN, no position.');
        if (status) out.push('Now: ' + one(status).slice(0, 120));
        out.push('Code: ' + this.codeLine(12));
        this.codes().forEach((k) => out.push('  ' + k.code + ': ' + k.text));
        out.push('Kept: the last ' + DRIVES + ' drives, power on to off.');
        for (let i = ds.length - 1; i >= 0; i--) {
            const d = ds[i];
            out.push('');
            out.push('== Drive ' + (i + 1) + ' of ' + ds.length + (i === ds.length - 1 ? ' (the latest)' : '') + ', began ' + d.began + ': ' + (d.codes.length ? d.codes.map((k) => k.code).join(' ') : 'OK'));
            d.lines.forEach((p) => out.push(show(p)));
        }
        if (!ds.length) out.push('Nothing recorded yet.');
        return out.join('\n') + '\n';
    } catch (e) { return 'Bimmer\'D record: could not be made (' + (e && e.message || e) + ')\n'; }
};
/** The record as one line to type or say: "BD013 OK", "BD013 C2-CIR-P2 L1-CIR-P2", at most `max` codes then "+<how many more>". */
BlackBox.prototype.codeLine = function (max) {
    const all = this.codes(), n = max || 4, head = 'BD' + vcode(this.version);
    if (!all.length) return head + ' OK';
    return head + ' ' + all.slice(0, n).map((c) => c.code).join(' ') + (all.length > n ? ' +' + (all.length - n) : '');
};
/** The record in a few words, for the Settings row. */
BlackBox.prototype.headline = function () {
    const c = this.c, parts = [];
    if (c.lost) parts.push(plural(c.lost, 'cluster restart'));
    if (c.refused) parts.push(plural(c.refused, 'refusal'));
    if (c.locked) parts.push(plural(c.locked, 'lock'));
    if (c.build + c.draw) parts.push(plural(c.build + c.draw, 'theme failure'));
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
        add('code: ' + this.codeLine(12));
        const ds = this.drives();
        if (ds.length) add('drives kept: ' + ds.length + ', this drive: ' + (ds[ds.length - 1].codes.length ? ds[ds.length - 1].codes.map((k) => k.code).join(' ') : 'OK'));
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
        out.push('Code: ' + this.codeLine(12));
        this.codes().forEach((k) => out.push('  ' + k.code + ': ' + k.text));
        const bad = Object.keys(this.per).filter((t) => this.per[t].lost || this.per[t].refused || this.per[t].locked);
        bad.forEach((t) => { const p = this.per[t]; out.push(t + ': up ' + p.up + ', restarts ' + p.lost + ', refusals ' + p.refused + ', locks ' + p.locked); });
        const trouble = all.filter((p) => p.lvl !== 'I').slice(-10).reverse();
        if (trouble.length) { out.push('-- Trouble, newest first'); trouble.forEach((p) => out.push(show(p))); }
        const last = all.slice(-40).reverse();
        if (last.length) { out.push('-- Last lines, newest first'); last.forEach((p) => out.push(show(p))); }
        return out.join('\n');
    } catch (e) { return 'Bimmer\'D report: could not be made (' + (e && e.message || e) + ')'; }
};

module.exports = { BlackBox: BlackBox, kindOf: kindOf, parse: parse, explain: explain, where: where, driveStarts: driveStarts, DRIVES: DRIVES, MAX_BYTES: MAX_BYTES, KEEP_BYTES: KEEP_BYTES, BURST: BURST, BURST_MS: BURST_MS };
