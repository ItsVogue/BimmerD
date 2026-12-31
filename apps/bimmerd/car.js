'use strict';
/**
 * The car's side of the app: turns the head unit's vehicle signals into the one state object every theme draws
 * from (the same object the simulator makes up).
 *
 *   const car = new Car(log, { tankLitres: 59 });
 *   car.watches()     { interface: { field: handler } } for the kit's signals.watch()
 *   car.feed(interface, field, value)    the same, by hand (the tests and the bench)
 *   car.prefs(get)    -> the driver's choices from the app's settings (get(key)), 'Auto' resolved from the car:
 *                        { units 'us'|'metric' (speed and distance), temp 'f'|'c', pressure 'psi'|'bar',
 *                          clock '12'|'24', sweep, keep { map 'off'|'auto'|'always', warnings, service, lists } }
 *   car.state(prefs)  -> { speedKmh, rpm, gear, mode, units, temp, pressure, clock, keep, oilC, coolantC, boostBar,
 *                          fuel, rangeKm, time, outsideC, powerKw, have }     (prefs may also be 'us' or 'metric')
 *   car.vehicle()     -> 'free' | 'hold' | 'drop': whether the cluster may be drawn on now
 *
 * Signals, scalings and enum values are the ones the working cluster apps use (cauliflowermossgrape's MGU App Kit
 * kit/runtime/car.js and bimmer-lab's shared/hud.js, both MIT): facts taken from them, the code here is ours.
 * What cars were seen to do wrong is handled here, so a theme never has to:
 *   - a value marked invalid (65535, 255, 4095) is not a reading: the last good one stays for two seconds, then
 *     the reading counts as missing, as one never sent does (state().have; themes print dashes for it);
 *   - the speed can read over 400 km/h for a moment while the car wakes: ignored;
 *   - the fuel level comes in litres: turned into a share of the tank;
 *   - the head unit's own clock is not the car's time: the time is the one the cluster itself shows;
 *   - enums come as names on some head units and as numbers on others: both are read.
 * Every handler is guarded: a signal we misread is logged once and skipped, never thrown.
 * Plain Node 8 (the car's 8.16.2).
 */

const CDS = 'de.bmw.infotainment.vehicle.CDS';
const VEHICLE2 = 'de.bmw.infotainment.vehicle.Vehicle2';
const FES = 'de.bmw.infotainment.drivingexcitement.FES';
const VINFO = 'de.bmw.infrastructure.VehicleInformation';
const KOMBI = 'de.bmw.infotainment.KombiIF';
const MDRIVE = 'de.bmw.infotainment.misc.MDrive';
const ENV = 'de.bmw.infrastructure.EnvironmentalInformation';
const VCOND = 'de.bmw.infrastructure.VehicleCondition';
const VEHICLE = 'de.bmw.infotainment.vehicle.Vehicle';
const LIGHT = 'de.bmw.body.Light';
const POWERTRAIN = 'de.bmw.powertrain.Powertrain';
// the cluster's own display data: what BMW's cluster and head-up display draw for the cruise control
const DDS2 = 'de.bmw.infotainment.displaydata.DisplayDataServer2', DDS = 'de.bmw.infotainment.displaydataserver.DisplayDataServer';
const Native = require('./native.js').Native;

/* The units the car itself is set to show. Numbers as other apps read them (the kit's car_vitals and live_data,
 * bimmer-lab's hud.js): temperature 1 C, 2 F; pressure 1 bar, 2 kPa, 3 psi; on-board computer speed 1 km/h, 2 mph.
 * Names are matched loosely, as their spellings on this car are not known. kPa is shown as bar. */
function tempUnitOf(x) {
    const v = enumOf(x);
    if (isNum(v)) return v === 1 ? 'c' : v === 2 ? 'f' : null;
    return typeof v !== 'string' ? null : /FAHRENHEIT|^F$|_F$/.test(v) ? 'f' : /CELSIUS|^C$|_C$/.test(v) ? 'c' : null;
}
function pressureUnitOf(x) {
    const v = enumOf(x);
    if (isNum(v)) return v === 1 || v === 2 ? 'bar' : v === 3 ? 'psi' : null;
    return typeof v !== 'string' ? null : /PSI/.test(v) ? 'psi' : /BAR|KPA/.test(v) ? 'bar' : null;
}
function speedUnitOf(x) {
    const v = enumOf(x);
    if (isNum(v)) return v === 1 ? 'metric' : v === 2 ? 'us' : null;
    return typeof v !== 'string' ? null : /MPH|MLS/.test(v) ? 'us' : /KM/.test(v) ? 'metric' : null;
}
/** The three units of a "Units" choice; null where the car's own setting decides (Auto, or a value not known). */
const UNIT_SETS = {
    us: { units: 'us', temp: 'f', pressure: 'psi' },
    metric: { units: 'metric', temp: 'c', pressure: 'bar' },
    uk: { units: 'us', temp: 'c', pressure: 'bar' },
};
/** hh:mm for a 24-hour clock, h:mm for a 12-hour one (no am / pm: not every theme's letters have them). */
function clockText(hh, mi, clock) {
    const m = (mi < 10 ? '0' : '') + mi;
    if (clock === '12') return (hh % 12 || 12) + ':' + m;
    return (hh < 10 ? '0' : '') + hh + ':' + m;
}

const isNum = (v) => typeof v === 'number' && isFinite(v);
const STALE_MS = 2000;         // a reading the car has marked invalid for this long is shown as missing
const OIL_FRESH_MS = 5000;     // the engine computer's oil pressure is shown this long after it was last read (car/main.js)
const TUNE_FRESH_MS = 130000;  // the tune's map is shown this long after it was last read: one missed read and its minute's wait (car/main.js) do not blank it
const CRUISE_FRESH_MS = 15000; // the cruise control's set speed is shown this long after the car last said it (it is read every 5 s)
const CRUISE_LINES = 24;       // at most this many lines about it in the log
/** An enum as it comes: a number, a number in a string, or a name. */
function enumOf(v) {
    if (typeof v === 'string') { const t = v.trim(); return /^\d+$/.test(t) ? Number(t) : t.toUpperCase(); }
    return v;
}

const GEARS = { G1: 1, G2: 2, G3: 3, G4: 4, G5: 5, G6: 6, G7: 7, G8: 8, G9: 9, G10: 10, R: -1, N_OR_P: 0 };
function gearOf(x) {
    const v = enumOf(x);
    if (isNum(v)) return v >= 3 && v <= 12 ? v - 2 : v === 1 ? -1 : v === 2 ? 0 : undefined;
    return GEARS[v];
}
/** DataPowerTrain2.statusGearSelectionDrive: P / R / N and the gear in one enum, names or wire numbers (N = 1, R = 2,
 *  P = 3, NP = 4, _1 = 5 ... _9 = 13). Some cars never send statusGearboxDrive (a 2021 M340i among them: its gear
 *  stayed blank on the first drive); this comes in another event group. -> { stage, gear } or undefined. */
function selectionOf(x) {
    const v = enumOf(x);
    const n = isNum(v) ? v : { N: 1, R: 2, P: 3, NP: 4 }[v] || (/^_\d$/.test(String(v)) ? 4 + Number(String(v).slice(1)) : undefined);
    if (n === 1) return { stage: 'N', gear: 0 };
    if (n === 2) return { stage: 'R', gear: -1 };
    if (n === 3) return { stage: 'P', gear: 0 };
    if (n === 4) return { stage: undefined, gear: 0 };
    if (n >= 5 && n <= 13) return { stage: 'D', gear: n - 4 };
    return undefined;
}
/** The gear the cluster itself shows (Powertrain dataDisplayGearboxSecure, its parts named dummy1..8 on the head unit):
 *  dummy1 the gear (1..9 or _1_P_GANG ..), dummy4 the position (P = 1, R = 2, N = 3, D = 4). -> { stage, gear } or undefined. */
function displayGearOf(v) {
    if (!v || typeof v !== 'object') return undefined;
    const g = v.dummy1 !== undefined ? v.dummy1 : v.displayGear;
    const pos = STAGES[enumOf(v.dummy4 !== undefined ? v.dummy4 : v.displayPositionGearbox)];
    const m = /^_(\d)_P_+GANG$/.exec(String(g));
    const n = isNum(g) ? (g >= 1 && g <= 9 ? g : undefined) : m ? Number(m[1]) : undefined;
    if (pos === 'R') return { stage: 'R', gear: -1 };
    if (pos === 'P' || pos === 'N') return { stage: pos, gear: 0 };
    if (n !== undefined) return { stage: pos, gear: n };
    return undefined;
}
/**
 * The cruise control as the cluster's display data has it, read as idv7lol and JittersCluster read it (neither says it
 * was seen on a G20, so what arrives is written to the log):
 *   DisplayDataServer2.functionalLibraryData  ldmSetSpeed { ldmSetSpeedValue, ldmSetSpeedColour 0 off, 1 green (holding
 *       the speed), 2 grey (a speed stored, not held) }, speed.unitFirstSpeed 1 km/h, 2 mph
 *   DisplayDataServer.functionalLibraryData   ldmSymColor 0 off, 1 active, 2 overridden by the driver's foot, 3 standby,
 *       cruiseCtrlSpeedHUD the set speed in the unit the car shows (the cars that do not fill the first)
 * -> { on, speed (as shown; null when none), unit ('us' | 'metric' | null: the car's own) } or null when it is not that.
 */
const SET_OK = (n) => isNum(n) && n >= 15 && n <= 300 && Math.floor(n) === n;
function cruise2Of(v) {
    const s = v && v.ldmSetSpeed;
    if (!s || typeof s !== 'object') return null;
    let c = enumOf(s.ldmSetSpeedColour), u = enumOf(v.speed && v.speed.unitFirstSpeed);
    if (typeof c === 'string') c = { OFF: 0, ACTIVE_GREEN: 1, INACTIVE_GREY: 2 }[c];
    if (typeof u === 'string') u = { KMH: 1, MPH: 2 }[u];
    if (c !== 0 && c !== 1 && c !== 2) return null;
    return { on: c === 1, speed: c !== 0 && SET_OK(s.ldmSetSpeedValue) ? s.ldmSetSpeedValue : null, unit: u === 1 ? 'metric' : u === 2 ? 'us' : null };
}
function cruiseHudOf(v) {
    if (!v || typeof v !== 'object' || v.ldmSymColor === undefined) return null;
    let c = enumOf(v.ldmSymColor);
    if (typeof c === 'string') c = { LDM_OFF: 0, LDM_ACTIVE: 1, LDM_UEBERTRETEN: 2, LDM_STANDBY: 3, LDM_CRITICAL: 4, LDM_BRAKE_ONLY: 5 }[c];
    if (!isNum(c) || c < 0 || c > 5) return null;
    return { on: c === 1 || c === 2, speed: c !== 0 && SET_OK(v.cruiseCtrlSpeedHUD) ? v.cruiseCtrlSpeedHUD : null, unit: null };
}
const STAGES = { P: 'P', R: 'R', N: 'N', D: 'D', 1: 'P', 2: 'R', 3: 'N', 4: 'D' };
const PROGRAMS = { S_MINUS_PROGRAMM: 'S', M_MINUS_PROGRAMM: 'M', 1: 'S', 2: 'M' };
const CONDITIONS = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5,
    PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
const KNOWN_CONDITIONS = [1, 2, 3, 5, 7, 8, 10, 12];

/** The driving experience switch: 1 Sport, 2 Sport+, 3 Sport individual, 4-6 Comfort, 7-9 Eco Pro, 10 Adaptive. */
function modeOf(raw) {
    let v = enumOf(raw);
    if (isNum(v)) {
        if (v === 2) return 'sportplus';
        if (v === 1 || v === 3) return 'sport';
        if (v >= 7 && v <= 9) return 'eco';
        if ((v >= 4 && v <= 6) || v === 10) return 'comfort';
        // plug-in hybrids (bimmer-lab, seen on a 330e): 15, 16, 23 sport, 28 boost, 18 eco, the rest of 17-22 comfort
        if (v === 15 || v === 16 || v === 23 || v === 28) return 'sport';
        if (v === 18) return 'eco';
        if (v >= 17 && v <= 22) return 'comfort';
        return v === 0 || (v >= 61 && v <= 63) ? undefined : null;      // undefined: 'no mode', said without a warning
    }
    if (typeof v !== 'string') return null;
    v = v.replace(/^PHEV_/, '');
    if (v.indexOf('BOOST') === 0) return 'sport';
    if (v.indexOf('SPORT') === 0) return /PLUS|EXPERT/.test(v) ? 'sportplus' : 'sport';
    if (v.indexOf('ECO') === 0 || v.indexOf('EFFICIEN') === 0) return 'eco';
    if (v.indexOf('COMFORT') === 0 || v.indexOf('ADAPTIVE') === 0) return 'comfort';
    if (v.indexOf('SIGNAL_') === 0 || v.indexOf('INIT') === 0) return undefined;     // the car waking: no mode yet (seen on a G20)
    return null;
}
/** M cars: M Setup's engine mode (1 Efficient, 2 Sport, 3 Sport Plus); their driving experience switch stays on Comfort. */
function mModeOf(v) {
    let n = enumOf(v && typeof v === 'object' ? v.controlDisplayEngineMode : v);
    if (typeof n === 'string') n = { KOMFORT: 1, SPORT: 2, SPORT_PLUS: 3 }[n];
    return n === 1 ? 'comfort' : n === 2 ? 'sport' : n === 3 ? 'sportplus' : null;
}

function Car(log, opts) {
    const o = opts || {};
    this.log = log || { info: function () {}, warn: function () {} };
    this.tankLitres = o.tankLitres > 0 ? o.tankLitres : 59;      // the G20 M340i's tank
    // not the head unit's clock: that one was seen to jump back 452 days while an app ran (JittersCluster)
    this.now = o.now || function () { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
    this.v = { rpm: 0, speedKmh: 0, oilC: 0, coolantC: 0, boostBar: 0, torqueNm: 0, fuelL: null, rangeKm: 0, outsideC: 0 };
    this.have = {};            // which readings the car has sent
    this.bad = {};             // since when the car has marked a reading invalid, with no good value after it
    this.at = {};              // when each last came
    this.gears = { box: null, sel: null, disp: null };      // the gear from each place a car has it: { stage, gear } or null
    this.program = null;
    this.mode = 'comfort'; this.fesWorks = false; this.mDrive = false;
    this.lam = null;           // { v, at }: lambda read from the engine computer, null until then
    this.oilP = null;          // { bar, at }: oil pressure read from the engine computer (car/main.js), null until then
    this.tune = null;          // { map: 1 to 4, at } once the tune's active map was read (car/main.js)
    this.cruise = null;        // { on, speed, unit, at, src }: the cruise control's set speed as the car last said it
    this.cruise2 = false;      // DisplayDataServer2 has given a set speed: the older display data is not listened to then
    this.cruiseSaid = ''; this.cruiseLines = 0;
    this.clock = null;         // { ms: time of day, at: when we got it }
    this.condition = undefined; this.conditionKnown = null;
    this.carUnits = { units: null, temp: null, pressure: null };     // what the car is set to show, once it says
    this.native = new Native(this.now);        // BMW's own content on the cluster (native.js)
    this.warned = {};
    this.seen = 0;             // signals taken in, for the status line
}

Car.prototype._put = function (k, v) {
    if (!isNum(v)) return;
    this.v[k] = v; this.have[k] = true; this.at[k] = this.now(); this.seen++;
    this.bad[k] = 0;
};
/** The car's 'no value' marker came for reading k (yes): remembered from the first one after a good value. */
Car.prototype._bad = function (k, yes) {
    if (yes && !this.bad[k]) this.bad[k] = this.now();
    return yes;
};
Car.prototype._once = function (key, text) {
    if (this.warned[key]) return;
    this.warned[key] = true; this.log.warn(text);
};

/** The handlers by interface and field. Each takes the field's value as the head unit hands it over. */
Car.prototype._handlers = function () {
    const self = this, h = {};
    const add = (iface, field, fn) => { (h[iface] = h[iface] || {})[field] = fn; };

    add(CDS, 'statusEngineSpeed2', (v) => {
        const raw = v.actualValueRPMEngineCrankshaft;
        if (!isNum(raw) || self._bad('rpm', raw === 65535)) return;
        const rpm = raw * 0.25;
        if (rpm >= 0 && rpm <= 9000) self._put('rpm', rpm);
    });
    add(CDS, 'statusEngineTemperature', (v) => {
        const c = v.temperatureEngineDrive, o = v.temperatureEngineOilDrive;
        if (isNum(c) && !self._bad('coolantC', c === 255)) self._put('coolantC', c - 48);
        if (isNum(o) && !self._bad('oilC', o === 255)) self._put('oilC', o - 48);
    });
    add(VEHICLE2, 'statusCarSpeed2', (v) => {
        const raw = v.speedVehicleCentreOfGravity;
        if (!isNum(raw) || self._bad('speedKmh', raw === 65535)) return;
        const kmh = raw * 0.015625;
        // over 400 km/h is the signal waking up, not the car
        if (kmh >= 0 && kmh <= 400) self._put('speedKmh', kmh);
    });
    add(VINFO, 'statusGearboxDrive', (v) => {
        const g = gearOf(v.statusActualGearDrive), s = STAGES[enumOf(v.statusActualStageDrive)];
        const b = self.gears.box || (self.gears.box = { stage: undefined, gear: undefined });
        if (s !== undefined) b.stage = s;
        else if (g === 0 && b.stage === 'D') b.stage = undefined;      // N or P now: the D heard before no longer holds
        if (g !== undefined) b.gear = g;
        if (b.stage === undefined && b.gear === undefined) self.gears.box = null;
        self.seen++;
    });
    // the same from the two other places a car has it. Each keeps its own last value, and a value that cannot be read
    // clears it (a manual sends R with reverse in and 'no value' otherwise: that R must not stay). _gear() picks.
    const other = (key, name, got, raw) => {
        self._once('gear:' + name, 'gear: from ' + name + ' (' + JSON.stringify(raw) + ')');
        self.gears[key] = got || null; self.seen++;
    };
    add(VINFO, 'DataPowerTrain2', (v) => { other('sel', 'DataPowerTrain2', selectionOf(v.statusGearSelectionDrive), v.statusGearSelectionDrive); });
    add(POWERTRAIN, 'dataDisplayGearboxSecure', (v) => { other('disp', 'the cluster\'s own gear', displayGearOf(v), [v.dummy1, v.dummy4]); });
    add(MDRIVE, 'dataDisplayGearbox', (v) => {
        const raw = enumOf(v.displayProgramGearbox);
        self.program = PROGRAMS[raw] || null;
        self.seen++;
    });
    add(MDRIVE, 'controlDisplayMSystems', (v) => {
        const m = mModeOf(v);
        if (!m || self.fesWorks) return;
        if (!self.mDrive) self.log.info('drive mode: from M Drive (M Setup\'s engine mode)');
        self.mDrive = true; self.mode = m; self.have.mode = true; self.seen++;
    });
    add(FES, 'statusFESVehicleDynamicSwitchHMI', (v) => {
        const raw = v.actualValueModeDrivingExperience;
        if (raw === undefined || raw === null) return;
        const m = modeOf(raw);
        if (m === undefined) return;
        if (!m) { self._once('mode:' + raw, 'drive mode not recognised: ' + JSON.stringify(raw) + ' (kept ' + self.mode + ')'); return; }
        if (m !== 'comfort') self.fesWorks = true;
        if (self.mDrive && !self.fesWorks) return;       // an M car: M Drive has the mode
        if (m !== self.mode) self.log.info('drive mode: ' + m + ' (' + JSON.stringify(raw) + ')');
        self.mode = m; self.have.mode = true; self.seen++;
    });
    add(FES, 'statusSwitchDriveDynamicSport2', (v) => {
        const raw = v.displayBoostPressure;
        if (!isNum(raw) || self._bad('boostBar', raw === 255)) return;
        self._put('boostBar', raw);       // in the car's own pressure unit: scaled when read (_boostBar)
    });
    add(FES, 'statusActualValueTorque2', (v) => {
        // 12 bit, 0.5 Nm a step with 0 Nm at 2047; 4095 and up is 'no value'
        const raw = v.actualValueTorqueCrankshaft;
        if (!isNum(raw) || self._bad('torqueNm', raw >= 4095)) return;
        self._put('torqueNm', Math.max(0, raw * 0.5 - 1023.5));
    });
    add(KOMBI, 'statusRangeTankStatus', (v) => {
        const f = v.fluidLevelFuelTank, r = v.range;
        if (isNum(f) && !self._bad('fuelL', f >= 255) && f >= 0) self._put('fuelL', f);
        if (isNum(r) && !self._bad('rangeKm', r >= 4095) && r >= 0) self._put('rangeKm', r);
    });
    add(KOMBI, 'statusShowTimeDate', (v) => {
        // the time the cluster itself shows; the state is odd while it shows one, 15 is 'not filled in'
        const st = v.statusDisplayClockTimeDate, hh = v.displayHour, mi = v.displayMinute;
        if (!isNum(st) || st === 15 || st % 2 !== 1) return;
        if (!(isNum(hh) && hh >= 0 && hh < 24 && isNum(mi) && mi >= 0 && mi < 60)) return;
        const sec = isNum(v.displaySecond) && v.displaySecond >= 0 && v.displaySecond < 60 ? v.displaySecond : 0;
        self.clock = { ms: ((hh * 60 + mi) * 60 + sec) * 1000, at: self.now() };
        self.have.time = true; self.seen++;
    });
    const unit = (key, got) => {
        if (!got || self.carUnits[key] === got) return;
        self.carUnits[key] = got; self.have.units = true;
        self.log.info('the car shows ' + (key === 'units' ? 'speed' : key) + ' in ' + (got === 'us' ? 'mph' : got === 'metric' ? 'km/h' : got === 'f' ? '\u00b0F' : got === 'c' ? '\u00b0C' : got));
    };
    add(VEHICLE, 'statusNewCurrentUnitsStatusExt', (v) => {
        unit('temp', tempUnitOf(v.unitOfMeasurementTemperature));
        unit('pressure', pressureUnitOf(v.unitOfMeasurementAirPressure));
    });
    add(KOMBI, 'statusBordcomputerAverage', (v) => {
        unit('units', speedUnitOf(v.statusUnitOfMeasurementSpeedBC));
    });
    add(KOMBI, 'statusMenuCCMessage', (v) => { self.native.feedCheckControl(v); });
    add(LIGHT, 'IndicatorSteeringColumn', (v) => {
        const note = self.native.feedStalk(v && isNum(v.operationColumnStalks) ? v.operationColumnStalks : undefined);
        if (note) self.log.info(note);
    });
    // the cruise control. Each source is named in the log when it first speaks, and each change after that, so a
    // drive's log shows which of the two this car fills and whether it matches BMW's own display.
    const cruise = (src, c, raw) => {
        if (!self.warned['cruise:' + src]) { self.warned['cruise:' + src] = true; self.log.info('cruise: ' + src + ' heard (' + JSON.stringify(raw) + ')' + (c ? '' : ': not understood')); }
        if (!c) return;
        if (src === 'DDS2' && (c.on || c.speed !== null)) self.cruise2 = true;
        if (src === 'DDS' && self.cruise2) return;
        self.cruise = { on: c.on, speed: c.speed, unit: c.unit, at: self.now(), src: src };
        const said = src + (c.speed === null ? ' off' : (c.on ? ' holding ' : ' stored ') + c.speed + (c.unit === 'us' ? ' mph' : c.unit === 'metric' ? ' km/h' : ''));
        if (said !== self.cruiseSaid && self.cruiseLines < CRUISE_LINES) { self.cruiseSaid = said; self.cruiseLines++; self.log.info('cruise: ' + said); }
        self.seen++;
    };
    add(DDS2, 'functionalLibraryData', (v) => { cruise('DDS2', cruise2Of(v), v && { set: v.ldmSetSpeed, icon: v.ldmIconId, state: v.ldmIconState, unit: v.speed && v.speed.unitFirstSpeed }); });
    add(DDS, 'functionalLibraryData', (v) => { cruise('DDS', cruiseHudOf(v), v && { colour: v.ldmSymColor, sym: v.ldmSym, set: v.cruiseCtrlSpeedHUD }); });
    add(ENV, 'ExteriorTemperature', (v) => {
        const t = v.temperatureExterior;
        if (isNum(t) && !self._bad('outsideC', t === 255)) self._put('outsideC', t * 0.5 - 40);
    });
    // some cars send only the copy without a checksum (the kit's condition.js): both are heard. One copy saying
    // 'no value' does not count while the other has named the state within the last three seconds.
    const condition = (field) => (v) => {
        const raw = enumOf(v.statusConditionVehicle);
        if (raw === undefined || raw === null) return;
        const n = isNum(raw) ? raw : CONDITIONS[raw];
        const known = KNOWN_CONDITIONS.indexOf(n) >= 0;
        if (!known && self.condBy && self.condBy !== field && self.now() - self.condAt < 3000) return;
        const before = self.vehicle();
        self.conditionKnown = known;
        if (known) { self.condition = n; self.condAt = self.now(); self.condBy = field; }
        else self._once('cond:' + raw, 'vehicle state not known: ' + JSON.stringify(raw) + ' (nothing new is drawn while it lasts)');
        if (self.vehicle() !== before) self.log.info('vehicle state ' + (known ? n : JSON.stringify(raw)) + ': ' + self.vehicle());
    };
    add(VCOND, 'VehicleCondition', condition('crc'));
    add(VCOND, 'vehicleConditionNoCrc', condition('plain'));
    return h;
};

/** { interface: { field: guarded handler } }, for the kit's signals.watch(). */
Car.prototype.watches = function () {
    const self = this, raw = this._handlers(), out = {};
    Object.keys(raw).forEach((iface) => {
        out[iface] = {};
        Object.keys(raw[iface]).forEach((field) => {
            const fn = raw[iface][field];
            out[iface][field] = function (value) {
                try { if (value !== undefined && value !== null) fn(value); }
                catch (e) { self._once('h:' + iface + field, 'signal ' + field + ' not read: ' + (e && e.message || e)); }
            };
        });
    });
    return out;
};

/** One signal by hand (tests, the bench). */
Car.prototype.feed = function (iface, field, value) {
    if (!this._w) this._w = this.watches();
    const fn = this._w[iface] && this._w[iface][field];
    if (fn) fn(value);
};

/**
 * May the cluster be drawn on now (after cauliflowermossgrape's Redline and bimmer-lab's vehicle_state.js): the
 * display service counts layers made as the cluster goes away at switch-off against the app.
 *   'drop'  off, parked or drive readiness ending (5 and lower, 12): take down what is up
 *   'hold'  drive readiness starting (8) or a state we do not know: keep what is up, make nothing new
 *   'free'  ignition on (7), driving (10), or a car that never sends the state
 */
Car.prototype.vehicle = function () {
    const c = this.condition;
    if (isNum(c) && (c <= 5 || c === 12)) return 'drop';
    if (this.conditionKnown === false || c === 8) return 'hold';
    return 'free';
};

/** The cruise control's set speed in km/h and whether the car is holding it: { kmh, on }, or null while there is none
 *  (off, not heard for CRUISE_FRESH_MS, or a speed whose unit is not known yet). */
Car.prototype._cruise = function () {
    const c = this.cruise;
    if (!c || c.speed === null || this.now() - c.at > CRUISE_FRESH_MS) return null;
    const unit = c.unit || this.carUnits.units;
    if (!unit) return null;
    return { kmh: unit === 'us' ? c.speed * 1.609344 : c.speed, on: c.on };
};

/** The gear as the car has it now: the gearbox's own message first, then the selection, then the cluster's own gear
 *  (the order the MGU App Kit reads them in); null when none has a value. */
Car.prototype._gear = function () { const g = this.gears; return g.box || g.sel || g.disp || null; };
Car.prototype._gearText = function () {
    const src = this._gear();
    if (!src) return '';                              // no reading: themes print dashes (state().have.gear)
    const st = src.stage, g = src.gear;
    if (st === 'P' || st === 'R' || st === 'N') return st;
    if (g === -1) return 'R';
    if (g === 0 || g === undefined) return st === 'D' ? 'D' : (this.v.speedKmh < 1 ? 'P' : 'N');      // never an invented D
    return st === 'D' ? (this.program || 'D') + g : String(g);      // a manual, or the lever's place not known: the bare gear
};

/** Boost in bar. The car sends it in the unit it is set to show: 0.01 bar (or 1 kPa) a step, but 0.1 psi a step on a
 *  car set to psi (car_vitals, issue #186). Scaled here, as the unit can arrive after the first value. */
Car.prototype._boostBar = function () {
    return this.carUnits.pressure === 'psi' ? this.v.boostBar * 0.1 / 14.5038 : this.v.boostBar * 0.01;
};

Car.prototype._time = function (clock) {
    if (!this.clock) return '';
    const D = 86400000, t = (((this.clock.ms + (this.now() - this.clock.at)) % D) + D) % D;
    return clockText(Math.floor(t / 3600000), Math.floor(t / 60000) % 60, clock);
};

/**
 * The driver's choices, from the app's settings (get(key) -> value), as themes and the app use them.
 *   units         'auto' (each unit as the car is set to show it; US until the car says), 'us', 'metric', 'uk'
 *   clock         'auto' | '12' | '24'  (no signal for the car's own 12 / 24 h choice is known: auto is 24)
 *   sweep         false: no start-up sweep
 *   keepMap       'off' | 'auto' | 'always';  keepWarnings, keepService, keepLists: false to let a theme cover them
 * Anything missing or not understood is the default, so a settings file from another version cannot break a theme.
 */
Car.prototype.prefs = function (get) {
    const g = (k) => { try { return get ? get(k) : undefined; } catch (e) { return undefined; } };
    const set = UNIT_SETS[g('units')] || {}, car = this.carUnits, map = g('keepMap'), clock = g('clock');
    return {
        units: set.units || car.units || 'us', temp: set.temp || car.temp || 'f', pressure: set.pressure || car.pressure || 'psi',
        clock: clock === '12' ? '12' : '24',
        sweep: g('sweep') !== false,
        keep: { map: map === 'off' || map === 'always' ? map : 'auto', warnings: g('keepWarnings') !== false,
            service: g('keepService') !== false, lists: g('keepLists') !== false },
    };
};

/**
 * Which readings are real now, by their names in the state (this is state().have). A reading is missing until the
 * car has sent it, and again once the car has marked it invalid for longer than STALE_MS with no good value since
 * (a single invalid marker keeps the last reading, as before). A missing reading is 0 in the state, and themes
 * print dashes for it (kit.js has()).
 */
Car.prototype._real = function () {
    const now = this.now(), h = this.have, bad = this.bad;
    const ok = (k) => h[k] === true && !(bad[k] && now - bad[k] > STALE_MS);
    return { speedKmh: ok('speedKmh'), rpm: ok('rpm'), gear: this._gear() !== null, mode: h.mode === true,
        oilC: ok('oilC'), coolantC: ok('coolantC'), boostBar: ok('boostBar'), fuel: ok('fuelL'), rangeKm: ok('rangeKm'),
        time: h.time === true, outsideC: ok('outsideC'), powerKw: ok('torqueNm') && ok('rpm'),
        oilBar: !!this.oilP && now - this.oilP.at < OIL_FRESH_MS, afr: !!this.lam && now - this.lam.at < OIL_FRESH_MS };
};

/** The state a theme draws: always whole numbers and strings a theme can show, whatever the car has sent so far.
 *  p: what prefs() gave, or just 'us' / 'metric' (temperature and pressure then follow the speed's unit). */
Car.prototype.state = function (p) {
    const v = this.v, have = this._real(), cc = this._cruise();
    const fuel = !have.fuel ? 0 : Math.max(0, Math.min(1, v.fuelL / this.tankLitres));
    const o = p && typeof p === 'object' ? p : {};
    const units = (o.units || p) === 'metric' ? 'metric' : 'us', k = o.keep || {};
    return {
        speedKmh: have.speedKmh ? v.speedKmh : 0, rpm: have.rpm ? v.rpm : 0, gear: this._gearText(), mode: this.mode, units: units,
        temp: o.temp === 'f' || o.temp === 'c' ? o.temp : units === 'us' ? 'f' : 'c',
        pressure: o.pressure === 'psi' || o.pressure === 'bar' ? o.pressure : units === 'us' ? 'psi' : 'bar',
        clock: o.clock === '12' ? '12' : '24',
        keep: { map: k.map === 'off' || k.map === 'always' ? k.map : 'auto', warnings: k.warnings !== false, service: k.service !== false, lists: k.lists !== false },
        oilC: have.oilC ? v.oilC : 0, coolantC: have.coolantC ? v.coolantC : 0, boostBar: have.boostBar ? this._boostBar() : 0,
        fuel: fuel, rangeKm: have.rangeKm ? v.rangeKm : 0, time: this._time(o.clock), outsideC: have.outsideC ? v.outsideC : 0,
        powerKw: have.powerKw ? v.torqueNm * v.rpm / 9549.3 : 0,
        oilBar: have.oilBar ? this.oilP.bar : 0,
        afr: have.afr ? this.lam.v * 14.7 : 0,        // lambda as a petrol air-fuel ratio (14.7 = lambda 1)
        // the cruise control: the set speed (0: none) and 'on' while the car holds it, 'ready' while it is only stored
        cruiseKmh: cc ? cc.kmh : 0, cruise: cc ? (cc.on ? 'on' : 'ready') : '',
        // the tune's active map (MHD, read by car/main.js): 1 to 4 in Sport and Sport Plus while the reading is fresh, else 0
        tune: this.tune && (this.mode === 'sport' || this.mode === 'sportplus') && this.now() - this.tune.at < TUNE_FRESH_MS ? this.tune.map : 0,
        have: have,
    };
};

/** One line for the app's status row: what the car has sent. */
Car.prototype.text = function () {
    const want = ['rpm', 'speedKmh', 'gear', 'mode', 'oilC', 'boostBar', 'fuelL', 'time'];
    const miss = want.filter((k) => (k === 'gear' ? !this._gear() : !this.have[k]));
    return miss.length ? 'waiting for ' + miss.join(', ').replace('speedKmh', 'speed').replace('oilC', 'temperatures').replace('boostBar', 'boost').replace('fuelL', 'fuel')
        : 'all car data in';
};

/** What app.json must list under "signals" for these handlers ("rs": read and subscribe, "s": subscribe). */
Car.SIGNALS = (function () {
    const s = {};
    s[CDS] = { statusEngineSpeed2: 'rs', statusEngineTemperature: 'rs' };
    s[VEHICLE2] = { statusCarSpeed2: 'rs' };
    s[FES] = { statusFESVehicleDynamicSwitchHMI: 'rs', statusSwitchDriveDynamicSport2: 'rs', statusActualValueTorque2: 'rs' };
    s[VINFO] = { statusGearboxDrive: 's', DataPowerTrain2: 's' };
    s[POWERTRAIN] = { dataDisplayGearboxSecure: 's', _optional: 'the gear the cluster itself shows, for cars that send no other' };
    s[KOMBI] = { statusRangeTankStatus: 'rs', statusShowTimeDate: 'rs', statusBordcomputerAverage: 'rs', statusMenuCCMessage: 'rs' };
    s[LIGHT] = { IndicatorSteeringColumn: 's', _optional: 'the stalk is only watched, to learn which value is the trip button' };
    s[VEHICLE] = { statusNewCurrentUnitsStatusExt: 'rs' };
    s[MDRIVE] = { dataDisplayGearbox: 's', controlDisplayMSystems: 'rs', _optional: 'S or M next to the gear; an M car\'s drive mode' };
    s[ENV] = { ExteriorTemperature: 's' };
    s[DDS2] = { functionalLibraryData: 'rs', _optional: 'the cruise control\'s set speed, as the cluster shows it' };
    s[DDS] = { functionalLibraryData: 'rs', _optional: 'the same on cars that fill the older display data' };
    s[VCOND] = { VehicleCondition: 's', vehicleConditionNoCrc: 's', _optional: 'the car switching off: nothing new is drawn while it does' };
    return s;
}());
Car.modeOf = modeOf;
Car.gearOf = gearOf;
Car.selectionOf = selectionOf;
Car.displayGearOf = displayGearOf;
Car.clockText = clockText;

module.exports = Car;
