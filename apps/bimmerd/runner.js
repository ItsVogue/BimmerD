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
 *   - the cluster's own renderer restarts when a picture is too much for it, and the display service shuts an app
 *     out after two such restarts in ten minutes. So: a theme goes up only once everything that allows it (the
 *     choice, the car's state, the connection) has held for 1.2 s, 3 s after the car's state changed; a theme up when
 *     the cluster goes away comes down, nothing is sent for a minute, and that theme stays locked for ten minutes;
 *     BMW's own lists hide the theme instead of rebuilding it; a refused layer or picture takes the theme down;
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
const SETTLE_MS = 1200;       // a theme goes up once all that allows it has held this long: flicking through the list sends the cluster nothing
const VEH_SETTLE_MS = 3000;   // ...and this long after the car's state changed (switching on and off is when a mapping is most dangerous)
const SLOTS_MS = 500;         // how often BMW's slot table is asked for while a theme is up
const ASIDE_DWELL_MS = 2500;  // the least time a theme stays hidden, or shown, around BMW's own content
const MAP_DWELL_MS = 500;     // BMW's map must be there, or gone, this long before a theme changes its layout for it
const LOSS_DECIDE_MS = 3000;  // after the cluster went away: was it the car switching off (no blame) or a restart (lock)
const LOSS_HOLD_MS = 60000;   // ...and nothing goes up for this long (the display service takes 8 to 60 s to come back)
const LOSS_LOCK_MS = 600000;  // ...and that theme stays locked this long: the display service counts strikes over ten minutes
const BLAME = { layer: 1, asset: 1, font: 1, value: 1 };     // a refusal of one of these leaves a theme with a piece missing

function App(o) {
    this.engine = o.engine; this.themes = o.themes; this.car = o.car;
    this.log = o.log; this.get = o.get;
    this.file = o.dataDir ? path.join(o.dataDir, 'trial.json') : null;
    this.shown = null;         // the theme that is up (its id), or null
    this.update = null;
    this.ready = false;        // connected to the display service once
    this.fails = 0;
    this.locked = {};          // themes not to draw again: { id: why }
    this.hard = {};            // themes locked until a time, whatever is chosen: { id: ms }
    this.trialAt = 0; this.trialWait = false;
    this.timer = null;
    this.aside = '';           // why the theme is hidden for BMW's own content, or ''
    this.hidden = false; this.hiddenAt = 0;
    this.slotsAt = 0;
    this.settleMs = o.settleMs === undefined ? SETTLE_MS : o.settleMs;
    this.elig = null; this.eligAt = 0;       // the theme that may go up now (null: none), and since when
    this.veh = null; this.vehMoved = false;
    this.map = false; this.mapRaw = false; this.mapAt = 0;
    this.panel = '';           // the cluster panel's state on this connection, as the display service last told it
    this.quarantine = '';      // why the display service keeps the app off the cluster, or ''
    this.loss = null;          // { id, at }: the cluster went away with theme id up, not judged yet
    this.holdUntil = 0;        // nothing goes up before this
    // a theme that had been up for less than ten seconds when the app last stopped. Once is not held against it (the
    // head unit kills apps at power-down as a matter of course); twice running, and it is locked.
    this.left = this._readTrial();
    if (this.left && this.left.n >= 2) {
        const left = this.left.theme;
        this.locked[left] = 'was up when the app or the cluster stopped, twice running';
        this.log.warn('theme ' + left + ' was up when the app last stopped, twice running: locked until another theme is chosen');
        this.lockedPick = left;
        this.left = null;
        this._writeTrial(null);
    } else if (this.left) this.log.warn('theme ' + this.left.theme + ' was up when the app last stopped (once: not locked)');
}

/** Runs fn; a throw is logged and swallowed. The same failure is logged once every five seconds with its count: a
 *  tick that keeps failing would otherwise write twenty lines a second to the head unit's storage. */
App.prototype._guard = function (what, fn) {
    try { return fn(); } catch (e) {
        const key = what + ': ' + (e && e.message || e), now = Date.now(), g = this.guards || (this.guards = {});
        const r = g[key] || (g[key] = { at: 0, n: 0 });
        r.n++;
        if (now - r.at >= 5000) { this.log.error(what + (r.n > 1 ? ' (' + r.n + ' times)' : '') + ': ' + (e && e.stack || e)); r.at = now; r.n = 0; }
        return undefined;
    }
};
App.prototype._readTrial = function () {
    if (!this.file) return null;
    try { const t = JSON.parse(fs.readFileSync(this.file, 'utf8')); return t && typeof t.theme === 'string' ? { theme: t.theme, n: +t.n || 1 } : null; }
    catch (e) { return null; }
};
App.prototype._writeTrial = function (theme) {
    if (!this.file) return;
    try {
        if (theme) {
            // through to the disk: a head unit that restarts a second later must still find it
            const fd = fs.openSync(this.file, 'w');
            const n = this.left && this.left.theme === theme ? this.left.n + 1 : 1;
            try { fs.writeSync(fd, JSON.stringify({ theme: theme, at: Date.now(), n: n })); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        } else if (fs.existsSync(this.file)) fs.unlinkSync(this.file);
    } catch (e) { this.log.warn('trial file: ' + (e && e.message || e)); }
};

/** Opens or closes a window through the theme; false when the display service cannot. */
App.prototype._cut = function (id, r) {
    return typeof this.engine.cutout === 'function' ? this.engine.cutout(id, r) : false;
};

/** Connected to the display service now (it restarts for updates, and closes an app to wait its turn). */
App.prototype._connected = function () { const cr = this.engine.cr; return this.ready && !(cr && cr.ready === false); };

/** The theme to show now: null for none. */
App.prototype._want = function () {
    const id = this.get('theme'), now = Date.now();
    Object.keys(this.hard).forEach((k) => { if (now >= this.hard[k]) { delete this.hard[k]; delete this.locked[k]; } });
    if (this.lockedPick && id !== this.lockedPick) { if (!this.hard[this.lockedPick]) delete this.locked[this.lockedPick]; this.lockedPick = null; }
    if (this.paused) return null;          // Stop all is on (the kit's, in Settings)
    if (!id || id === 'off' || !this.themes[id]) return null;
    if (this.locked[id]) return null;
    return id;
};

App.prototype._lock = function (id, why, ms) {
    this.locked[id] = why; this.lockedPick = id;
    if (ms) this.hard[id] = Date.now() + ms;
};

App.prototype._down = function (why) {
    if (this.shown === null) return;
    this.log.info('theme ' + this.shown + ' down: ' + why);
    this._guard('clear', () => this.engine.clear());
    this.shown = null; this.update = null; this.trialAt = 0; this.trialWait = false;
    this.hidden = false;
    this._writeTrial(null);
    this._guard('windows', () => { for (let i = 0; i < 2; i++) this._cut(i, null); });
};

/**
 * "Bottom edge cover" (a setting, off unless the driver turns it on): a plain black strip from the theme's bottom
 * edge (y 644) down by the chosen number of pixels, over the bottoms of BMW's own dial frames that show there. It
 * is a trial: BMW's gear letter and bottom bar are in the same band, and covering those is reported to make the
 * cluster draw black boxes, so it grows in small steps and is never more than COVER_MAX. Read every tick, so a
 * change shows at once; it is one of the theme's layers, so it hides and comes down with the theme.
 */
const COVER_Y = 644, COVER_MAX = 40;
const COVER_FS = 'precision mediump float;\nvoid main(){gl_FragColor=vec4(0.0,0.0,0.0,1.0);}\n';
App.prototype._cover = function () {
    const e = this.engine;
    if (typeof e.group !== 'function' || typeof e.dropGroup !== 'function') return;
    let want = parseInt(this.get('bottomCover'), 10);
    want = want > 0 ? Math.min(COVER_MAX, want) : 0;
    if (want === this.coverH) return;
    if (this.cover) { e.dropGroup(this.cover); this.cover = null; }
    this.coverH = want;
    if (want) this.cover = e.group(() => { e.effect({ x: 0, y: COVER_Y, w: 1920, h: want, z: 0, fs: COVER_FS, blend: 'none' }); });
    this.log.info('bottom edge cover: ' + (want ? want + ' px' : 'off'));
};

App.prototype._up = function (id) {
    const cr = this.engine.cr;
    if (cr && cr.texts === false) {          // a display service too old for text: the theme would be up with no readouts
        this.log.error('theme ' + id + ': this cluster-render has no text layers (update it in the Store)');
        this._lock(id, 'needs a newer cluster-render (update it in the Store)');
        return;
    }
    this._writeTrial(id);
    this.fails = 0;
    let update = null;
    this.engine.noSweep = this.get('sweep') === false;         // "Start-up sweep" off (kit.js sweep())
    try { update = this.themes[id].build(this.engine); }
    catch (e) {
        this.log.error('theme ' + id + ' failed to build: ' + (e && e.stack || e));
        this._guard('clear', () => this.engine.clear());
        this._lock(id, 'failed to build');
        this._writeTrial(null);
        return;
    }
    this.shown = id; this.update = update; this.vehMoved = false;
    this.cover = null; this.coverH = 0;
    this._guard('cover', () => this._cover());
    // the trial runs from the moment the cluster shows the panel (it can wait behind BMW's own start-up for a while)
    const told = !!(cr && cr.on);
    this.trialWait = told && this.panel !== 'shown';
    this.trialAt = this.trialWait ? 0 : Date.now();
    this.log.info('theme ' + id + ' up: ' + this._guard('cost', () => this.engine.cost()));
};

/** The cluster went away with a theme up (the panel 'unavailable'): the theme comes down at once so the display
 *  service has nothing of ours to put back, and _tick judges it once the car's state has had time to arrive. */
App.prototype._lost = function () {
    const id = this.shown;
    this.log.error('the cluster went away with theme ' + id + ' up (' + this._guard('cost', () => this.engine.cost()) + ')');
    this._down('the cluster went away');
    this.loss = { id: id, at: Date.now() };
    this.holdUntil = Date.now() + LOSS_HOLD_MS;
};

App.prototype._tick = function () {
    if (!this.ready) return;
    const now = Date.now(), want = this._want(), veh = this.car.vehicle();
    if (veh !== this.veh) { this.veh = veh; this.vehMoved = true; }
    if (this.loss && now - this.loss.at >= LOSS_DECIDE_MS) {
        const l = this.loss; this.loss = null;
        if (veh === 'free') {
            this._lock(l.id, 'the cluster restarted while it was up', LOSS_LOCK_MS);
            this.log.error('theme ' + l.id + ' locked for ' + LOSS_LOCK_MS / 60000 + ' min: a second cluster restart would shut the app out');
        } else this.log.info('the cluster went away as the car switched off: theme ' + l.id + ' not blamed');
    }
    // BMW's own content (native.js): windows through the theme, or the theme hidden while BMW shows what has no known place
    const prefs = this.car.prefs(this.get), nat = this.car.native;
    let bmw = null;
    if (nat && want !== null) {
        if (this.engine.status && now - this.slotsAt >= SLOTS_MS) { this.slotsAt = now; this.engine.status((text) => nat.feedStatus(text)); }
        const th = this.themes[want];
        bmw = nat.decide(prefs.keep, th && th.map ? th.map : null);
    }
    const aside = bmw && bmw.aside ? bmw.why : '';
    if (aside !== this.aside) { this.aside = aside; this.log.info(aside ? 'stepping aside for BMW: ' + aside : 'BMW content gone: theme back'); }
    if (this.shown !== null && (veh === 'drop' || want !== this.shown)) this._down(veh === 'drop' ? 'the car is off' : 'another theme chosen');
    // aside: the theme's layers are hidden, not taken down and built again (each rebuild is a full upload and a new
    // mapping, which is what the display service's loss guard watches), and not more often than the dwell
    const canHide = typeof this.engine.hide === 'function';
    if (this.shown !== null && aside && !canHide) this._down('BMW ' + aside);
    if (this.shown !== null && canHide && !!aside !== this.hidden && now - this.hiddenAt >= ASIDE_DWELL_MS) {
        this.hidden = !!aside; this.hiddenAt = now;
        this._guard('hide', () => this.engine.hide(this.hidden));
        if (this.hidden) this._guard('windows', () => { for (let i = 0; i < 2; i++) this._cut(i, null); });
    }
    // everything that allows a theme up, as one thing that must hold for the settle time
    const ok = want !== null && veh === 'free' && !aside && !this.quarantine && this._connected() && now >= this.holdUntil ? want : null;
    if (ok !== this.elig) { this.elig = ok; this.eligAt = now; }
    const need = this.settleMs ? (this.vehMoved ? Math.max(this.settleMs, VEH_SETTLE_MS) : this.settleMs) : 0;
    if (this.shown === null && ok !== null && now - this.eligAt >= need) this._up(ok);
    if (this.shown === null || !this.update) return;
    if (bmw && !this.hidden) {
        let can = true;
        Object.keys(bmw.cuts).forEach((id) => { if (!this._cut(+id, bmw.cuts[id]) && bmw.cuts[id]) can = false; });
        if (!can) { this._down('BMW content, and this display service cannot open windows'); return; }
    }
    try {
        const st = this.car.state(prefs);
        // what shows through, for the theme to make room: the map only once it has been there, or gone, for a moment
        const mapRaw = !!(bmw && bmw.map);
        if (mapRaw !== this.mapRaw) { this.mapRaw = mapRaw; this.mapAt = now; }
        if (this.map !== mapRaw && now - this.mapAt >= (this.settleMs ? MAP_DWELL_MS : 0)) this.map = mapRaw;
        st.bmw = { map: this.map, warning: !!(bmw && bmw.warning) };
        this.update(st);
        this._guard('cover', () => this._cover());
        if (typeof this.engine.settle === 'function') this.engine.settle();
        this.fails = 0;
        if (this.trialAt && now - this.trialAt > TRIAL_MS) {
            this.trialAt = 0; this.left = null; this._writeTrial(null);
            this.log.info('theme ' + this.shown + ' has drawn for ' + TRIAL_MS / 1000 + ' s: ' + this._guard('cost', () => this.engine.cost()));
        }
    } catch (e) {
        this.fails++;
        this.log.error('theme ' + this.shown + ' draw: ' + (e && e.stack || e));
        if (this.fails >= FAILS) {
            const id = this.shown;
            this._down('its drawing failed ' + FAILS + ' times');
            this._lock(id, 'its drawing failed');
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
            // the cluster's renderer restarts when a picture is too much for it (its watchdog): every target then
            // goes 'unavailable', whatever it was (still 'acquiring' when the picture was too much from the start)
            cr.on('target', (name, state, holder, reason) => this._guard('target', () => {
                if (name !== 'panel') return;
                const was = this.panel; this.panel = state;
                if (state !== was) this.log.info('cluster panel: ' + state + (holder ? ', held by ' + holder : '') + (reason ? ' (' + reason + ')' : ''));
                if (state === 'shown' && this.shown !== null && this.trialWait) { this.trialWait = false; this.trialAt = Date.now(); }
                if (state === 'unavailable' && was && was !== 'idle' && was !== 'unavailable' && this.shown !== null) this._lost();
            }));
            cr.on('layer', (ref, state, reason) => this._guard('layer', () => {
                if (state !== 'error' || this.shown === null) return;
                const id = this.shown;
                this.log.error('display service: layer ' + ref + ' of theme ' + id + ' in error: ' + reason);
                this._down('a layer was refused'); this._lock(id, 'the cluster refused a part of it');
            }));
            // a refused layer, picture, font or value leaves the theme up with a piece missing (the speed, perhaps)
            cr.on('refused', (op, ref, reason) => this._guard('refused', () => {
                if (!BLAME[op] || this.shown === null) return;
                const id = this.shown;
                this.log.error('display service refused a ' + op + ' of theme ' + id + ': ' + reason);
                this._down('a ' + op + ' was refused'); this._lock(id, 'the cluster refused a part of it');
            }));
            // the display service itself gone (an update, or closed to wait our turn after a cluster restart): the client
            // would put the same theme straight back at the next connection, so it comes down and goes up again as new
            cr.on('disconnected', () => this._guard('disconnected', () => {
                this.log.warn('display service gone');
                this.panel = '';
                this._down('the display service went away');
            }));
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
    const id = this.get('theme'), now = Date.now();
    if (this.note && now < this.note.until) return this.note.text;
    if (this.quarantine) return 'The cluster restarted twice, so its display service is keeping Bimmer\'D off. Switch the car off for two minutes';
    if (this.paused) return 'Stopped by Stop all: nothing is on the cluster';
    if (!this._connected()) return 'Waiting for the display service (cluster-render)';
    if (id && id !== 'off' && !this.themes[id]) return 'Off: that theme is no longer in the app';
    if (id && this.hard[id] > now) return 'Theme locked for ' + Math.ceil((this.hard[id] - now) / 60000) + ' min: ' + this.locked[id] + '. Choose another theme';
    if (id && this.locked[id]) return 'Theme locked: ' + this.locked[id] + '. Choose another theme';
    if (!id || id === 'off') return 'Off: BMW\'s own cluster';
    if (this.loss || now < this.holdUntil) return 'The cluster restarted: waiting a minute before anything is shown again';
    if (this.shown !== null && this.hidden) return 'Paused for BMW\'s ' + (this.aside || 'own display');
    if (this.shown === null && this.aside) return 'Paused for BMW\'s ' + this.aside;
    if (this.shown === null) return this.car.vehicle() === 'free' ? 'Starting' : 'Waiting for the ignition';
    return 'Showing, ' + this.car.text();
};

module.exports = App;
