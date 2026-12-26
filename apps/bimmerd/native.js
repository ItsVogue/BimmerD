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

function Native(now) {
    this.now = now || Date.now;
    this.cc = [];            // Check Control numbers listed now
    this.ccSince = {};       // number -> when first listed
    this.guiding = false;    // BMW's route guidance
    this.phone = false;      // CarPlay / Android Auto guidance
    this.slots = null;       // { map, assist, list } from the service's slot table, null until one was read
    this.listUntil = 0;
    this.stalk = { rest: null, since: 0, held: false };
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

/** The steering-column stalk's button value. Held past SERVICE_HOLD_MS, it is taken as a reach for the cluster's
 *  service menu. Which value is the BC button is not known, so any change from rest counts. Untested on a car. */
Native.prototype.feedStalk = function (v) {
    const t = this.now(), s = this.stalk;
    if (typeof v !== 'number') return;
    if (s.rest === null || v === 255) { s.rest = v; s.held = false; return; }
    if (v === s.rest) { s.held = false; return; }
    if (!s.held) { s.held = true; s.since = t; }
};

/** keep: { map: 'off'|'auto'|'always', warnings, service, lists }; mapRect: the theme's own map window or null.
 *  Gives { cuts: {id: rect|null}, map, warning, aside, why }. */
Native.prototype.decide = function (keep, mapRect) {
    const t = this.now(), out = { cuts: {}, map: false, warning: false, aside: false, why: '' };
    keep = keep || {};
    const s = this.stalk;
    if (keep.service !== false && s.held && t - s.since >= SERVICE_HOLD_MS && t - s.since < SERVICE_HOLD_MS + 20000) this.asideUntil = t + SERVICE_ASIDE_MS;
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
