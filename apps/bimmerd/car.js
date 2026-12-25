'use strict';
/**
 * The car's side of the app: turns the head unit's vehicle signals into the one state object every theme draws
 * from (the same object the simulator makes up).
 *
 *   const car = new Car(log, { tankLitres: 59 });
 *   car.watches()     { interface: { field: handler } } for the kit's signals.watch()
 *   car.feed(interface, field, value)    the same, by hand (the tests and the bench)
 *   car.state(units)  -> { speedKmh, rpm, gear, mode, units, oilC, coolantC, boostBar, fuel, rangeKm, time,
 *                          outsideC, powerKw, have }
 *   car.vehicle()     -> 'free' | 'hold' | 'drop': whether the cluster may be drawn on now
 *
 * Signals, scalings and enum values are the ones the working cluster apps use (cauliflowermossgrape's MGU App Kit
 * kit/runtime/car.js and bimmer-lab's shared/hud.js, both MIT): facts taken from them, the code here is ours.
 * What cars were seen to do wrong is handled here, so a theme never has to:
 *   - a value marked invalid (65535, 255, 4095) is not a reading: the last good one stays;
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

const isNum = (v) => typeof v === 'number' && isFinite(v);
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
const STAGES = { P: 'P', R: 'R', N: 'N', D: 'D', 1: 'P', 2: 'R', 3: 'N', 4: 'D' };
const PROGRAMS = { S_MINUS_PROGRAMM: 'S', M_MINUS_PROGRAMM: 'M', 1: 'S', 2: 'M' };
const CONDITIONS = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5,
    PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
const KNOWN_CONDITIONS = [1, 2, 3, 5, 7, 8, 10, 12];

/** The driving experience switch: 1 Sport, 2 Sport+, 3 Sport individual, 4-6 Comfort, 7-9 Eco Pro, 10 Adaptive. */
function modeOf(raw) {
    const v = enumOf(raw);
    if (isNum(v)) {
        if (v === 2) return 'sportplus';
        if (v === 1 || v === 3) return 'sport';
        if (v >= 7 && v <= 9) return 'eco';
        if ((v >= 4 && v <= 6) || v === 10) return 'comfort';
        return null;
    }
    if (typeof v !== 'string') return null;
    if (v.indexOf('SPORT') === 0) return /PLUS|EXPERT/.test(v) ? 'sportplus' : 'sport';
    if (v.indexOf('ECO') === 0 || v.indexOf('EFFICIEN') === 0) return 'eco';
    if (v.indexOf('COMFORT') === 0 || v.indexOf('ADAPTIVE') === 0) return 'comfort';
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
    this.now = o.now || Date.now;
    this.v = { rpm: 0, speedKmh: 0, oilC: 0, coolantC: 0, boostBar: 0, torqueNm: 0, fuelL: null, rangeKm: 0, outsideC: 0 };
    this.have = {};            // which readings the car has sent
    this.at = {};              // when each last came
    this.gear = undefined; this.stage = undefined; this.program = null;
    this.mode = 'comfort'; this.fesWorks = false; this.mDrive = false;
    this.clock = null;         // { ms: time of day, at: when we got it }
    this.condition = undefined; this.conditionKnown = null;
    this.warned = {};
    this.seen = 0;             // signals taken in, for the status line
}

Car.prototype._put = function (k, v) {
    if (!isNum(v)) return;
    this.v[k] = v; this.have[k] = true; this.at[k] = this.now(); this.seen++;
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
        if (!isNum(raw) || raw === 65535) return;
        const rpm = raw * 0.25;
        if (rpm >= 0 && rpm <= 9000) self._put('rpm', rpm);
    });
    add(CDS, 'statusEngineTemperature', (v) => {
        const c = v.temperatureEngineDrive, o = v.temperatureEngineOilDrive;
        if (isNum(c) && c !== 255) self._put('coolantC', c - 48);
        if (isNum(o) && o !== 255) self._put('oilC', o - 48);
    });
    add(VEHICLE2, 'statusCarSpeed2', (v) => {
        const raw = v.speedVehicleCentreOfGravity;
        if (!isNum(raw) || raw === 65535) return;
        const kmh = raw * 0.015625;
        // over 400 km/h is the signal waking up, not the car
        if (kmh >= 0 && kmh <= 400) self._put('speedKmh', kmh);
    });
    add(VINFO, 'statusGearboxDrive', (v) => {
        const g = gearOf(v.statusActualGearDrive), s = STAGES[enumOf(v.statusActualStageDrive)];
        if (s !== undefined) { self.stage = s; self.have.gear = true; }
        if (g !== undefined) { self.gear = g; self.have.gear = true; }
        self.seen++;
    });
    add(MDRIVE, 'dataDisplayGearbox', (v) => {
        const raw = enumOf(v.displayProgramGearbox);
        self.program = PROGRAMS[raw] || null;
        self.seen++;
    });
    add(MDRIVE, 'controlDisplayMSystems', (v) => {
        const m = mModeOf(v);
        if (!m || self.fesWorks) return;
        if (!self.mDrive) self.log.info('drive mode: from M Drive (M Setup\'s engine mode)');
        self.mDrive = true; self.mode = m;
    });
    add(FES, 'statusFESVehicleDynamicSwitchHMI', (v) => {
        const raw = v.actualValueModeDrivingExperience;
        if (raw === undefined || raw === null) return;
        const m = modeOf(raw);
        if (!m) { self._once('mode:' + raw, 'drive mode not recognised: ' + JSON.stringify(raw) + ' (kept ' + self.mode + ')'); return; }
        if (m !== 'comfort') self.fesWorks = true;
        if (self.mDrive && !self.fesWorks) return;       // an M car: M Drive has the mode
        if (m !== self.mode) self.log.info('drive mode: ' + m + ' (' + JSON.stringify(raw) + ')');
        self.mode = m; self.have.mode = true; self.seen++;
    });
    add(FES, 'statusSwitchDriveDynamicSport2', (v) => {
        const raw = v.displayBoostPressure;
        if (!isNum(raw) || raw === 255) return;
        self._put('boostBar', raw * 0.01);
    });
    add(FES, 'statusActualValueTorque2', (v) => {
        // 12 bit, 0.5 Nm a step with 0 Nm at 2047; 4095 and up is 'no value'
        const raw = v.actualValueTorqueCrankshaft;
        if (!isNum(raw) || raw >= 4095) return;
        self._put('torqueNm', Math.max(0, raw * 0.5 - 1023.5));
    });
    add(KOMBI, 'statusRangeTankStatus', (v) => {
        const f = v.fluidLevelFuelTank, r = v.range;
        if (isNum(f) && f >= 0 && f < 255) self._put('fuelL', f);
        if (isNum(r) && r >= 0 && r < 4095) self._put('rangeKm', r);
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
    add(ENV, 'ExteriorTemperature', (v) => {
        const t = v.temperatureExterior;
        if (isNum(t) && t !== 255) self._put('outsideC', t * 0.5 - 40);
    });
    add(VCOND, 'VehicleCondition', (v) => {
        const raw = enumOf(v.statusConditionVehicle);
        if (raw === undefined || raw === null) return;
        const n = isNum(raw) ? raw : CONDITIONS[raw];
        const known = KNOWN_CONDITIONS.indexOf(n) >= 0;
        const before = self.vehicle();
        self.conditionKnown = known;
        if (known) self.condition = n;
        else self._once('cond:' + raw, 'vehicle state not known: ' + JSON.stringify(raw) + ' (nothing new is drawn while it lasts)');
        if (self.vehicle() !== before) self.log.info('vehicle state ' + (known ? n : JSON.stringify(raw)) + ': ' + self.vehicle());
    });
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

Car.prototype._gearText = function () {
    const st = this.stage, g = this.gear;
    if (st === 'P' || st === 'R' || st === 'N') return st;
    if (g === -1) return 'R';
    if (g === 0 || g === undefined) return st === 'D' ? 'D' : (this.v.speedKmh < 1 ? 'P' : 'D');
    return (this.program || 'D') + g;
};

Car.prototype._time = function () {
    if (!this.clock) return '';
    const t = (this.clock.ms + (this.now() - this.clock.at)) % 86400000;
    const hh = Math.floor(t / 3600000), mi = Math.floor(t / 60000) % 60;
    return (hh < 10 ? '0' : '') + hh + ':' + (mi < 10 ? '0' : '') + mi;
};

/** The state a theme draws: always whole numbers and strings a theme can show, whatever the car has sent so far. */
Car.prototype.state = function (units) {
    const v = this.v;
    const fuel = v.fuelL === null ? 0 : Math.max(0, Math.min(1, v.fuelL / this.tankLitres));
    return {
        speedKmh: v.speedKmh, rpm: v.rpm, gear: this._gearText(), mode: this.mode, units: units === 'metric' ? 'metric' : 'us',
        oilC: v.oilC, coolantC: v.coolantC, boostBar: v.boostBar,
        fuel: fuel, rangeKm: v.rangeKm, time: this._time(), outsideC: v.outsideC,
        powerKw: v.torqueNm * v.rpm / 9549.3,
        have: this.have,
    };
};

/** One line for the app's status row: what the car has sent. */
Car.prototype.text = function () {
    const want = ['rpm', 'speedKmh', 'gear', 'mode', 'oilC', 'boostBar', 'fuelL', 'time'];
    const miss = want.filter((k) => !this.have[k]);
    return miss.length ? 'waiting for ' + miss.join(', ').replace('speedKmh', 'speed').replace('oilC', 'temperatures').replace('boostBar', 'boost').replace('fuelL', 'fuel')
        : 'all car data in';
};

/** What app.json must list under "signals" for these handlers ("rs": read and subscribe, "s": subscribe). */
Car.SIGNALS = (function () {
    const s = {};
    s[CDS] = { statusEngineSpeed2: 'rs', statusEngineTemperature: 'rs' };
    s[VEHICLE2] = { statusCarSpeed2: 'rs' };
    s[FES] = { statusFESVehicleDynamicSwitchHMI: 'rs', statusSwitchDriveDynamicSport2: 'rs', statusActualValueTorque2: 'rs' };
    s[VINFO] = { statusGearboxDrive: 's' };
    s[KOMBI] = { statusRangeTankStatus: 'rs', statusShowTimeDate: 'rs' };
    s[MDRIVE] = { dataDisplayGearbox: 's', controlDisplayMSystems: 'rs', _optional: 'S or M next to the gear; an M car\'s drive mode' };
    s[ENV] = { ExteriorTemperature: 's' };
    s[VCOND] = { VehicleCondition: 's', _optional: 'the car switching off: nothing new is drawn while it does' };
    return s;
}());
Car.modeOf = modeOf;
Car.gearOf = gearOf;

module.exports = Car;
