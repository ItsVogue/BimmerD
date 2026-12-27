'use strict';
/**
 * report.js - Settings > Send report: the trouble code (blackbox.js codeLine(): a line short enough to type into a
 * message) with what each part means, and one QR code holding a link to the project's report form on GitHub with the
 * code and the black box's short report already written into it (blackbox.js brief()). A phone camera opens the link, the form
 * shows the report, the owner adds what they saw and presses Submit. Nothing is sent by the car: the head unit has no
 * part in it beyond drawing the code, and nothing leaves the phone until its owner submits the form.
 *
 *   link(base, version, text, code)   the form's address with the title, the trouble code and the report filled in
 *   room(base, version, code)         how many bytes of report (as written in a link) fit the largest code used
 *   sendSheet({ url: () => string, code: () => string, codes: () => [{ code, text }] })
 *                                     the sheet (kit sheet.js): the QR code, the trouble code, Refresh and Back
 *
 *   usbStick([mounts])                where a USB stick that can be written to is mounted, or null
 *   saveUsb({ text, logs, now, usb }) -> Promise of { ok, line }: the record and the ends of the logs as one text
 *                                     file on the stick, folder BimmerD (the sheet's Save to USB button)
 *
 * The code is the smallest of VERSIONS that holds the link, so a short report is a coarse, easy code. Plain Node 8.
 */
const fs = require('fs');
const path = require('path');
const qr = require('./kit/qr');
const { pill, TOP } = require('./kit/sheet');

// (version 23 is left out as in the kit's QR log: a common reader library reads it wrong)
const VERSIONS = [8, 10, 12, 15, 18, 20];
const MAX = VERSIONS[VERSIONS.length - 1];
/** Text as it is written in a link's query: percent-encoded, a space as "+". */
const enc = (s) => encodeURIComponent(String(s)).replace(/%20/g, '+').replace(/'/g, '%27');
const head = (base, version, code) => base + (base.indexOf('?') < 0 ? '?' : '&') + 'template=report.yml&title=' + enc('Report from the car (' + version + ')') + '&version=' + enc(version) +
    (code ? '&code=' + enc(code) : '') + '&report=';
function link(base, version, text, code) { return head(base, version, code) + enc(text); }
function room(base, version, code) { return qr.capacity(MAX, 'L') - Buffer.byteLength(head(base, version, code)); }

const USB_DIR = 'BimmerD', LOG_TAIL = 256 * 1024, USB_WAIT_MS = 15000;
/** Where a USB stick that can be written to is mounted, or null (as the kit's Live Data app finds it: /media/usb, /media/usb1...). */
function usbStick(mounts) {
    let text = mounts;
    if (text === undefined) { try { text = fs.readFileSync('/proc/mounts', 'utf8'); } catch (e) { return null; } }
    const m = String(text).split('\n').map((l) => l.split(' ')).filter((f) => /^\/media\/usb\d*$/.test(f[1] || '') && String(f[3]).split(',').indexOf('rw') >= 0)[0];
    return m ? m[1] : null;
}
/** The end of a log file, whole lines, a VIN masked; '' when it cannot be read. */
function tail(file) {
    let fd = null;
    try {
        fd = fs.openSync(file, 'r');
        const size = fs.fstatSync(fd).size, n = Math.min(size, LOG_TAIL), buf = Buffer.alloc(n);
        fs.readSync(fd, buf, 0, n, size - n);
        let s = buf.toString('utf8');
        if (n < size) s = s.slice(s.indexOf('\n') + 1);
        return s.replace(/\b[A-HJ-NPR-Z0-9]{17}\b/g, '<VIN>');
    } catch (e) { return ''; } finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* closed */ } }
}
/**
 * The record as a text file on the USB stick: <stick>/BimmerD/bimmerd-<date>-<time>.txt holding o.text() and then the
 * end of each of o.logs ([{ name, file }]; one that cannot be read is said so). Written, then flushed to the stick
 * before it says so (it may be pulled out right after). Resolves { ok, line }: line is what to tell the driver.
 * Never rejects and never takes longer than USB_WAIT_MS to answer.
 */
function saveUsb(o) {
    return new Promise((resolve) => {
        let done = false;
        const say = (ok, line) => { if (!done) { done = true; resolve({ ok: ok, line: line }); } };
        const fail = (e) => say(false, e && e.code === 'ENOSPC' ? 'The USB stick is full.' : 'The USB stick cannot be written to.');
        try {
            const stick = (o.usb || usbStick)();
            if (!stick) { say(false, 'No USB stick found. Plug one in and press Save to USB again.'); return; }
            const t = setTimeout(() => say(false, 'The USB stick did not answer.'), USB_WAIT_MS);
            if (t.unref) t.unref();
            let text = String(o.text());
            (o.logs || []).forEach((l) => {
                const s = tail(l.file);
                text += '\n==== ' + l.name + (s ? ', its last ' + Math.ceil(Buffer.byteLength(s) / 1024) + ' KB ====\n' + s : ': could not be read ====\n');
            });
            const d = new Date((o.now || Date.now)()), two = (n) => (n < 10 ? '0' : '') + n;
            const name = 'bimmerd-' + d.getUTCFullYear() + two(d.getUTCMonth() + 1) + two(d.getUTCDate()) + '-' + two(d.getUTCHours()) + two(d.getUTCMinutes()) + two(d.getUTCSeconds()) + '.txt';
            const dir = path.join(stick, USB_DIR), to = path.join(dir, name);
            fs.mkdir(dir, (e) => {
                if (e && e.code !== 'EEXIST') { fail(e); return; }
                fs.open(to, 'w', (e2, fd) => {
                    if (e2) { fail(e2); return; }
                    fs.writeFile(fd, text, (e3) => fs.fsync(fd, (e4) => fs.close(fd, (e5) => {
                        if (e3 || e4 || e5) { fail(e3 || e4 || e5); return; }
                        say(true, 'Saved to the USB stick: folder ' + USB_DIR + ', file ' + name);
                    })));
                });
            });
        } catch (e) { fail(e); }
    });
}

function sendSheet(o) {
    const st = { focus: 0, url: '', code: null, error: '', line: '', codes: [], msg: '' };
    const load = () => {
        st.code = null; st.error = '';
        try { st.line = o.code ? String(o.code()) : ''; st.codes = o.codes ? o.codes() || [] : []; } catch (e) { st.line = ''; st.codes = []; }
        try {
            st.url = String(o.url());
            const n = Buffer.byteLength(st.url);
            const ver = VERSIONS.filter((v) => qr.capacity(v, 'L') >= n)[0];
            if (!ver) { st.error = 'The report did not fit a code.'; return; }
            st.code = qr.encode(Buffer.from(st.url, 'utf8'), { version: ver, ecl: 'L' });
        } catch (e) { st.error = 'The code could not be made.'; }
    };
    const BUTTONS = [
        { label: 'Refresh', run: () => { st.msg = ''; load(); return null; } },
        { label: 'Back', run: () => 'close' },
    ];
    // Save to USB: where the app gave the sheet a way to save (o.save() -> Promise of { ok, line }); the sheet is drawn again when it answers
    if (o.save) BUTTONS.splice(1, 0, { label: 'Save to USB', run: () => {
        st.msg = 'Saving...';
        return Promise.resolve().then(() => o.save()).then((r) => { st.msg = (r && r.line) || ''; return null; }, () => { st.msg = 'The USB stick cannot be written to.'; return null; });
    } });
    load();
    return {
        title: 'Send report',
        draw(r, t) {
            r.clear(t.bg);
            const targets = [], bottom = 512 + (r.extra || 0) - 6, box = bottom - (TOP + 4), sc = r.textScale || 1, x0 = 40;
            const q = st.code;
            if (q) {
                // black on white with its quiet zone, each module a whole number of screen pixels (as the kit's QR log draws)
                const n = q.size + 8, dev = Math.max(1, Math.floor(box * sc / n)), side = dev * n / sc;
                const ox = Math.round((x0 + (box - side) / 2) * sc), oy = Math.round((TOP + 4 + (box - side) / 2) * sc);
                const at = (p, k) => (p + k * dev) / sc;
                r.fillRect(at(ox, 0), at(oy, 0), side, side, '#ffffff');
                for (let y = 0; y < q.size; y++) {
                    for (let x = 0; x < q.size;) {
                        if (!q.get(x, y)) { x++; continue; }
                        let e = x;
                        while (e < q.size && q.get(e, y)) e++;
                        r.fillRect(at(ox, x + 4), at(oy, y + 4), (e - x) * dev / sc, dev / sc, '#000000');
                        x = e;
                    }
                }
            } else r.text(st.error, x0, TOP + 60, 24, t.dim);
            const tx = x0 + box + 50, tw = 1600 - 40 - tx;
            r.text('Your code', tx, TOP + 40, 22, t.dim);
            r.text(st.line || 'No code', tx, TOP + 84, st.line.length > 40 ? 30 : 38, t.text, { font: 'bold' });
            // what the code says, in words: three lines, the worst first
            const says = st.codes.length ? st.codes.slice(0, 3).map((c) => c.code + '   ' + c.text) : ['No trouble recorded.'];
            if (st.codes.length > 3) says[2] = 'and ' + (st.codes.length - 2) + ' more, all in the report the square code sends';
            says.forEach((h, i) => r.text(h, tx, TOP + 122 + i * 28, 20, t.dim));
            r.text('Type that code into a message or a post: it is the whole', tx, TOP + 224, 22, t.text);
            r.text('picture in one line. Or point a phone camera at the square', tx, TOP + 254, 22, t.text);
            r.text('code: it opens the report form with everything filled in.', tx, TOP + 284, 22, t.text);
            r.text('Covers your last 3 drives. Nothing is sent from the car. No VIN, no position.', tx, TOP + 316, 20, t.dim);
            const by = TOP + 344, bw = Math.floor((tw - 16 * (BUTTONS.length - 1)) / BUTTONS.length);
            BUTTONS.forEach((b, i) => {
                const x = tx + i * (bw + 16);
                pill(r, t, x, by, bw, 50, b.label, i === st.focus);
                targets.push({ x: x, y: by - 6, w: bw, h: 62, act: () => { st.focus = i; return b.run(); } });
            });
            if (st.msg) r.text(st.msg, tx, Math.min(bottom - 6, by + 84), 20, t.text);
            return targets;
        },
        move(d) { st.focus = Math.max(0, Math.min(BUTTONS.length - 1, st.focus + (d > 0 ? 1 : -1))); },
        press() { return BUTTONS[st.focus].run(); },
        back() { return 'close'; },
        top() { return st.focus === 0; },
        /** The link in the code as it is now, and the code's size in modules (tests). */
        contents() { return { url: st.url, size: st.code ? st.code.size : 0, error: st.error, line: st.line, codes: st.codes, msg: st.msg, buttons: BUTTONS.map((b) => b.label) }; },
    };
}

module.exports = { usbStick: usbStick, saveUsb: saveUsb, sendSheet: sendSheet, link: link, room: room, enc: enc, VERSIONS: VERSIONS };
