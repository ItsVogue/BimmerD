'use strict';
/**
 * live.js - engine oil pressure and lambda (for AFR), read from the engine computer (DME, diagnostic address 12 hex)
 * for the themes.
 *
 * The car's signal service has neither, so they are asked for the way a diagnostic tester reads them.
 * IT NEVER CHANGES ANYTHING ON THE CAR. The file holds five requests, all ReadDataByIdentifier, and no way to
 * build a sixth:
 *
 *   22 44 36  ->  62 44 36 hi lo     oil pressure, absolute, 1 hPa a step          (I_DRUCK_OEL_IST_ABS)
 *   22 42 01  ->  62 42 01 hi lo     ambient pressure, 0.0390625 hPa a step        (IPUMG)
 *   22 58 89  ->  62 58 89 hi lo     lambda, 1/4096 a step, FFFF = no reading      (ILAG1)
 *   22 4A 49  ->  62 4A 49 hi lo     ignition angle of cylinder 1, signed, 0.1 degree a step      (IZWZ1)
 *   22 58 14  ->  62 58 14 hi lo     accelerator pedal, signed, 0.0122 % a step                   (FAHRPEDWINKEL_NORM)
 *
 * The last two are read only while poll(true) is called (the caller: engine speed 2500 and up) and are not shown:
 * they are for the app's trace of hard pulls (car/main.js), to learn what MHD's anti-lag looks like.
 *
 * Both are what upstream's Live Data app reads on the G series' B38 / B48 / B58 engine computers (its catalog
 * DME8FF_R; ref/idrive7-apps/apps/live_data/useful.js: "Oil pressure" = 4436 - 4201). What is shown is the
 * difference: what the pump makes, 0 with the engine off.
 *
 * The guards:
 *   - Whitelist: what is about to leave is compared, as text, with the two strings above; anything else throws.
 *   - Only when asked: nothing is sent unless poll() is called. No timer in this file. One poll, one request.
 *   - Ignition on: the car's state must be 7 or 10, else nothing is sent.
 *   - Pace: no sooner than 450 ms after the last request; the ambient pressure once a minute, else oil and
 *     lambda in turn (each about once a second).
 *   - Plausible or nothing: ambient outside 600..1100 hPa or oil outside 300..15000 hPa is another engine
 *     computer's meaning of these numbers: nothing is shown, and after three of those that reading stops for
 *     good. Lambda outside 0.4..8 likewise.
 *   - Refusals: "not supported" (7F 22 31 / 11 / 12) stops that reading for good. No answer, busy or anything else: nothing
 *     for 30 s; five of those in a row and it stops for good. "For good" is until the app starts again.
 *
 *   const live = new Live({ send, log, now, vehicle });      // send as mhd.js's: (target, bytes, timeoutMs) -> Promise of bytes
 *   live.poll() -> Promise of { oilBar } or { lambda } when there is a new reading, else null. Never rejects.
 *   live.off        true once it has stopped for good;  live.why  why, in plain words
 *
 * Node 8: promises only, nothing newer than ES2017.
 */
const DME = 0x12;
const REQUESTS = { oil: Object.freeze([0x22, 0x44, 0x36]), ambient: Object.freeze([0x22, 0x42, 0x01]), lambda: Object.freeze([0x22, 0x58, 0x89]),
    ign: Object.freeze([0x22, 0x4A, 0x49]), pedal: Object.freeze([0x22, 0x58, 0x14]) };
const ALLOWED = Object.freeze({ oil: '224436', ambient: '224201', lambda: '225889', ign: '224A49', pedal: '225814' });
const CALM = ['oil', 'lambda'], HOT = ['ign', 'pedal', 'ign', 'oil', 'ign', 'pedal', 'ign', 'lambda'];
const NAME = { oil: 'oil pressure', lambda: 'lambda', ign: 'ignition angle', pedal: 'pedal' };
const PACE_MS = 450, HOT_PACE_MS = 200, AMBIENT_MS = 60000, BACKOFF_MS = 30000, REPLY_MS = 1500;
const BAD_ENDS = 5, ODD_VALUES = 3;
const IGNITION_ON = 7, DRIVING_READY = 10;
const NEGATIVE = 0x7F;
const UNSUPPORTED = [0x11, 0x12, 0x31];

function hexOf(bytes) { return Buffer.from(bytes).toString('hex').toUpperCase(); }
function toBytes(b) {
    if (!b || typeof b === 'string' || typeof b.length !== 'number') return null;
    const out = Array.prototype.slice.call(b);
    return out.every((x) => typeof x === 'number' && x >= 0 && x <= 255 && Math.floor(x) === x) ? out : null;
}
/** 'oil', 'ambient' or 'lambda' for the three requests to the DME, a throw for everything else. */
function allowedRequest(target, bytes) {
    const b = toBytes(bytes);
    if (target !== DME || !b || !b.length) throw new Error('live: request not allowed');
    const text = hexOf(b);
    if (text === ALLOWED.oil) return 'oil';
    if (text === ALLOWED.ambient) return 'ambient';
    if (text === ALLOWED.lambda) return 'lambda';
    if (text === ALLOWED.ign) return 'ign';
    if (text === ALLOWED.pedal) return 'pedal';
    throw new Error('live: request not allowed (' + text + ')');
}

function Live(opts) {
    const o = opts || {};
    if (typeof o.send !== 'function' || typeof o.vehicle !== 'function') throw new Error('live: send and vehicle are needed');
    const log = o.log || {};
    this.log = { info: (m) => { if (log.info) log.info(m); }, warn: (m) => { if (log.warn) log.warn(m); } };
    this._send = o.send;
    this.now = typeof o.now === 'function' ? o.now : () => Date.now();
    this.vehicle = o.vehicle;
    this.off = false; this.why = '';
    this.busy = false;
    this.lastAt = null;         // when the last request left
    this.holdUntil = 0;
    this.ambient = null;        // hPa, and when it was read
    this.ambientAt = null;
    this.bad = 0;
    this.odd = { oil: 0, lambda: 0, ign: 0, pedal: 0 };
    this.dead = { oil: false, lambda: false, ign: false, pedal: false };      // a reading this engine computer does not have
    this.turn = 0;
    this.said = false;
}

Live.prototype._stop = function (why) {
    if (this.off) return;
    this.off = true; this.why = why;
    this.log.warn('engine readings stopped: ' + why);
};

/** One request, if it is time for one. -> Promise of { oilBar } or null. */
Live.prototype.poll = function (hot) {
    const t = this.now();
    if (this.off || this.busy || t < this.holdUntil) return Promise.resolve(null);
    if (this.lastAt !== null && t - this.lastAt < (hot ? HOT_PACE_MS : PACE_MS)) return Promise.resolve(null);
    let v;
    try { v = this.vehicle(); } catch (e) { return Promise.resolve(null); }
    if (v !== IGNITION_ON && v !== DRIVING_READY) return Promise.resolve(null);
    let which;
    if (!this.dead.oil && (this.ambient === null || t - this.ambientAt >= AMBIENT_MS)) which = 'ambient';
    else {
        // the next reading in turn that this engine computer has
        const seq = hot ? HOT : CALM;
        for (let i = 0; i < seq.length && !which; i++) { const w = seq[this.turn++ % seq.length]; if (!this.dead[w]) which = w; }
        if (!which) return Promise.resolve(null);
    }
    const kind = which === 'ambient' ? 'oil' : which;
    const drop = (why) => {
        this.dead[kind] = true;
        this.log.warn('engine readings: no ' + NAME[kind] + ': ' + why);
        if (this.dead.oil && this.dead.lambda) this._stop('this engine computer has neither reading');
        return null;
    };
    const out = REQUESTS[which].slice();
    let sent;
    try {
        if (allowedRequest(DME, out) !== which) throw new Error('live: request not allowed');
        this.busy = true; this.lastAt = t;
        sent = Promise.resolve().then(() => this._send(DME, out, REPLY_MS));
    } catch (e) { this.busy = false; this._stop(String(e && e.message || e)); return Promise.resolve(null); }
    const failed = (what) => {
        this.holdUntil = this.now() + BACKOFF_MS;
        if (++this.bad >= BAD_ENDS) this._stop(what + ', ' + BAD_ENDS + ' times in a row');
        return null;
    };
    return sent.then((got) => {
        this.busy = false;
        const r = toBytes(got);
        if (!r || !r.length) return failed('no usable answer');
        if (r[0] === NEGATIVE) {
            if (r.length === 3 && r[1] === 0x22 && UNSUPPORTED.indexOf(r[2]) >= 0) return drop('not supported (' + hexOf(r) + ')');
            return failed('refused (' + hexOf(r) + ')');
        }
        if (r.length !== 5 || r[0] !== 0x62 || r[1] !== out[1] || r[2] !== out[2]) return failed('unexpected answer (' + hexOf(r) + ')');
        this.bad = 0;
        const raw = r[3] * 256 + r[4];
        const odd = (what) => (++this.odd[kind] >= ODD_VALUES ? drop(what + ' is not a plausible value') : null);
        if (which === 'ign' || which === 'pedal') {
            const signed = raw > 32767 ? raw - 65536 : raw;
            if (which === 'ign') { const deg = signed * 0.1; return deg < -60 || deg > 70 ? odd('ignition angle ' + deg.toFixed(1)) : { ignDeg: deg }; }
            const pct = signed * 0.01220703;
            return pct < -5 || pct > 130 ? odd('pedal ' + pct.toFixed(0) + ' %') : { pedal: Math.max(0, Math.min(100, pct)) };
        }
        if (which === 'lambda') {
            if (raw === 0xFFFF) return null;            // no reading just now (engine off, sensor not ready)
            const lam = raw / 4096;
            // up to 16 (the top of the scale) is real: the probe in plain air with the engine off, or the fuel cut
            // off on the overrun (13.56 on a G20 M340i, 2026-12-28, which the old limit of 8 took for a fault)
            if (lam < 0.4) return odd('lambda ' + lam.toFixed(2));
            this.odd.lambda = 0;
            if (!this.saidLam) { this.saidLam = true; this.log.info('engine readings: lambda ' + lam.toFixed(3)); }
            return { lambda: lam };
        }
        if (which === 'ambient') {
            const hpa = raw * 0.0390625;
            if (hpa < 600 || hpa > 1100) return odd('ambient pressure ' + Math.round(hpa) + ' hPa');
            this.ambient = hpa; this.ambientAt = this.now();
            return null;
        }
        if (raw < 300 || raw > 15000) return odd('oil pressure ' + raw + ' hPa');
        this.odd.oil = 0;
        const bar = Math.max(0, (raw - this.ambient) / 1000);
        if (!this.said) { this.said = true; this.log.info('engine readings: oil pressure ' + raw + ' hPa absolute, ambient ' + Math.round(this.ambient) + ' hPa: ' + bar.toFixed(2) + ' bar'); }
        return { oilBar: bar };
    }, (e) => {
        this.busy = false;
        // the link not up, or held back so the car can sleep: wait, and it is nobody's failure
        if (e && (e.code === 'held' || e.code === 'link')) { this.holdUntil = this.now() + BACKOFF_MS; return null; }
        return failed(e && e.code === 'timeout' ? 'no answer' : 'could not be sent');
    });
};

/** The kit's Diag as a send() for Live: the whitelist checked again, one request, no retry (as mhd.js fromDiag). */
function fromDiag(diag) {
    if (!diag || typeof diag.physical !== 'function') throw new Error('live: no diagnostic link');
    const fail = (code, text) => { const e = new Error(text); e.code = code; return e; };
    return function send(target, bytes, timeoutMs) {
        let which, out;
        try { which = allowedRequest(target, bytes); out = REQUESTS[which].slice(); } catch (e) { return Promise.reject(e); }
        if (diag.available === false) return Promise.reject(fail('link', 'the diagnostic link is not up'));
        if (typeof diag.parked === 'function' && diag.parked()) return Promise.reject(fail('held', 'the car is going to sleep'));
        const ms = timeoutMs > 0 ? timeoutMs : REPLY_MS;
        const accept = (u) => (u[0] === 0x62 && u[1] === out[1] && u[2] === out[2]) || (u[0] === NEGATIVE && u[1] === 0x22);
        return Promise.resolve()
            .then(() => diag.physical(DME, out[0], out.slice(1), ms, accept, { maxRetries: 0, callTimeoutMs: ms * 2, pendingTimeoutMs: ms, hardTimeoutMs: ms * 4 }))
            .then((reply) => { if (!reply || !reply.length) throw fail('timeout', 'no answer'); return reply; });
    };
}

/**
 * The trace of hard pulls. feed(t, reading, snap) with every reading poll(true) gives; a line goes to say() when an
 * ignition angle arrives while the pedal is at 50 % or more, or at 15 % or more with the timing behind top dead centre. At most `max`
 * lines a run and `gapMs` apart. snap() -> { rpm, kmh, boostBar, lambda } (null for what is not known).
 */
function Pulls(say, max, gapMs) {
    this.say = say; this.max = max || 80; this.gapMs = gapMs || 400;
    this.n = 0; this.at = null; this.ign = null; this.ped = null;
}
Pulls.prototype.feed = function (t, r, snap) {
    if (!r) return;
    if (typeof r.pedal === 'number') this.ped = { v: r.pedal, at: t };
    if (typeof r.ignDeg !== 'number') return;
    const ign = r.ignDeg, ped = this.ped && t - this.ped.at < 2500 ? this.ped.v : null;
    if (this.n >= this.max || (this.at !== null && t - this.at < this.gapMs)) return;
    // the pedal has to be down: with the foot off, the overrun pulls the timing back to -14 or so on its own
    if (ped === null || !(ped >= 50 || (ped >= 15 && ign < 0))) return;
    let c = {};
    try { c = snap() || {}; } catch (e) { c = {}; }
    const num = (x, d) => (typeof x === 'number' && isFinite(x) ? x.toFixed(d) : '-');
    this.n++; this.at = t;
    this.say('pull rpm ' + num(c.rpm, 0) + ' kmh ' + num(c.kmh, 0) + ' boost ' + num(c.boostBar, 2) + ' ign ' + ign.toFixed(1)
        + ' ped ' + num(ped, 0) + ' lam ' + num(c.lambda, 2) + (this.n === this.max ? ' (last line of this run)' : ''));
};

module.exports = { Live: Live, fromDiag: fromDiag, DME: DME, Pulls: Pulls };
