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
 * Settings read through get(): 'theme' (a theme's id or 'off'), and the driver's choices Car.prefs() reads on every
 * tick, so a change shows at once: 'units', 'clock', 'keepMap', 'keepWarnings', 'keepService', 'keepLists'; 'sweep'
 * counts when a theme is next built.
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
const SETTLE_MS = 1200;      // a theme goes up once it has been the choice this long: flicking through the list sends the cluster nothing
const SLOTS_MS = 250;         // how often BMW's slot table is asked for while a theme is up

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
    this.aside = '';           // why the theme is off for BMW's own content, or ''
    this.slotsAt = 0;
    this.settleMs = o.settleMs === undefined ? SETTLE_MS : o.settleMs;
    this.wanted = null; this.wantedAt = 0;
    this.panel = '';           // the cluster panel's state, as the display service last told it
    this.quarantine = '';      // why the display service keeps the app off the cluster, or ''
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

/** Opens or closes a window through the theme; false when the display service cannot. */
App.prototype._cut = function (id, r) {
    return typeof this.engine.cutout === 'function' ? this.engine.cutout(id, r) : false;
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
    this._guard('windows', () => { for (let i = 0; i < 2; i++) this._cut(i, null); });
};

App.prototype._up = function (id) {
    this._writeTrial(id);
    this.fails = 0;
    let update = null;
    this.engine.noSweep = this.get('sweep') === false;         // "Start-up sweep" off (kit.js sweep())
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
    // BMW's own content (native.js): windows through the theme, or the theme off while BMW shows what has no known place
    const prefs = this.car.prefs(this.get), nat = this.car.native;
    let bmw = null;
    if (nat && want !== null) {
        if (this.engine.status && Date.now() - this.slotsAt >= SLOTS_MS) { this.slotsAt = Date.now(); this.engine.status((text) => nat.feedStatus(text)); }
        const th = this.themes[want];
        bmw = nat.decide(prefs.keep, th && th.map ? th.map : null);
    }
    const aside = bmw && bmw.aside ? bmw.why : '';
    if (aside !== this.aside) { this.aside = aside; this.log.info(aside ? 'stepping aside for BMW: ' + aside : 'BMW content gone: theme back'); }
    if (this.shown !== null && (veh === 'drop' || want !== this.shown || aside)) this._down(veh === 'drop' ? 'the car is off' : aside ? 'BMW ' + aside : 'another theme chosen');
    if (want !== this.wanted) { this.wanted = want; this.wantedAt = Date.now(); }
    if (this.shown === null && want !== null && veh === 'free' && !aside && !this.quarantine && Date.now() - this.wantedAt >= this.settleMs) this._up(want);
    if (this.shown === null || !this.update) return;
    if (bmw) {
        let can = true;
        Object.keys(bmw.cuts).forEach((id) => { if (!this._cut(+id, bmw.cuts[id]) && bmw.cuts[id]) can = false; });
        if (!can) { this._down('BMW content, and this display service cannot open windows'); return; }
    }
    try {
        const st = this.car.state(prefs);
        st.bmw = { map: !!(bmw && bmw.map), warning: !!(bmw && bmw.warning) };      // what shows through, for the theme to make room
        this.update(st);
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
            // kept off the cluster by the display service's loss guard (two cluster restarts blamed on the app in ten
            // minutes): nothing sent reaches the display until the car has been off for two minutes
            cr.on('quarantine', (why) => this._guard('quarantine', () => {
                this.quarantine = why || '';
                if (why) { this.log.error('display service: quarantined: ' + why); this._down('the display service keeps the app off the cluster'); }
                else this.log.info('display service: quarantine over');
            }));
            // the cluster's renderer restarts when a picture is too much for it (its watchdog). The display service
            // would put the same theme straight back, and a second restart shuts the app out, so the theme that was
            // up comes down and stays locked until another is chosen
            cr.on('target', (name, state, holder, reason) => this._guard('target', () => {
                if (name !== 'panel') return;
                const was = this.panel; this.panel = state;
                this.log.info('cluster panel: ' + state + (holder ? ', held by ' + holder : '') + (reason ? ' (' + reason + ')' : ''));
                if (was === 'shown' && (state === 'unavailable' || state === 'acquiring') && this.shown !== null) {
                    const id = this.shown;
                    this.log.error('the cluster went away with theme ' + id + ' up (' + this._guard('cost', () => this.engine.cost()) + '): locked');
                    this._down('the cluster went away');
                    this.locked[id] = 'the cluster restarted while it was up'; this.lockedPick = id;
                }
            }));
            cr.on('layer', (ref, state, reason) => { if (state === 'error') this.log.error('display service: layer ' + ref + ' refused: ' + reason); });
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
    if (this.quarantine) return 'The cluster restarted twice, so its display service is keeping Bimmer\'D off. Switch the car off for two minutes';
    if (id && this.locked[id]) return 'Theme locked: ' + this.locked[id] + '. Choose another theme';
    if (!id || id === 'off') return 'Off: BMW\'s own cluster';
    if (this.shown === null && this.aside) return 'Paused for BMW\'s ' + this.aside;
    if (this.shown === null) return this.car.vehicle() === 'free' ? 'Starting' : 'Waiting for the ignition';
    return 'Showing, ' + this.car.text();
};

module.exports = App;
