'use strict';
/**
 * BMW's own content on the cluster, and what our theme does about it.
 *
 * Facts (RESEARCH-native.md): our panel sits over BMW's gauges, map and Check Control pop-ups and under its
 * telltales. A window (cut-out) through our layers shows what BMW draws there. BMW's bottom strip (y 646 down)
 * is never covered by our themes, which is also where its service menu is reported to appear.
 *
 * feed*() take what the car says; decide(keep, mapRect) says which windows to open and whether to step aside.
 * Nothing here draws. Node 8.
 */

/* Where BMW draws, in panel pixels. Other projects' measurements, none ours: see RESEARCH-native.md section 4. */
const REGIONS = {
    warning: { x: 697, y: 595, w: 525, h: 125 },   // Check Control pop-up, measured on a G20 by JittersCluster
    map: { x: 416, y: 120, w: 1088, h: 480 },      // BMW's map window; a theme's own map window lies inside it
};
const CC_LASTING = [275], CC_LASTING_MS = 12000;   // numbers that stay listed after their pop-up has gone
const CUT = { warning: 0, map: 1 };
const MAP_OPEN_MS = 420;       // the theme is told first and clears the place; the hole opens this much later
const SERVICE_HOLD_MS = 5000, SERVICE_ASIDE_MS = 90000, LIST_LINGER_MS = 1000;
const BC_VALUE = null;         // the stalk value of the BC button: not known, so the stalk hides nothing

function Native(now) {
    this.now = now || Date.now;
    this.cc = [];            // Check Control numbers listed now
    this.ccSince = {};       // number -> when first listed
    this.guiding = false;    // BMW's route guidance
    this.phone = false;      // CarPlay / Android Auto guidance
    this.slots = null;       // { map, assist, list } from the service's slot table, null until one was read
    this.listUntil = 0;
    this.stalk = { rest: null, since: 0, held: false, value: null };
    this.stalkSeen = {};     // values already written to the log
    this.asideUntil = 0;     // the service menu was asked for: theme stays off until then
    this.mapSince = 0;       // when the map was last decided on, 0 while it is not
}

Native.prototype.feedCheckControl = function (msg) {
    const t = this.now(), ids = [];
    for (let i = 1; i <= 3; i++) {
        const n = msg && msg['numberCheckControlMessage' + i];
        if (typeof n === 'number' && n > 0 && n < 65534) ids.push(n);
    }
    const since = {};
    ids.forEach((n) => { since[n] = this.ccSince[n] || t; });
    this.cc = ids; this.ccSince = since;
};

Native.prototype.feedGuidance = function (state) { this.guiding = state === 'ACTIVE' || state === 2; };
Native.prototype.feedPhoneGuidance = function (on) { this.phone = on === true || on === 1; };

/** The service's status text: which of BMW's contents are shown in which slot. */
Native.prototype.feedStatus = function (text) {
    const shown = (slot, content) => new RegExp('^slot 0x' + slot + ' status [1-9]\\d*:[^\\n]*? 0x0*' + content + ' class \\d+ map [12]\\b', 'im').test(text);
    if (!/^slot 0x/im.test(text)) return;
    this.slots = { map: shown('100', '100030[01]'), assist: shown('111', '1000360'), list: shown('202', '1000351') };
    if (this.slots.list || this.slots.assist) this.listUntil = this.now() + LIST_LINGER_MS;
};

/** The steering-column stalk's value. It is only watched, never acted on: the same value carries the turn signals
 *  and the main beam, and on a car (2026-12-27 log) a signal left on for five seconds hid the theme for 90 s.
 *  Until a log shows which value is the BC button (BC_VALUE), nothing steps aside for the service menu, which
 *  BMW draws in its bottom strip, below our themes. -> a line for the log when a new value was held, else ''. */
Native.prototype.feedStalk = function (v) {
    const t = this.now(), s = this.stalk;
    if (typeof v !== 'number') return '';
    let note = '';
    if (s.held && v !== s.value) {
        const ms = t - s.since, key = String(s.value);
        if (ms >= 1500 && !this.stalkSeen[key] && Object.keys(this.stalkSeen).length < 8) {
            this.stalkSeen[key] = true;
            note = 'stalk value ' + s.value + ' held ' + Math.round(ms / 1000) + ' s (rest ' + s.rest + ')';
        }
        if (BC_VALUE !== null && s.value === BC_VALUE && ms >= SERVICE_HOLD_MS) this.asideUntil = t + SERVICE_ASIDE_MS;
        s.held = false;
    }
    if (v === 255) { s.held = false; return note; }       // 'no value' (the car waking): not a position, and never the rest
    if (s.rest === null) { s.rest = v; s.held = false; return note; }
    if (v !== s.rest && !s.held) { s.held = true; s.since = t; s.value = v; }
    return note;
};

/** keep: { map: 'off'|'auto'|'always', warnings, service, lists }; mapRect: the theme's own map window or null.
 *  Gives { cuts: {id: rect|null}, map, warning, aside, why }. */
Native.prototype.decide = function (keep, mapRect) {
    const t = this.now(), out = { cuts: {}, map: false, warning: false, aside: false, why: '' };
    keep = keep || {};
    if (BC_VALUE !== null && keep.service !== false && this.stalk.held && this.stalk.value === BC_VALUE && t - this.stalk.since >= SERVICE_HOLD_MS && t - this.stalk.since < SERVICE_HOLD_MS + 20000) this.asideUntil = t + SERVICE_ASIDE_MS;
    if (keep.service !== false && t < this.asideUntil) { out.aside = true; out.why = 'service menu'; }
    if (keep.lists !== false && this.slots && (this.slots.list || this.slots.assist || t < this.listUntil)) { out.aside = true; out.why = out.why || 'BMW list or assist view'; }

    if (keep.warnings !== false) {
        const showing = this.cc.some((n) => CC_LASTING.indexOf(n) < 0 || t - this.ccSince[n] < CC_LASTING_MS);
        if (showing) out.warning = true;
    }
    if (mapRect && keep.map && keep.map !== 'off') {
        const wanted = this.slots ? this.slots.map : (this.guiding || this.phone);   // no slot table: guidance is the best sign
        if (keep.map === 'always' || wanted) out.map = true;
    }
    out.cuts[CUT.warning] = out.warning && !out.aside ? REGIONS.warning : null;
    if (out.map && !out.aside) { if (!this.mapSince) this.mapSince = t; } else this.mapSince = 0;
    out.cuts[CUT.map] = this.mapSince && t - this.mapSince >= MAP_OPEN_MS ? mapRect : null;
    return out;
};

Native.prototype.clearAside = function () { this.asideUntil = 0; };

module.exports = { Native: Native, REGIONS: REGIONS, CUT: CUT };
