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

const DEFAULT_SOCKET = '/dev/shm/cluster-render/render.sock';

/** Start drawing: once, from background() when the car starts the app or from start() when it is opened first. */
function boot(ctx) {
    try {
        const cfg = (ctx.spec && ctx.spec.config) || {};
        const log = ctx.log;
        const car = new Car(log, { tankLitres: cfg.tankLitres });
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
                Promise.resolve(ctx.signals.watch(iface, '1', w[iface], log))
                    .then((s) => log.info('signal ' + iface.split('.').pop() + (s && s.error ? ': ' + s.error : ' subscribed')))
                    .catch((e) => log.warn('signal ' + iface + ': ' + (e && e.message || e)));
            } catch (e) { log.warn('signal ' + iface + ': ' + (e && e.message || e)); }
        });
        app.start();
        process.on('exit', () => { try { app.stop(); } catch (e) { /* exiting anyway */ } });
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
        const app = ctx.background || boot(ctx);
        // the page: the theme picker (page.js); the rest of the settings are the kit's sheet, on the bar's button
        try {
            const maps = {};
            Object.keys(themes).forEach((id) => { if (themes[id].map) maps[id] = true; });
            new Page(ctx, { maps: maps, status: () => (app ? app.status() : 'Could not start: see the log') }).start();
        } catch (e) { ctx.log.error('page: ' + (e && e.stack || e)); }
    },
});
