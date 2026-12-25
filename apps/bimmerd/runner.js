'use strict';
/**
 * The app, without the head unit around it: one theme on the cluster, fed from the car, twenty times a second.
 * main.js (the car) and the tests give it the same pieces.
 *
 *   const app = new App({ engine, themes, car, log, dataDir, get: (key) => setting });
 *   app.start();          connect, then draw the chosen theme when the car allows it
 *   app.refresh();        a setting changed
 *   app.status()          one line for the centre screen
 *   app.stop();
 *
 * Settings read through get(): 'theme' (a theme's id or 'off'), 'units' ('us' | 'metric').
 *
 * What keeps this safe on a car (an app that exits twice is uninstalled; a cluster service that dies with a layer
 * just made counts it against the app):
 *   - nothing here throws: the tick, the build and every callback run inside a guard that logs and carries on;
 *   - a theme that fails to build, or whose drawing fails three times running, is taken down and left off until
 *     another one is chosen;
 *   - the trial: before a theme is built its name is written to <data>/trial.json and cleared once it has drawn for
 *     ten seconds. A start that finds a name still there means the app or the cluster died with that theme up, so it
 *     is locked and nothing is drawn until another theme is chosen. One bad theme cannot take the app down twice;
 *   - nothing new is drawn while the car is off or switching on or off (Car.vehicle()), and what is up comes down
 *     at switch-off;
 *   - 'off' draws nothing at all: BMW's own cluster.
 * Plain Node 8 (the car's 8.16.2).
 */
const fs = require('fs');
const path = require('path');

const TICK_MS = 50;
const TRIAL_MS = 10000;
const FAILS = 3;

function App(o) {
    this.engine = o.engine; this.themes = o.themes; this.car = o.car;
    this.log = o.log; this.get = o.get;
    this.file = o.dataDir ? path.join(o.dataDir, 'trial.json') : null;
    this.shown = null;         // the theme that is up (its id), or null
    this.update = null;
    this.ready = false;        // connected to the display service
    this.fails = 0;
    this.locked = {};          // themes not to draw again: { id: why }
    this.trialAt = 0;
    this.timer = null;
    this.note = '';
    const left = this._readTrial();
    if (left) {
        this.locked[left] = 'was up when the app or the cluster stopped';
        this.log.warn('theme ' + left + ' was up when the app last stopped: locked until another theme is chosen');
        this.lockedPick = left;
        this._writeTrial(null);
    }
}

App.prototype._guard = function (what, fn) {
    try { return fn(); } catch (e) { this.log.error(what + ': ' + (e && e.stack || e)); return undefined; }
};
App.prototype._readTrial = function () {
    if (!this.file) return null;
    try { const t = JSON.parse(fs.readFileSync(this.file, 'utf8')); return t && typeof t.theme === 'string' ? t.theme : null; }
    catch (e) { return null; }
};
App.prototype._writeTrial = function (theme) {
    if (!this.file) return;
    try {
        if (theme) fs.writeFileSync(this.file, JSON.stringify({ theme: theme, at: Date.now() }));
        else if (fs.existsSync(this.file)) fs.unlinkSync(this.file);
    } catch (e) { this.log.warn('trial file: ' + (e && e.message || e)); }
};

/** The theme to show now: null for none. */
App.prototype._want = function () {
    const id = this.get('theme');
    if (this.lockedPick && id !== this.lockedPick) { delete this.locked[this.lockedPick]; this.lockedPick = null; }
    if (!id || id === 'off' || !this.themes[id]) return null;
    if (this.locked[id]) return null;
    return id;
};

App.prototype._down = function (why) {
    if (this.shown === null) return;
    this.log.info('theme ' + this.shown + ' down: ' + why);
    this._guard('clear', () => this.engine.clear());
    this.shown = null; this.update = null; this.trialAt = 0;
    this._writeTrial(null);
};

App.prototype._up = function (id) {
    this._writeTrial(id);
    this.fails = 0;
    let update = null;
    try { update = this.themes[id].build(this.engine); }
    catch (e) {
        this.log.error('theme ' + id + ' failed to build: ' + (e && e.stack || e));
        this._guard('clear', () => this.engine.clear());
        this.locked[id] = 'failed to build'; this.lockedPick = id;
        this._writeTrial(null);
        return;
    }
    this.shown = id; this.update = update; this.trialAt = Date.now();
    this.log.info('theme ' + id + ' up: ' + this._guard('cost', () => this.engine.cost()));
};

App.prototype._tick = function () {
    if (!this.ready) return;
    const want = this._want(), veh = this.car.vehicle();
    if (this.shown !== null && (veh === 'drop' || want !== this.shown)) this._down(veh === 'drop' ? 'the car is off' : 'another theme chosen');
    if (this.shown === null && want !== null && veh === 'free') this._up(want);
    if (this.shown === null || !this.update) return;
    try {
        this.update(this.car.state(this.get('units')));
        this.fails = 0;
        if (this.trialAt && Date.now() - this.trialAt > TRIAL_MS) {
            this.trialAt = 0; this._writeTrial(null);
            this.log.info('theme ' + this.shown + ' has drawn for ' + TRIAL_MS / 1000 + ' s: ' + this._guard('cost', () => this.engine.cost()));
        }
    } catch (e) {
        this.fails++;
        this.log.error('theme ' + this.shown + ' draw: ' + (e && e.stack || e));
        if (this.fails >= FAILS) {
            const id = this.shown;
            this._down('its drawing failed ' + FAILS + ' times');
            this.locked[id] = 'its drawing failed'; this.lockedPick = id;
        }
    }
};

App.prototype.start = function () {
    this._guard('start', () => {
        this.engine.start(() => { this.ready = true; });
        const cr = this.engine.cr;
        if (cr && cr.on) {
            cr.on('error', (e) => this.log.warn('display service: ' + (e && e.message || e)));
            cr.on('disconnected', () => this.log.warn('display service gone: the client connects again by itself'));
        }
        this.timer = setInterval(() => this._guard('tick', () => this._tick()), TICK_MS);
    });
};

App.prototype.refresh = function () { /* settings are read on every tick */ };

App.prototype.stop = function () {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this._guard('stop', () => { this._down('the app is stopping'); if (this.engine.cr && this.engine.cr.close) this.engine.cr.close(); });
};

/** One line for the centre screen. */
App.prototype.status = function () {
    const id = this.get('theme');
    if (!this.ready) return 'Waiting for the display service (cluster-render)';
    if (id && this.locked[id]) return 'Theme locked: ' + this.locked[id] + '. Choose another theme';
    if (!id || id === 'off') return 'Off: BMW\'s own cluster';
    if (this.shown === null) return this.car.vehicle() === 'free' ? 'Starting' : 'Waiting for the ignition';
    return 'Showing, ' + this.car.text();
};

module.exports = App;
