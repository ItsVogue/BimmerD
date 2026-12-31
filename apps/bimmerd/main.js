'use strict';
/**
 * Bimmer'D on the car: the entry the MGU App Kit runs.
 *
 * The centre screen is the app's own page (page.js, a canvas screen): the themes with their pictures, tap one to
 * show it. Units, clock, start with the car, the start-up sweep and the four "BMW ..." rows are the kit's settings
 * sheet, on the bar's Settings button (tools/package.py). runner.js reads every setting through get() on each tick
 * (car.js prefs()), so a change shows at once without a listener. Everything
 * else is on the instrument cluster. The app keeps drawing after its page is closed, and with "Start with the car"
 * it draws without the page ever being opened (app.json "autostart").
 *
 * Nothing here may throw or exit: the car counts an exit as a crash and uninstalls an app that does it twice.
 * Plain Node 8 (the car's 8.16.2).
 */
const path = require('path');
const mgu = require('./kit/mgu');
const { Engine } = require('./engine.js');
const themes = require('./themes.js');
const Car = require('./car.js');
const App = require('./runner.js');     // (the build names main.js app.js)
const artpack = require('./artpack.js');
const Page = require('./page.js');

const fs = require('fs');
const { MhdProbe, fromDiag } = require('./mhd.js');
const liveJs = require('./live.js');
const { BlackBox } = require('./blackbox.js');

// the project's report form (tools/package.py writes it into the repository: .github/ISSUE_TEMPLATE/report.yml)
const REPORT_URL = 'https://github.com/ItsVogue/BimmerD/issues/new';
const RENDER_LOG = '/var/opt/cluster-render/log/cluster-render.log';
const DRIVE_LOOK_MS = 2000, DRIVE_SETTLE_MS = 20000;

/**
 * The black box keeps its record by drive (blackbox.js): the app starting begins one, and where the head unit stays up
 * between drives the car going off and coming on again does. This writes those two lines as the car's state changes
 * (looked at every 2 s; not in the first 20 s, while the car's state is still arriving).
 */
function driveMarks(car, box) {
    const began = Date.now();
    let off = null;
    const t = setInterval(() => {
        try {
            if (Date.now() - began < DRIVE_SETTLE_MS) return;
            const now = car.vehicle() === 'drop';
            if (off !== null && now !== off) box.add('I', now ? 'drive ended' : 'drive started');
            off = now;
        } catch (e) { /* looked at again */ }
    }, DRIVE_LOOK_MS);
    if (t.unref) t.unref();
    return t;
}

/** The car's state in a few words, for the black box's lines (blackbox.js): only what the car has sent. */
function snapshot(car) {
    const v = car.v || {}, h = car.have || {}, out = [String(car.mode || '?')];
    if (h.speedKmh) out.push(Math.round(v.speedKmh) + 'km/h');
    if (h.rpm) out.push(Math.round(v.rpm) + 'rpm');
    if (h.oilC) out.push('oil ' + Math.round(v.oilC) + 'C');
    out.push('car ' + car.vehicle());
    return out.join(' ');
}

/**
 * Settings > Send report: the black box as a trouble code short enough to type (the row shows it; blackbox.js
 * codeLine()) and, on the row's sheet, as one QR code linking to the report form with the code and the short report
 * filled in (report.js). No cable and no SSH. Only where the kit draws the settings; the record itself is kept
 * either way (<dataDir>/blackbox.log).
 */
function reportRow(ctx, box, app) {
    if (typeof ctx.settingsRow !== 'function') return;
    const send = require('./report.js');
    const cfg = (ctx.spec && ctx.spec.config) || {}, base = cfg.reportUrl || REPORT_URL, ver = ctx.spec.version;
    ctx.settingsRow({
        label: 'Send report',
        value: () => box.codeLine(3),
        open: () => send.sendSheet({
            code: () => box.codeLine(4),
            codes: () => box.codes(),
            // Save to USB: everything kept (the last 3 drives) with the ends of the app's and the display service's logs, as one text file
            save: () => send.saveUsb({
                text: () => box.full(app.status()),
                logs: [{ name: 'App log', file: path.join(ctx.dataDir, ctx.spec.id + '.log') }, { name: 'Display service log', file: cfg.renderLog || RENDER_LOG }],
            }).then((r) => { box.add('I', 'save to USB: ' + r.line); return r; }),
            url: () => { const code = box.codeLine(4); return send.link(base, ver, box.brief(app.status(), (text) => Buffer.byteLength(send.enc(text)) <= send.room(base, ver, code)), code); },
        }),
    });
}

/**
 * MHD (mhd.js has every guard; two reads, nothing is ever written to the car):
 *   - Settings > "MHD map check" (a row of our own, where the kit draws the settings): a card that shows the last
 *     answer where it was asked for, and a "Check now" button. Car standing still, ignition on.
 *   - Settings > "MHD map in Sport modes" (off until the owner switches it on): while a theme is up in Sport or
 *     Sport Plus the active map is read every WATCH_MS and handed to the themes as state.tune. A reading older
 *     than three reads is no longer shown (car.js state()).
 * Nothing diagnostic is set up until one of the two is first used. The last check is kept in mhd-check.json.
 */
const WATCH_MS = 30000, QUIET_MS = 700;      // QUIET_MS: the line is left alone this long between an engine reading and a map read
function mhdCheck(ctx, car, app, log) {
    let probe = null, starting = null, diag = null, lastWatch = 0, warned = false;
    // one request at a time on the line: `hold` keeps the engine readings back while the map watch has its turn (the
    // transport turns a second request away while one is out, and three such ends would stop the watch)
    let hold = false, lastSaid = '', wasOn = null, waits = 0, good = 0, watchEnd = 0;
    let live = null, liveSaid = false;
    const seen = { text: 'Not checked yet', software: null };
    const say = (text) => { seen.text = text; app.note = { text: 'MHD check: ' + text, until: Date.now() + 120000 }; log.info('MHD check: ' + text); };
    const take = (r) => {
        if (r.softwareKnown && r.software.length) seen.software = r.software[r.software.length - 1];
        if (r.ok) { if (!car.tune || car.tune.map !== r.map) log.info('MHD map: ' + r.map); car.tune = { map: r.map, at: car.now() }; }
    };
    const make = () => {
        if (probe) return Promise.resolve(probe);
        if (starting) return starting;
        const Diag = require('./kit/diag').Diag;
        diag = new Diag(ctx.signals, log);
        starting = Promise.resolve(diag.init()).then(() => {
            if (diag.error) throw new Error(diag.error);
            probe = new MhdProbe({
                send: fromDiag(diag), log: log,
                vehicle: () => (typeof car.condition === 'number' ? car.condition : null),
                speedKmh: () => (car.have.speedKmh ? car.v.speedKmh : null),
                rpm: () => (car.have.rpm ? car.v.rpm : null),
            });
            return probe;
        });
        starting.catch(() => { starting = null; });
        return starting;
    };
    const run = () => {
        say('asking the engine computer...');
        hold = true;
        return make().then((p) => { diag.quiet = false; return p.run(); }).then((r) => {
            hold = false;
            say(r.message); take(r);
            try { if (ctx.dataDir) fs.writeFileSync(path.join(ctx.dataDir, 'mhd-check.json'), JSON.stringify({ at: new Date().toISOString(), result: r }, null, 1)); }
            catch (e) { log.warn('MHD check: not saved: ' + (e && e.message || e)); }
            return null;
        }).catch((e) => { hold = false; say('could not run (' + (e && e.message || e) + '). Nothing was read.'); return null; });
    };
    // the map watch: this timer sends nothing itself, it only asks mhd.js, which decides
    const tick = (again) => {
        try {
            if (again === true) hold = false;           // our own wait for a quiet line: decided afresh below
            const on = ctx.settings.get('mhdMap') === true;
            if (on !== wasOn) { wasOn = on; log.info('MHD map watch: ' + (on ? 'on' : 'off')); }
            if (!on) { car.tune = null; return; }
            if (app.paused || app.shown === null || (car.mode !== 'sport' && car.mode !== 'sportplus')) return;
            const now = Date.now();
            if (hold || now - lastWatch < WATCH_MS) return;
            if (probe && probe.waitMs() > 0) return;        // backing off after a miss: asked again as soon as that is over
            hold = true;                                    // the engine readings wait from here on
            // the one that is out finishes, and the line then rests: a request sent right behind another was turned
            // away or left unanswered on the car (2026-12-30 log). Ten seconds of that at most.
            if (live && (live.busy || (live.lastAt !== null && now - live.lastAt < QUIET_MS)) && waits++ < 40) { setTimeout(() => tick(true), 250); return; }
            waits = 0;
            lastWatch = now;
            make().then((p) => { diag.quiet = true; return p.watch(); }).then((r) => {
                diag.quiet = false; hold = false; watchEnd = Date.now();
                take(r);
                if (r.step !== 'refused') seen.text = r.message;
                // every different ending once, so a log says why no map is shown
                if (!r.ok && r.message !== lastSaid) { lastSaid = r.message; log.info('MHD map watch: ' + r.message + (r.step !== 'refused' ? ' (' + good + ' good reads before it)' : '')); }
                if (r.ok) { lastSaid = ''; good++; } else if (r.step !== 'refused') good = 0;
            }).catch((e) => { hold = false; watchEnd = Date.now(); if (diag) diag.quiet = false; if (!warned) { warned = true; log.warn('MHD map: ' + (e && e.message || e)); } });
        } catch (e) { /* next tick */ }
    };
    const timer = setInterval(tick, 5000);
    if (timer.unref) timer.unref();
    // Settings > "Oil pressure from the engine computer" (off until the owner switches it on): while a theme is up in
    // Sport or Sport Plus, live.js reads oil pressure and lambda about once a second each (three read-only identifiers,
    // its own guards) for the tiles that used to show 0-60 and top speed. This timer sends nothing itself.
    // the pull trace (live.js Pulls): at 2500 rpm and up the ignition angle and the pedal are read too, and lines go to
    // the app's log and the black box while the pedal is well down or the timing is pulled back. What MHD's anti-lag
    // looks like on this car is to be learned from these lines; nothing on the cluster uses them yet.
    const pulls = new liveJs.Pulls((m) => log.info(m));
    const snap = () => ({ rpm: car.v.rpm, kmh: car.have.speedKmh ? car.v.speedKmh : null, boostBar: car.have.boostBar ? car._boostBar() : null,
        lambda: car.lam && car.now() - car.lam.at < 5000 ? car.lam.v : null });
    const liveTick = () => {
        try {
            if (ctx.settings.get('engineLive') !== true) { car.oilP = null; car.lam = null; return; }
            if (app.paused || app.shown === null || (car.mode !== 'sport' && car.mode !== 'sportplus')) return;
            if (live && live.off) return;
            if (hold || (probe && probe.busy) || Date.now() - watchEnd < QUIET_MS) return;          // the MHD read has the line, or has just had it
            make().then(() => {
                if (!live) live = new liveJs.Live({ send: liveJs.fromDiag(diag), log: log, vehicle: () => (typeof car.condition === 'number' ? car.condition : null) });
                if (hold || (probe && probe.busy)) return null;
                diag.quiet = true;
                return live.poll(car.have.rpm === true && car.v.rpm >= 2500);
            }).then((r) => {
                if (r) pulls.feed(Date.now(), r, snap);
                if (r && r.oilBar !== undefined) car.oilP = { bar: r.oilBar, at: car.now() };
                if (r && r.lambda !== undefined) car.lam = { v: r.lambda, at: car.now() };
            })
                .catch((e) => { if (!liveSaid) { liveSaid = true; log.warn('engine readings: ' + (e && e.message || e)); } });
        } catch (e) { /* next tick */ }
    };
    const liveTimer = setInterval(liveTick, 250);       // live.js paces itself: 450 ms between requests, 200 ms in a pull
    if (liveTimer.unref) liveTimer.unref();
    if (typeof ctx.settingsRow === 'function') {
        const cardSheet = require('./kit/sheet').cardSheet;
        const fresh = () => (car.tune && car.now() - car.tune.at < 120000 ? car.tune.map : 0);
        ctx.settingsRow({
            label: 'MHD map check',
            value: () => (fresh() ? 'Map ' + fresh() : 'Open'),
            open: () => cardSheet({
                title: 'MHD map check',
                heading: 'MHD map check',
                subtitle: () => seen.text,
                rows: () => [['Active map', fresh() ? String(fresh()) : '--'], ['Engine software', seen.software || '--'],
                    ['In Sport modes', ctx.settings.get('mhdMap') === true ? 'Shown' : 'Off']],
                note: 'Park with the ignition on, then press Check now. Read only: nothing is written to the car.',
                actions: [{ label: 'Check now', primary: true, run: run }],
            }),
        });
    }
    return { run: run, tick: tick };
}

const DEFAULT_SOCKET = '/dev/shm/cluster-render/render.sock';

let running = null;         // the one App of this process (the kit can call background() and start() in either order, and again)

/** Start drawing: once, from background() when the car starts the app or from start() when it is opened first. */
function boot(ctx) {
    if (running) return running;
    try {
        const cfg = (ctx.spec && ctx.spec.config) || {};
        const car = new Car(ctx.log, { tankLitres: cfg.tankLitres });
        // the black box: what the app says about the cluster is also kept in a short record of its own (blackbox.js)
        let box = null, log = ctx.log;
        try {
            box = new BlackBox({ dir: ctx.dataDir, version: ctx.spec.version, snap: () => snapshot(car) });
            log = box.tee(ctx.log);
            box.add('I', 'app started, version ' + ctx.spec.version + ', node ' + process.version);
            driveMarks(car, box);
        } catch (e) { box = null; log = ctx.log; ctx.log.warn('black box: ' + (e && e.message || e)); }
        const sock = process.env.BIMMERD_SOCKET || cfg.socketPath || DEFAULT_SOCKET;
        const engine = new Engine(ctx.spec.id, sock, (s) => log.info(s), artpack.open(path.join(__dirname, 'art')));
        const app = new App({
            engine: engine, themes: themes, car: car, log: log, dataDir: ctx.dataDir,
            // the kit keeps "theme" for its own screens' colours, so ours is saved as "look"
            get: (key) => { try { return ctx.settings.get(key === 'theme' ? 'look' : key); } catch (e) { return undefined; } },
        });
        const w = car.watches();
        Object.keys(w).forEach((iface) => {
            try {
                // (the cruise control's display data is read every 5 s too: a set speed that does not change sends nothing, and one not heard for 15 s is no longer shown)
                // (the cluster's own values, fuel, range and units among them, are not always sent on change: read once a minute too; fuel and range move slowly)
                Promise.resolve(ctx.signals.watch(iface, '1', w[iface], ctx.log, /KombiIF$/.test(iface) ? { pollMs: 60000 } : /DisplayDataServer2?$/.test(iface) ? { pollMs: 5000 } : undefined))
                    .then((s) => ctx.log.info('signal ' + iface.split('.').pop() + (s && s.error ? ': ' + s.error : ' subscribed')))
                    .catch((e) => log.warn('signal ' + iface + ': ' + (e && e.message || e)));
            } catch (e) { log.warn('signal ' + iface + ': ' + (e && e.message || e)); }
        });
        app.start();
        // Stop all (the kit's red row in every app's Settings): nothing on the cluster while it is on
        try { if (ctx.onPanic) ctx.onPanic((on) => { app.paused = !!on; }); } catch (e) { log.warn('stop all: ' + (e && e.message || e)); }
        // the head unit closing the app: the theme comes down while the connection can still carry it
        try { if (ctx.app && ctx.app.on) ctx.app.on('shutdown', () => { try { app.stop(); } catch (e) { /* closing anyway */ } }); } catch (e) { /* no such event here */ }
        process.on('exit', () => { try { app.stop(); } catch (e) { /* exiting anyway */ } });
        try { app.mhd = mhdCheck(ctx, car, app, log); } catch (e) { log.warn('MHD check not available: ' + (e && e.message || e)); }
        try { if (box) reportRow(ctx, box, app); } catch (e) { ctx.log.warn('report row: ' + (e && e.message || e)); }
        running = app;
        return app;
    } catch (e) {
        // nothing drawn, but stay up
        ctx.log.error('failed to start: ' + (e && e.stack || e));
        return null;
    }
}

mgu.run({
    background(bg) {
        if (bg.settings.get('autoStart') === false) { bg.log.info('Start with the car is off: waiting to be opened'); return null; }
        return boot(bg);
    },
    start(ctx) {
        let app = running || ctx.background || null;
        // "Start with the car" off, and the car (not the driver) started the app: nothing is drawn until the page is opened
        let lazy = false;
        try {
            lazy = !app && String(ctx.app && ctx.app.startReason) === 'AUTOSTART' && ctx.settings.get('autoStart') === false
                && !!ctx.ui.onVisible && !ctx.ui.isVisible('MAIN');
        } catch (e) { lazy = false; }
        if (lazy) {
            ctx.log.info('Start with the car is off: waiting for the page to be opened');
            ctx.ui.onVisible((name, on) => { if (name === 'MAIN' && on && !app) { app = boot(ctx); ctx.bimmerd = app; } });
        } else if (!app) app = boot(ctx);
        ctx.bimmerd = app;      // for the bench (tools/carbench.js)
        // the page: the theme picker (page.js); the rest of the settings are the kit's sheet, on the bar's button
        try {
            const maps = {};
            Object.keys(themes).forEach((id) => { if (themes[id].map) maps[id] = true; });
            new Page(ctx, { maps: maps, status: () => (app ? app.status() : 'Could not start: see the log') }).start();
        } catch (e) { ctx.log.error('page: ' + (e && e.stack || e)); }
    },
});
