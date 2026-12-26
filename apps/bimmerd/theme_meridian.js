'use strict';
/**
 * Meridian: two machined dials and a quiet centre column, drawn for the 1920x644 above BMW's own
 * bottom strip (which keeps its gear, clock and temperature).
 *
 * How it is drawn:
 *   - everything that never moves (the ground, each dial's body, bezel and glass) is a picture baked on a
 *     PC by tools/bake.py; the cluster's GPU only draws what moves, which keeps its load small;
 *   - every edge antialiased from its distance in pixels, every gradient dithered so dark fades do not
 *     band on the 8-bit panel;
 *   - everything is lit from one lamp, up and to the left: the bezels' chamfers, the wells' lips, the
 *     card's top edge and the shadows all agree, which is what makes flat pixels read as objects;
 *   - ticks and numerals come from a face baked at 4x and filtered down (tools/bake.py), sampled 1:1;
 *   - the pointer, the lit arc and the brightening numerals all follow one Channel, which the cluster's
 *     renderer animates every frame, so nothing steps;
 *   - readouts are text layers at their fonts' baked size;
 *   - both pointers sweep their scales once when the theme comes up; the rev counter keeps a mark where the
 *     revs last peaked and beats red at the drive mode's red point; its well flares when the gear changes;
 *     the tiles between the dials are panes of glass, each lit in its own colour;
 *   - with BMW's map up (s.bmw.map) the dials are drawn smaller and further apart, the map stands between them in a
 *     frame of the drive mode's colour, and the tiles stand in a column each side of it.
 *
 * Plain Node 8.
 */
const COMMON = [
    'precision highp float;',
    'varying vec2 v_uv;',
    'uniform vec2 u_size;',
    'float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*0.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}',
    // triangular noise of one 8-bit step: hides banding, invisible itself
    'vec3 dither(vec3 c){vec2 p=gl_FragCoord.xy;return c+(hash(p)+hash(p+71.7)-1.0)/255.0;}',
    // coverage of a pixel whose centre is d px outside an edge
    'float cov(float d){return clamp(0.5-d,0.0,1.0);}',
    // toward the lamp, in the screen's own axes (y down)
    'const vec2 LAMP=vec2(-0.53,-0.85);',
].join('\n');

/* The ground is a picture baked on a PC (tools/bake.py bake_ground): all it has to do on the car is add
 * the drive mode's colour. A heavy shader over the whole panel is what has blacked out clusters. */
const GROUND_FS = COMMON + [
    'uniform sampler2D u_tex;',
    'uniform vec3 u_accent;',
    'uniform vec2 u_covers;',      // the panel area the picture spans
    'void main(){',
    '  vec4 t=texture2D(u_tex,v_uv*u_size/u_covers);',
    '  gl_FragColor=vec4(dither((t.rgb+u_accent*t.a)*0.1),1.0);',
    '}',
].join('\n');

/* The stage's lit edge needs whole-pixel sharpness, so the ground's last 20 rows are still computed:
 * the same light as the baked picture, on one sixtieth of the pixels. */
const STAGE_FS = COMMON + [
    'uniform vec3 u_accent;',
    'uniform vec4 u_dials;',       // the two dials' centres: x, y, x, y
    'uniform float u_y0;',         // the strip's top on the panel
    'void main(){',
    '  vec2 p=v_uv*u_size+vec2(0.0,u_y0);',
    '  float y=p.y/660.0;',
    '  vec3 c=mix(vec3(0.022,0.026,0.034),vec3(0.006,0.007,0.010),y);',
    '  float dl=length(p-u_dials.xy),dr=length(p-u_dials.zw);',
    '  float pool=exp(-dl*dl/135000.0)+exp(-dr*dr/135000.0);',
    '  c+=(vec3(0.014,0.016,0.021)+u_accent*0.024)*pool;',
    '  float cx=(p.x-960.0)/250.0;',
    '  c+=vec3(0.010,0.012,0.016)*exp(-cx*cx)*(1.0-0.7*y);',
    // the stage: a lit edge the dials stand on, and their light spilling over it
    '  float fy=628.0;',
    '  float ex=exp(-pow((p.x-u_dials.x)/330.0,4.0))+exp(-pow((p.x-u_dials.z)/330.0,4.0));',
    '  c+=(vec3(0.16,0.17,0.19)+u_accent*0.30)*cov(abs(p.y-fy)-0.5)*ex;',
    '  float below=max(p.y-fy,0.0);',
    '  float sx=exp(-pow((p.x-u_dials.x)/250.0,2.0))+exp(-pow((p.x-u_dials.z)/250.0,2.0));',
    '  c+=(vec3(0.018,0.020,0.024)+u_accent*0.060)*sx*exp(-below/11.0)*step(fy,p.y);',
    // each dial's shadow, thrown down and to the right of it
    '  vec2 off=vec2(5.0,9.0);',
    '  float sh=exp(-max(length(p-u_dials.xy-off)-268.0,0.0)/13.0)+exp(-max(length(p-u_dials.zw-off)-268.0,0.0)/13.0);',
    '  c*=1.0-0.62*min(sh,1.0);',
    '  vec2 q=(p-vec2(960.0,330.0))/vec2(960.0,330.0);',
    '  c*=1.0-0.22*dot(q,q);',
    '  gl_FragColor=vec4(dither(c),1.0);',
    '}',
].join('\n');

/* A dial. Its body (dished face, well, glass, bezel) is a baked picture; the shader draws only what
 * moves or changes: the arcs, the pointer, and the scale's ink brightening as the pointer passes. */
const DIAL_FS = COMMON + [
    'uniform sampler2D u_base;',
    'uniform sampler2D u_face;',
    'uniform float u_val;',        // the pointer, 0..1 along the scale
    'uniform vec3 u_accent;',
    'uniform vec2 u_aux;',         // the small gauge in the dial's base, 0..1, and 1: that gauge in amber
    'uniform float u_show;',       // the whole dial's alpha: it fades when the layout changes
    'uniform vec2 u_th;',          // the rev counter: amber and red from here (2, 2: the accent)
    'uniform float u_peak;',       // the rev counter: a marker where the revs last peaked (-1: none)
    'uniform float u_flash;',      // the rev counter at its red point: 0.5 .. 1, red, dim to bright (0: not)
    'vec3 ramp(float t,vec2 th){return mix(mix(vec3(0.20,0.95,0.38),vec3(1.0,0.70,0.08),smoothstep(th.x-0.008,th.x+0.008,t)),vec3(1.0,0.14,0.10),smoothstep(th.y-0.008,th.y+0.008,t));}',
    'const float PI=3.14159265;',
    'const float SW=4.71238898;',  // the scale's sweep: 270 degrees, from 225 clockwise
    'float blade(vec2 p,float th){',
    '  float al=p.x*sin(th)-p.y*cos(th),pe=p.x*cos(th)+p.y*sin(th);',
    '  return max(abs(pe)-1.7,max(207.0-al,al-252.0));',
    '}',
    'void main(){',
    '  vec2 p=v_uv*u_size-0.5*u_size;',
    '  float r=length(p);',
    '  float a=atan(p.x,-p.y);',                 // 0 up, clockwise
    '  float t=(a+0.5*SW)/SW;',                  // 0..1 along the scale
    '  float R0=257.0,Rt=246.0,RW=150.0;',
    '  vec4 base=texture2D(u_base,v_uv);',
    '  vec3 c=base.rgb*base.rgb;',               // stored as square roots
    '  float in0=cov(r-R0);',                    // inside the bezel
    // the track and the lit arc on it
    '  float dt=abs(r-Rt)-2.5;',
    '  float lo=t*SW*r,hi=(1.0-t)*SW*r;',        // px along the arc from the scale's two ends
    '  float inScale=clamp(lo+0.5,0.0,1.0)*clamp(hi+0.5,0.0,1.0);',
    '  c=mix(c,vec3(0.075,0.087,0.108),cov(dt)*inScale);',
    '  float head=(u_val-t)*SW*r;',              // px behind the pointer
    '  float lit=clamp(head+0.5,0.0,1.0)*clamp(lo+0.5,0.0,1.0);',
    '  float rd=clamp(u_flash*2.0,0.0,1.0);',
    '  vec3 hot=mix(u_th.x<1.5?ramp(t,u_th):u_accent,vec3(1.0,0.14,0.10),rd)*mix(1.0,0.42+0.58*clamp(u_flash*2.0-1.0,0.0,1.0),rd);',
    '  float near=clamp(1.0-(u_val-t)/0.42,0.0,1.0);',
    '  c=mix(c,hot*(0.50+0.50*near),cov(dt)*lit);',
    '  c+=hot*0.26*exp(-max(dt,0.0)/8.0)*lit*(0.25+0.75*near)*in0;',
    // where the revs last peaked: a short bright mark across the track
    '  c=mix(c,vec3(1.0,0.96,0.88),cov(abs(t-u_peak)*SW*r-1.6)*cov(abs(r-Rt)-6.0)*step(0.0,u_peak));',
    // a fading wash behind the pointer, inside the tick band
    '  float band=smoothstep(RW+2.0,RW+26.0,r)*(1.0-smoothstep(222.0,243.0,r));',
    '  c+=hot*0.085*band*lit*clamp(1.0-(u_val-t)/0.14,0.0,1.0);',
    // the small gauge in the base, between the scale's two ends: 60 degrees, filling left to right
    '  float b=(a>0.0?PI:-PI)-a;',               // 0 down, positive to the right
    '  float s=(b+0.5236)/1.0472;',
    '  float inAux=clamp(s*1.0472*r+0.5,0.0,1.0)*clamp((1.0-s)*1.0472*r+0.5,0.0,1.0);',
    '  float auxLit=clamp((u_aux.x-s)*1.0472*r+0.5,0.0,1.0);',
    '  vec3 auxOn=mix(mix(vec3(0.80,0.83,0.88),u_accent,0.30),vec3(1.0,0.58,0.10),u_aux.y);',
    '  c=mix(c,mix(vec3(0.075,0.087,0.108),auxOn,auxLit),cov(dt)*inAux);',
    '  c+=auxOn*0.10*exp(-max(dt,0.0)/6.0)*auxLit*inAux*in0;',
    // the pointer's stem: a faint line from the well to the ticks, under the numerals
    '  float th=(u_val-0.5)*SW;',
    '  float al=p.x*sin(th)-p.y*cos(th),pe=p.x*cos(th)+p.y*sin(th);',
    '  c=mix(c,mix(hot,vec3(1.0),0.4),0.34*cov(max(abs(pe)-0.75,max(RW+3.0-al,al-207.0))));',
    // ticks and numerals, brighter where the pointer is
    '  float ink=texture2D(u_face,v_uv).r;',
    '  float by=(t-u_val)/0.075;',
    '  vec3 inkc=mix(vec3(0.56,0.60,0.66),vec3(1.0),exp(-by*by));',
    '  c=mix(c,inkc,ink);',
    // the pointer's blade over the ticks: its shadow on the face, its glow, then the blade
    '  c*=1.0-0.44*cov(blade(p-vec2(2.5,4.0),th)-1.0)*in0;',
    '  float g=exp(-abs(pe)/5.5)*smoothstep(196.0,212.0,al)*(1.0-smoothstep(246.0,258.0,al));',
    '  vec2 tip=p-Rt*vec2(sin(th),-cos(th));',
    '  c+=hot*(0.55*g+0.60*exp(-dot(tip,tip)/70.0))*in0;',
    '  c=mix(c,vec3(1.0),cov(blade(p,th)));',
    '  gl_FragColor=vec4(dither(c),base.a*u_show);',
    '}',
].join('\n');

/** Builds the theme's layers; returns update(signals), to be called about 20 times a second. */
const k = require('./draw.js');
const MODES = k.MODES, WHITE = k.WHITE, DIM = k.DIM, FAINT = k.FAINT, clamp01 = k.clamp01;

/* The window onto BMW's map: 16:9, level with the dials' centres, inside BMW's own map area (416..1504, 120..600).
 * While it is open the two dials are drawn at five sevenths of their size and stand further apart, and the tiles
 * stand in a column each side of the map (kit.js meridianChips): two a column in Comfort, three in Sport, four in
 * Sport Plus, the same readings as between the full-size dials. */
const MAP = { x: 640, y: 166, w: 640, h: 360 };
const D = 560, SMALL = 400;
const WIDE = { L: { x: 430, y: 346 }, R: { x: 1490, y: 346 } }, APART = { L: { x: 244, y: 346 }, R: { x: 1676, y: 346 } };
const T = {
    oil: { what: 'oil', cap: 'OIL', color: 'c4' }, coolant: { what: 'coolant', cap: 'WATER', color: 'c1' },
    range: { what: 'range', cap: 'RANGE', color: 'c1' }, time: { what: 'time', cap: 'TIME', color: 'white' },
    boost: { what: 'boost', cap: 'BOOST', color: 'c3' }, boostBar: { what: 'boost', cap: 'BOOST', color: 'c3', bar: true },
    boostpk: { what: 'boostpk', cap: 'PEAK BOOST', color: 'c3' },
    g: { what: 'g', cap: 'ACCEL G', color: 'c2' }, gBar: { what: 'g', cap: 'ACCEL G', color: 'c2', bar: true }, gpk: { what: 'gpk', cap: 'PEAK G', color: 'c2' },
    sprint: { what: 'sprint', capWhat: 'sprint_t', color: 'c5' }, vmax: { what: 'vmax', cap: 'TOP SPEED', color: 'c3' },
};
const COLS = [446, 1298], COL_W = 176;
const BESIDE = [
    { h: 174, cols: [[T.oil, T.range], [T.coolant, T.time]] },
    { h: 112, cols: [[T.boostBar, T.oil, T.range], [T.gBar, T.coolant, T.sprint]] },
    { h: 81, cols: [[T.boost, T.g, T.oil, T.sprint], [T.boostpk, T.gpk, T.coolant, T.vmax]] },
];

function build(e) {
    const cr = e.cr;
    const accent = e.channel(MODES.comfort.accent), speed = k.sweep(e), rv = k.revs(e), flare = k.pulse(e, 0.22);
    // each dial's small gauge and whether it is in amber: one channel of two, so the dial has no uniform more than it had
    const fuel = e.channel([0, 0]), oil = e.channel([0, 0]);

    // nothing below y 644: BMW's own strip stays whole, and covering it makes some cars draw black boxes
    const pic = e.art.pictures.meridian_ground;
    const ground = e.effect({ x: 0, y: 0, w: 1920, h: 624, z: 0, fs: GROUND_FS, uniforms: { u_covers: pic.covers } });
    cr.bind(ground, 'u_tex', e.picture('meridian_ground'));
    accent.link(ground, 'u_accent');
    const stage = e.effect({ x: 0, y: 624, w: 1920, h: 20, z: 0, fs: STAGE_FS, uniforms: { u_dials: [WIDE.L.x, WIDE.L.y, WIDE.R.x, WIDE.R.y], u_y0: 624 } });
    accent.link(stage, 'u_accent');
    const dialBase = e.picture('dial_base');
    const frame = k.windowFrame(e, MAP, accent);

    const faces = {};
    const face = (name) => faces[name] || (faces[name] = e.face(name));
    // a dial, size px across: the shader works in the dial's own 560 px whatever the layer's size, so drawn smaller it
    // is the same dial, its baked body and scale filtered down
    const dial = (c, size, show, main, aux, faceName) => {
        const ref = e.effect({ x: Math.round(c.x - size / 2), y: Math.round(c.y - size / 2), w: size, h: size, z: 2, fs: DIAL_FS });
        if (size !== D) cr.uniform(ref, 'u_size', [D, D]);
        cr.bind(ref, 'u_base', dialBase);
        cr.bind(ref, 'u_face', face(faceName));
        main.link(ref, 'u_val');
        aux.link(ref, 'u_aux');
        accent.link(ref, 'u_accent');
        show.link(ref, 'u_show');
        return ref;
    };
    // a label by the vertical middle of its digits
    const at = (font, cx, cy, w, o) => {
        const f = e.font(font);
        return e.label(Object.assign({ font: font, x: Math.round(cx - w / 2), y: Math.round(cy - f.mid), w: w }, o));
    };

    let us = true, now = 'comfort';
    /* The two dials with their read-outs and the drive mode's name: at full size (the usual layout), or smaller and
     * further apart with the map between them. Returns the part's update. */
    const dials = (P, size, show, modeY) => {
        const f = size / D, L = P.L, R = P.R;
        const speedDial = dial(L, size, show, speed, fuel, us ? 'speed_mph' : 'speed_kmh');
        const revDial = dial(R, size, show, rv.val, oil, 'tach');
        cr.uniform(speedDial, 'u_th', [2, 2]);
        cr.uniform(speedDial, 'u_peak', [-1]);
        cr.uniform(speedDial, 'u_flash', [0]);
        rv.th.link(revDial, 'u_th');
        rv.peak.link(revDial, 'u_peak');
        rv.flash.link(revDial, 'u_flash');
        if (size === D) k.glow(e, 'meridian_glow', { row: 'core', col: accent, show: flare, z: 4 });
        const up = size === D ? 8 : 6, low = Math.round(78 * (size === D ? 1 : 0.77)), base = Math.round(204 * f);
        const speedNum = at('xl', L.x, L.y - up, 260, { color: WHITE, text: '0', max: 3 });
        const speedUnit = at('sm', L.x, L.y + low, 120, { color: DIM, text: us ? 'mph' : 'km/h', max: 4 });
        const gear = at('xl', R.x, R.y - up, 260, { color: WHITE, text: 'P', max: 2 });
        at('sm', R.x, R.y + low, 160, { color: DIM, text: 'x1000 rpm', max: 9 });
        at('sm', L.x, L.y + base, 120, { color: FAINT, text: 'FUEL', spacing: 3, max: 4 });
        at('sm', R.x, R.y + base, 120, { color: FAINT, text: 'OIL', spacing: 3, max: 4 });
        const mode = at('sm', 960, modeY, 320, { color: MODES[now].accent.concat(1), text: MODES[now].name, spacing: 7, max: 10 });
        let units = us, last = now, tick = 0;
        return function (s, r) {
            if (us !== units) {
                units = us;
                cr.bind(speedDial, 'u_face', face(us ? 'speed_mph' : 'speed_kmh'));
                speedUnit.set(us ? 'mph' : 'km/h');
            }
            gear.set(r.text('gear'));
            if (now !== last) { last = now; mode.set(MODES[now].name); mode.color(MODES[now].accent.concat(1)); }
            if (tick++ % 2) return;     // readouts ten times a second: fast enough to follow, slow enough to read
            speedNum.set(r.has('speedKmh') ? Math.round(us ? s.speedKmh * 0.621371 : s.speedKmh) : r.text('speed'));
        };
    };

    // the usual layout and the one about the map: the dials, then the tiles
    const lv = k.levels(e), lvT = k.levels(e), mv = k.levels(e), mvT = k.levels(e), der = k.derive();
    const layout = k.meridianLayouts([lv, lvT], [mv, mvT]);
    lv.part('012', (show) => dials(WIDE, D, show, 192));
    // between the dials: tiles, more of them in sport and sport plus
    k.tiles(e, 'meridian', lvT, k.RACE);
    mv.part('012', (show) => dials(APART, SMALL, show, MAP.y + MAP.h + 36));
    BESIDE.forEach((lay, n) => {
        mvT.part(String(n), (show) => {
            const ups = lay.cols.map((items, i) => k.meridianChips(e, { x: COLS[i], y: MAP.y, w: COL_W, h: lay.h, col: true, items: items, font: 'md', halo: 0.6, pad: 14, show: show }));
            return function (s, r, d) { ups.forEach((u) => u(s, r, d)); };
        });
    });

    let lastMode = 'comfort', map = null;
    return function update(s) {
        us = s.units !== 'metric';
        const v = us ? s.speedKmh * 0.621371 : s.speedKmh, on = !!(s.bmw && s.bmw.map);
        // 70 ms to cover a 50 ms tick: each move still runs when the next arrives, so the pointer never rests
        speed.show(clamp01(v / (us ? 160 : 260)));
        rv.set(s.rpm, s.mode);
        const r = k.reads(s);
        const wf = r.has('fuel') && s.fuel < 0.12 ? 1 : 0, wo = r.has('oilC') && s.oilC > 130 ? 1 : 0;
        fuel.to([r.has('fuel') ? clamp01(s.fuel) : 0, wf], 800);
        oil.to([r.has('oilC') ? clamp01((s.oilC - 50) / 100) : 0, wo], 800);
        if (s.mode !== lastMode && MODES[s.mode]) {
            lastMode = now = s.mode;
            accent.to(MODES[s.mode].accent, 600);       // the whole cluster's light turns together
        }
        if (on !== map) {
            // the stage's lit edge follows the dials; the flare behind the gear belongs to the full-size dial
            const P = on ? APART : WIDE;
            cr.uniform(stage, 'u_dials', [P.L.x, P.L.y, P.R.x, P.R.y]);
            frame.to(on ? 1 : 0, map === null ? 1 : 380);
            flare.to(on ? 0 : 0.22, 300);
            map = on;
        }
        if (!on) flare.show(s.gear);
        layout(k.levelOf(s.mode), on);
        const d = der(s);
        lv.update(s, r, d); lvT.update(s, r, d); mv.update(s, r, d); mvT.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Meridian', map: MAP };
