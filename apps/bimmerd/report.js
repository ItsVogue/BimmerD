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
 * The code is the smallest of VERSIONS that holds the link, so a short report is a coarse, easy code. Plain Node 8.
 */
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

function sendSheet(o) {
    const st = { focus: 0, url: '', code: null, error: '', line: '', codes: [] };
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
        { label: 'Refresh', run: () => { load(); return null; } },
        { label: 'Back', run: () => 'close' },
    ];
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
            r.text('Nothing is sent from the car. No VIN, no position.', tx, TOP + 316, 20, t.dim);
            const by = TOP + 344, bw = Math.floor((tw - 16) / 2);
            BUTTONS.forEach((b, i) => {
                const x = tx + i * (bw + 16);
                pill(r, t, x, by, bw, 50, b.label, i === st.focus);
                targets.push({ x: x, y: by - 6, w: bw, h: 62, act: () => { st.focus = i; return b.run(); } });
            });
            return targets;
        },
        move(d) { st.focus = Math.max(0, Math.min(BUTTONS.length - 1, st.focus + (d > 0 ? 1 : -1))); },
        press() { return BUTTONS[st.focus].run(); },
        back() { return 'close'; },
        top() { return st.focus === 0; },
        /** The link in the code as it is now, and the code's size in modules (tests). */
        contents() { return { url: st.url, size: st.code ? st.code.size : 0, error: st.error, line: st.line, codes: st.codes }; },
    };
}

module.exports = { sendSheet: sendSheet, link: link, room: room, enc: enc, VERSIONS: VERSIONS };
