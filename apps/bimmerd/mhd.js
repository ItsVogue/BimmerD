'use strict';
/**
 * mhd.js - a read-only check of an MHD-tuned engine computer (DME, diagnostic address 12 hex): which software it
 * runs and, only if that software is one of the two the map address is known for, which MHD map is active.
 *
 * IT NEVER CHANGES ANYTHING ON THE CAR. The file holds two requests, both of them reads, and no way to build a third:
 *
 *   1.  22 F1 01                  ->  62 F1 01 <software list>     ReadDataByIdentifier: the DME's software list
 *   2.  23 24 B0 00 60 FD 00 01   ->  63 <v>                       ReadMemoryByAddress: one byte, v 0 to 3 = map 1 to 4
 *
 * Both are what upstream's Engine Config app sends (ref/idrive7-apps/apps/live_adjustments/mhd.js). Upstream says one
 * car (software 0800005D55) answered the map read, and that the byte following a map change is not confirmed. So a
 * map this probe reports is "what the DME had in that byte", to be compared with what MHD's own menu shows.
 *
 * The guards, and why each is there:
 *   - Whitelist. request() compares what is about to leave with the two byte strings above, as text, and with the
 *     address; anything else throws before the transport is touched. The transport function itself is kept where a
 *     subclass or a caller of this object cannot reach it, and fromDiag() checks the same list a second time.
 *   - Software first. The memory address only means "active map" on software 0800005C64 and 0800005D55. On any other
 *     software the same address holds something else, so request 2 is refused unless request 1 was answered in the
 *     SAME run and its answer names one of the two. Nothing is remembered between runs.
 *   - Only when asked. Nothing is sent unless run() (a button press) or watch() (the app's map watch, which the
 *     owner switches on in Settings) is called. The file has no timer and no loop that sends. One run sends request 1
 *     at most once and request 2 at most once. Nothing is ever sent again after a failure in the same run.
 *   - Standing still, ignition on, for run(). The car's state must be 7 (ignition on) or 10 (ready to drive / engine
 *     running) and the speed exactly 0, checked before each of the two requests. Unknown counts as no. (Engine speed
 *     is only written to the log: the check may run with the engine off or idling.)
 *   - watch(): the same two reads for a map shown while driving, so the speed is not looked at, the ignition still
 *     is. Confirmed on a car on 2026-12-27 (software 0800005D55 answered the map read, three times, at idle). Its
 *     own limits: no sooner than 20 s after the last run; the software is asked first and that answer is kept for
 *     30 minutes at most and dropped when the ignition is seen off; software not recognised, or three runs in a row
 *     that end badly, and watch() sends nothing more until a run() the owner starts ends well.
 *   - Spacing. A second run() while one is going gets the same answer object. A new run starts no sooner than 5 s
 *     after the last one ended. After the DME says "busy" or "conditions not correct" (7F xx 21 / 22), after no
 *     answer, or after the transport could not take the request, nothing is sent for 60 s.
 *   - Strict answers. A 63 answer does not say which address it is for, so only exactly two bytes, 63 and 0 to 3,
 *     count as a map. Everything else is reported as it came, in hex, and never as a map.
 *
 * What the code cannot promise is in the report that came with this file (other apps' diagnostic traffic, MHD's
 * phone app connected at the same time, a head unit transport fault). The probe only ever adds two short reads.
 *
 *   const probe = new MhdProbe({
 *       send,        // (targetAddress, bytes, timeoutMs) -> Promise of the reply bytes (array or Buffer); rejects on
 *                    //   no answer (err.code 'timeout') or when it could not be sent. fromDiag(diag) makes one.
 *       log,         // { info, warn, error }
 *       now,         // () -> ms (optional, Date.now)
 *       vehicle,     // () -> the car's condition number (kit/runtime/condition.js), or null when not known
 *       speedKmh,    // () -> km/h, or null when not known
 *       rpm,         // () -> engine speed, or null (optional, only logged)
 *   });
 *   probe.run().then((result) => show(result.message));     // never rejects
 *   probe.busy          // true while a run is going
 *   probe.waitMs()      // ms until run() would send again (0: now)
 *
 * The result of run(), always this shape:
 *   {
 *     ok:            true only when the software was recognised AND the map read gave a valid map,
 *     step:          'refused'  nothing was sent (a guard said no, message says which)
 *                    'software' it ended at request 1 (no answer, refused, odd answer, or software not recognised)
 *                    'map'      the software was recognised and it ended at request 2 (not sent after all, no
 *                               answer, refused, odd answer)
 *                    'done'     both answered properly,
 *     software:      the ids in the DME's list, e.g. ['0800005D55', '0D0000ABCD'] ([] when not read),
 *     softwareKnown: true / false once request 1 was answered properly, null before that,
 *     map:           1 to 4, or null,
 *     raw:           { f101: the whole answer to request 1 in hex ('62 F1 01 ..') or null,
 *                      mem:  the whole answer to request 2 in hex ('63 01') or null },
 *     message:       one plain sentence for the centre screen
 *   }
 *
 * Node 8 on the head unit: promises only, nothing newer than ES2017.
 */

const DME = 0x12;
const REQUESTS = {
    software: Object.freeze([0x22, 0xF1, 0x01]),
    map: Object.freeze([0x23, 0x24, 0xB0, 0x00, 0x60, 0xFD, 0x00, 0x01]),
};
// the same two again as text: what is about to be sent is compared with these, not with the arrays above
const ALLOWED = Object.freeze({ software: '22F101', map: '2324B00060FD0001' });
const KNOWN_SOFTWARE = Object.freeze(['0800005C64', '0800005D55']);   // class 08 (program) + software id, as upstream
const HIGHEST_MAP = 3;                    // 0 to 3 = map 1 to 4
const ENTRY = 8;                          // the software list: 8-byte entries (class, 4-byte id, 3-byte version)
const LIST_AT = ENTRY * 2 + 4;            // the byte the first entry starts at, counted from the 62 (upstream's LIST_AT)
const ID_LEN = 5;                         // class + id
const REPLY_MS = 2000;                    // how long each answer may take
const SPACING_MS = 5000;                  // between runs
const BACKOFF_MS = 60000;                 // after busy / conditions not correct / no answer
const WATCH_SPACING_MS = 20000;           // watch(): between runs
const KNOWN_MS = 30 * 60000;              // watch(): how long a software answer is kept
const WATCH_FAILS = 3;                    // watch(): this many bad ends in a row and it stops
const IGNITION_ON = 7, DRIVING_READY = 10;
const NEGATIVE = 0x7F, PENDING = 0x78, BUSY = 0x21, NOT_NOW = 0x22;

const SECRET = new WeakMap();             // probe -> { send, run }: out of reach of subclasses and callers

function isByte(x) { return typeof x === 'number' && x >= 0 && x <= 0xFF && Math.floor(x) === x; }

/** array / Buffer / Uint8Array -> a plain array of bytes, or null when it is not bytes */
function toBytes(b) {
    if (!b || typeof b === 'string' || typeof b.length !== 'number') return null;
    const out = Array.prototype.slice.call(b);
    return out.every(isByte) ? out : null;
}
function hexOf(bytes, sep) {
    return Buffer.from(bytes).toString('hex').toUpperCase().replace(/(..)(?=.)/g, '$1' + (sep === undefined ? ' ' : sep));
}

/** The whitelist: 'software' or 'map' for the two requests to the DME, a throw for everything else. */
function allowedRequest(target, bytes) {
    const b = toBytes(bytes);
    if (target !== DME || !b || !b.length) throw new Error('mhd: request not allowed');
    const text = hexOf(b, '');
    if (text === ALLOWED.software) return 'software';
    if (text === ALLOWED.map) return 'map';
    throw new Error('mhd: request not allowed (' + hexOf(b) + ')');
}

/**
 * 62 F1 01 <list> -> { ids: [the class + id of each entry, 10 hex digits], known: one of KNOWN_SOFTWARE is in it }.
 * known is upstream's own test (the id anywhere in the answer), only tightened to whole bytes; ids is for the owner
 * to read out, taken from where upstream's code says the entries are.
 */
function parseSoftware(reply) {
    const text = hexOf(reply, '');
    const ids = [];
    for (let i = LIST_AT; i + ENTRY <= reply.length; i += ENTRY) ids.push(hexOf(reply.slice(i, i + ID_LEN), ''));
    let known = false;
    KNOWN_SOFTWARE.forEach((id) => {
        for (let at = text.indexOf(id); at >= 0; at = text.indexOf(id, at + 1)) {
            if (at % 2 === 0) { known = true; if (ids.indexOf(id) < 0) ids.push(id); return; }
        }
    });
    return { ids: ids, known: known };
}

function result(step, message, part) {
    const p = part || {};
    return {
        ok: step === 'done',
        step: step,
        software: p.software || [],
        softwareKnown: p.softwareKnown === undefined ? null : p.softwareKnown,
        map: p.map === undefined ? null : p.map,
        raw: { f101: p.f101 || null, mem: p.mem || null },
        message: message,
    };
}

class MhdProbe {
    constructor(opts) {
        const o = opts || {};
        ['send', 'vehicle', 'speedKmh'].forEach((k) => {
            if (typeof o[k] !== 'function') throw new Error('mhd: ' + k + ' is needed');
        });
        const log = o.log || {};
        this.log = {
            info: (m) => { if (typeof log.info === 'function') log.info(m); },
            warn: (m) => { if (typeof log.warn === 'function') log.warn(m); },
            error: (m) => { if (typeof log.error === 'function') log.error(m); },
        };
        const self = {
            send: o.send,
            now: typeof o.now === 'function' ? o.now : () => Date.now(),
            vehicle: o.vehicle,
            speedKmh: o.speedKmh,
            rpm: typeof o.rpm === 'function' ? o.rpm : () => null,
            run: null,              // the run going: { sent: { software, map }, softwareKnown }
            flight: null,           // its promise
            lastEnd: null,          // when the last run that sent something ended
            holdUntil: 0,           // nothing before this (the 60 s after busy / no answer)
            known: null,            // watch(): { id, at } of the last recognised software answer
            fails: 0, off: false,   // watch(): bad ends in a row; true: it sends nothing more
        };
        SECRET.set(this, self);
        Object.freeze(this.log);
    }

    get busy() { return !!SECRET.get(this).flight; }

    /** ms until run() would send again; 0 when it would now (the car's state is not looked at here). */
    waitMs() {
        const s = SECRET.get(this), t = s.now();
        const spacing = s.lastEnd === null ? 0 : s.lastEnd + SPACING_MS - t;
        return Math.max(0, spacing, s.holdUntil - t);
    }

    /** One check. Resolves with the result (see the top of the file); never rejects. */
    run() { return start(this, false); }

    /** The map watch: the same check with the speed not looked at (see the top of the file). Never rejects. */
    watch() { return start(this, true); }

    /** true once watch() has stopped itself (software not recognised, or three bad ends in a row). */
    get watchOff() { return SECRET.get(this).off; }

    /**
     * The only way anything leaves: one of the two requests, each at most once in a run, the map read only after this
     * run's software answer named known software. Everything else throws before the transport is called.
     */
    request(target, bytes) {
        const s = SECRET.get(this);
        const which = allowedRequest(target, bytes);
        const run = s.run;
        if (!run) throw new Error('mhd: nothing is sent outside run()');
        if (run.sent[which]) throw new Error('mhd: already asked in this run');
        if (which === 'map' && run.softwareKnown !== true) throw new Error('mhd: the map is not read before the software is recognised');
        if (which === 'software' && run.sent.map) throw new Error('mhd: already asked in this run');
        const why = notNow(s, run.auto);
        if (why) throw new Error('mhd: ' + why);
        run.sent[which] = true;
        const out = REQUESTS[which].slice();            // a fresh copy: the transport cannot change ours
        if (allowedRequest(DME, out) !== which) throw new Error('mhd: request not allowed');
        if (!run.auto) this.log.info('mhd: asking the DME ' + hexOf(out));
        return Promise.resolve().then(() => s.send(DME, out, REPLY_MS));
    }
}

function start(probe, auto) {
    const s = SECRET.get(probe);
    if (s.flight) return s.flight;
    let p;
    try { p = runOnce(probe, s, auto); } catch (e) { p = Promise.resolve(result('refused', 'The check could not start. Nothing was sent.')); probe.log.error('mhd: ' + String(e && e.message || e)); }
    const done = (r) => { if (s.flight === p2) s.flight = null; return r; };
    const p2 = p.then(done, (e) => {
        probe.log.error('mhd: ' + String(e && e.message || e));
        return done(result('refused', 'The check stopped on an error. Nothing more was sent.'));
    });
    s.flight = p2;
    // (a run that ended before this line, e.g. a refusal, has not cleared flight: p2 is still pending here, so it will)
    return p2;
}

/** why nothing may be sent right now (plain words), or null; moving: the speed is not looked at (watch()) */
function notNow(s, moving) {
    let v, speed;
    try { v = s.vehicle(); speed = s.speedKmh(); } catch (e) { return 'The car\'s state could not be read. Nothing was sent.'; }
    if (typeof v !== 'number' || v !== v) return 'The car has not said whether the ignition is on. Nothing was sent.';
    if (v !== IGNITION_ON && v !== DRIVING_READY) { s.known = null; return 'Switch the ignition on first. Nothing was sent.'; }
    if (moving) return null;
    if (typeof speed !== 'number' || speed !== speed) return 'The car\'s speed is not known. Nothing was sent.';
    if (speed !== 0) return 'Stop the car first. Nothing was sent.';
    return null;
}

/** a reply -> { nrc } (a refusal of this service), { pending } or null (not a refusal) */
function refusal(reply, sid) {
    if (reply[0] !== NEGATIVE || reply.length !== 3 || reply[1] !== sid) return null;
    return reply[2] === PENDING ? { pending: true } : { nrc: reply[2] };
}

function runOnce(probe, s, auto) {
    const log = probe.log;
    const t = s.now();
    if (t < s.holdUntil) {
        return Promise.resolve(result('refused', 'The engine computer was busy or did not answer. Try again in ' + Math.ceil((s.holdUntil - t) / 1000) + ' seconds. Nothing was sent.'));
    }
    if (auto && s.off) return Promise.resolve(result('refused', 'The map watch has stopped. Run the check in Settings. Nothing was sent.'));
    if (s.lastEnd !== null && t - s.lastEnd < (auto ? WATCH_SPACING_MS : SPACING_MS)) {
        return Promise.resolve(result('refused', 'Wait a few seconds between checks. Nothing was sent.'));
    }
    const why = notNow(s, auto);
    if (why) return Promise.resolve(result('refused', why));

    const run = { sent: { software: false, map: false }, softwareKnown: null, auto: !!auto };
    s.run = run;
    let rpm = null;
    try { rpm = s.rpm(); } catch (e) { rpm = null; }
    if (!auto) log.info('mhd: check started (car state ' + s.vehicle() + ', speed 0, engine speed ' + (typeof rpm === 'number' ? Math.round(rpm) : 'not known') + ')');

    const part = {};
    const end = (r) => {
        s.run = null;
        s.lastEnd = s.now();
        const line = 'mhd: ' + r.step + ' - ' + r.message + (r.raw.f101 ? ' [' + r.raw.f101 + ']' : '') + (r.raw.mem ? ' [' + r.raw.mem + ']' : '');
        if (!auto) {
            log.info(line);
            if (r.ok) { s.fails = 0; s.off = false; }
        } else if (r.ok) s.fails = 0;
        else {
            // the watch says nothing while it works: only its bad ends are written down
            s.fails++;
            if (r.softwareKnown === false || s.fails >= WATCH_FAILS) s.off = true;
            log.warn(line + (s.off ? ' (map watch stopped)' : ''));
        }
        return r;
    };
    /** request 2 and its end; id: the recognised software */
    const readMap = (id) => {
        const again = notNow(s, auto);
        if (again) return end(result('map', 'Engine software ' + id + ' recognised. ' + again.replace('Nothing was sent.', 'The map was not read.'), part));
        return ask('map', 'map read').then((m) => {
            if (m.raw) part.mem = m.raw;
            if (m.fail) return end(result('map', 'Engine software ' + id + ' recognised. ' + m.fail, part));
            const v = m.reply;
            if (v.length !== 2 || v[0] !== 0x63 || v[1] > HIGHEST_MAP) {
                return end(result('map', 'Engine software ' + id + ' recognised. Unexpected reply to the map read (' + m.raw + '), so no map is shown.', part));
            }
            part.map = v[1] + 1;
            return end(result('done', 'Engine software ' + id + ' recognised. Map read answered: map ' + part.map + '.', part));
        });
    };
    const hold = () => { s.holdUntil = s.now() + BACKOFF_MS; };
    /** one request and what came of it: { reply } or { fail: message } (back-off already set where it applies) */
    const ask = (which, what) => {
        const sid = REQUESTS[which][0];
        let sent;
        try { sent = probe.request(DME, REQUESTS[which]); } catch (e) { return Promise.resolve({ fail: String(e && e.message || e).replace(/^mhd: /, '') }); }
        return sent.then((got) => {
            const reply = toBytes(got);
            if (!reply || !reply.length) {
                hold();
                return { fail: 'The engine computer gave no usable answer to the ' + what + '. Nothing more was asked.' };
            }
            const raw = hexOf(reply);
            const no = refusal(reply, sid);
            if (no && no.pending) {
                hold();
                return { raw: raw, fail: 'The engine computer asked for more time and no answer followed (' + raw + '). Nothing more was asked.' };
            }
            if (no) {
                if (no.nrc === BUSY || no.nrc === NOT_NOW) hold();
                return { raw: raw, fail: 'The engine computer refused the ' + what + ' (' + raw + '). Nothing more was asked.' };
            }
            return { raw: raw, reply: reply };
        }, (e) => {
            hold();
            const timeout = !!e && e.code === 'timeout';
            if (!timeout) log.warn('mhd: ' + String(e && e.message || e));
            return { fail: timeout ? 'The engine computer did not answer the ' + what + '. Nothing more was asked.'
                : 'The ' + what + ' could not be sent. Nothing more was asked.' };
        });
    };

    // the watch: a software answer of this ignition, not older than KNOWN_MS, stands in for request 1
    if (auto && s.known && t - s.known.at < KNOWN_MS) {
        run.softwareKnown = true;
        part.software = [s.known.id]; part.softwareKnown = true;
        return Promise.resolve().then(() => readMap(s.known.id));
    }
    return ask('software', 'software question').then((a) => {
        if (a.raw) part.f101 = a.raw;
        if (a.fail) return end(result('software', a.fail, part));
        const r = a.reply;
        if (r.length <= 3 || r[0] !== 0x62 || r[1] !== 0xF1 || r[2] !== 0x01) {
            return end(result('software', 'Unexpected reply to the software question (' + a.raw + '). Nothing more was asked.', part));
        }
        const sw = parseSoftware(r);
        part.software = sw.ids;
        part.softwareKnown = sw.known;
        run.softwareKnown = sw.known;
        if (!sw.known) {
            s.known = null;
            return end(result('software', 'Software not recognised: ' + (sw.ids.length ? sw.ids.join(', ') : 'none found') + '. The map was not read.', part));
        }
        const id = KNOWN_SOFTWARE.filter((k) => sw.ids.indexOf(k) >= 0)[0];
        s.known = { id: id, at: s.now() };
        return readMap(id);
    });
}

/**
 * The kit's Diag (kit/runtime/diag.js) as a send(target, bytes, timeoutMs) for MhdProbe. Written from reading it:
 *   diag.physical(target, sid, data, timeoutMs, accept, opts) resolves with the DME's reply bytes, with null when
 *   none came in time or when its sleep guard held the request back (diag.parked()), and rejects when the head
 *   unit's transport would not take the request. "Response pending" (7F xx 78) is dealt with inside it and never
 *   comes out as the reply. Every app on the head unit hears every frame, so accept() picks ours: the positive
 *   answer to this service (for 22: with F1 01 echoed) or a refusal of this service.
 * It checks the whitelist again, so it cannot be used to send anything else either. The transport's own retry on
 * "busy" is switched off (maxRetries 0): one request, once.
 */
function fromDiag(diag) {
    if (!diag || typeof diag.physical !== 'function') throw new Error('mhd: no diagnostic link');
    const fail = (code, text) => { const e = new Error(text); e.code = code; return e; };
    return function send(target, bytes, timeoutMs) {
        let which, out;
        try { which = allowedRequest(target, bytes); out = REQUESTS[which].slice(); } catch (e) { return Promise.reject(e); }
        if (diag.available === false) return Promise.reject(fail('link', 'the diagnostic link is not up'));
        if (typeof diag.parked === 'function' && diag.parked()) return Promise.reject(fail('held', 'the car is going to sleep'));
        const sid = out[0], data = out.slice(1), ms = timeoutMs > 0 ? timeoutMs : REPLY_MS;
        const accept = which === 'software'
            ? (u) => (u[0] === 0x62 && u[1] === 0xF1 && u[2] === 0x01) || (u[0] === NEGATIVE && u[1] === sid)
            : (u) => u[0] === 0x63 || (u[0] === NEGATIVE && u[1] === sid);
        return Promise.resolve()
            .then(() => diag.physical(DME, sid, data, ms, accept, { maxRetries: 0, callTimeoutMs: ms * 2, pendingTimeoutMs: ms, hardTimeoutMs: ms * 4 }))
            .then((reply) => {
                if (!reply || !reply.length) throw fail('timeout', 'no answer');
                return reply;
            });
    };
}

module.exports = { MhdProbe, fromDiag, parseSoftware, KNOWN_SOFTWARE, DME };
