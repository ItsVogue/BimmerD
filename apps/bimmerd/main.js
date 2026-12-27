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
const { BlackBox } = require('./blackbox.js');

// the project's report form (tools/package.py writes it into the repository: .github/ISSUE_TEMPLATE/report.yml)
const REPORT_URL = 'https://github.com/ItsVogue/BimmerD/issues/new';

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
 * Settings > Send report and Full report: the black box as a link to the report form (report.js) and as QR codes a phone camera reads as they are (the kit's QR log sheet with plain
 * text), so a drive that went wrong can be sent as photos with no cable and no SSH. Only where the kit draws the
 * settings; the record itself is kept either way (<dataDir>/blackbox.log).
 */
function reportRow(ctx, box, app) {
    if (typeof ctx.settingsRow !== 'function') return;
    const { qrLogSheet } = require('./kit/qrlog');
    const send = require('./report.js');
    const cfg = (ctx.spec && ctx.spec.config) || {}, base = cfg.reportUrl || REPORT_URL, ver = ctx.spec.version;
    // Send report: one code, a link to the report form on GitHub with the short report filled in (report.js)
    ctx.settingsRow({
        label: 'Send report',
        value: () => box.headline(),
        open: () => send.sendSheet({ url: () => send.link(base, ver, box.brief(app.status(), (text) => Buffer.byteLength(send.enc(text)) <= send.room(base, ver))) }),
    });
    ctx.settingsRow({
        label: 'Full report',
        value: 'Every line, as codes to photograph',
        open: () => qrLogSheet({
            text: () => box.report(app.status()), plain: true, app: 'Bimmer\'D', version: ctx.spec.version, title: 'Full report',
            help: ['What the app saw on the cluster:', 'themes, restarts, refusals, locks.', 'Scan or photograph every page.'],
        }),
    });
}

/**
 * The MHD check: the Settings row "MHD map check" switched on asks the engine computer, once, which software it runs
 * and (on the two known softwares only) which MHD map is active: two reads, nothing written, car standing still with
 * the ignition on (mhd.js has every guard). Nothing diagnostic is even set up until the row is first switched on.
 * The answer is the page's status line for two minutes and is kept in mhd-check.json beside the app's settings.
 */
function mhdCheck(ctx, car, app, log) {
    let probe = null, starting = null;
    const say = (text) => { app.note = { text: 'MHD check: ' + text, until: Date.now() + 120000 }; log.info('MHD check: ' + text); };
    const make = () => {
        if (probe) return Promise.resolve(probe);
        if (starting) return starting;
        const Diag = require('./kit/diag').Diag;
        const diag = new Diag(ctx.signals, log);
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
        make().then((p) => p.run()).then((r) => {
            say(r.message);
            try { if (ctx.dataDir) fs.writeFileSync(path.join(ctx.dataDir, 'mhd-check.json'), JSON.stringify({ at: new Date().toISOString(), result: r }, null, 1)); }
            catch (e) { log.warn('MHD check: not saved: ' + (e && e.message || e)); }
        }).catch((e) => say('could not run (' + (e && e.message || e) + '). Nothing was read.'));
    };
    ctx.settings.onChange(() => {
        try {
            if (ctx.settings.get('mhdCheck') !== true) return;
            ctx.settings.set('mhdCheck', false, 'app');        // a button, not a state: it never stays on, and never runs at start
            run();
        } catch (e) { log.warn('MHD check: ' + (e && e.message || e)); }
    });
    // left on by an app that stopped mid-press: off, without running
    try { if (ctx.settings.get('mhdCheck') === true) ctx.settings.set('mhdCheck', false, 'app'); } catch (e) { /* stays */ }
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
                // (the cluster's own values, fuel, range and units among them, are not always sent on change: read once a minute too; fuel and range move slowly)
                Promise.resolve(ctx.signals.watch(iface, '1', w[iface], ctx.log, /KombiIF$/.test(iface) ? { pollMs: 60000 } : undefined))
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
        try { mhdCheck(ctx, car, app, log); } catch (e) { log.warn('MHD check not available: ' + (e && e.message || e)); }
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
