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
 *     the tiles between the dials are panes of glass, each lit in its own colour.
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
    'uniform float u_aux;',        // the small gauge in the dial's base, 0..1
    'uniform float u_warn;',       // 1: the small gauge in amber
    'uniform vec2 u_th;',          // the rev counter: amber and red from here (2, 2: the accent)
    'uniform float u_peak;',       // the rev counter: a marker where the revs last peaked (-1: none)
    'uniform float u_flash;',      // the rev counter at its red point: 0.5 .. 1, red, dim to bright (0: not)
    'uniform vec2 u_set;',         // the cruise control's set speed, as kit.js bracket()'s
    'vec3 ramp(float t,vec2 th){return mix(mix(vec3(0.20,0.95,0.38),vec3(1.0,0.70,0.08),smoothstep(th.x-0.008,th.x+0.008,t)),vec3(1.0,0.14,0.10),smoothstep(th.y-0.008,th.y+0.008,t));}',
    'const float PI=3.14159265;',
    'const float SW=4.71238898;',  // the scale's sweep: 270 degrees, from 225 clockwise
    // d: the pointer's direction as (sin, cos) of its angle, worked out once a pixel in main()
    'float blade(vec2 p,vec2 d){',
    '  float al=p.x*d.x-p.y*d.y,pe=p.x*d.y+p.y*d.x;',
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
    // the cruise control's set speed: a bold mark across the track
    '  float sd=abs(t-u_set.x)*SW*r,sw2=step(0.25,u_set.y);',
    '  c=mix(c,vec3(0.0),0.9*sw2*cov(sd-6.5)*cov(abs(r-Rt)-12.5));',
    '  c=mix(c,u_set.y>0.75?vec3(0.20,0.95,0.38):vec3(0.66,0.70,0.76),sw2*cov(sd-3.5)*cov(abs(r-Rt)-10.0));',
    // a fading wash behind the pointer, inside the tick band
    '  float band=smoothstep(RW+2.0,RW+26.0,r)*(1.0-smoothstep(222.0,243.0,r));',
    '  c+=hot*0.085*band*lit*clamp(1.0-(u_val-t)/0.14,0.0,1.0);',
    // the small gauge in the base, between the scale's two ends: 60 degrees, filling left to right
    '  float b=(a>0.0?PI:-PI)-a;',               // 0 down, positive to the right
    '  float s=(b+0.5236)/1.0472;',
    '  float inAux=clamp(s*1.0472*r+0.5,0.0,1.0)*clamp((1.0-s)*1.0472*r+0.5,0.0,1.0);',
    '  float auxLit=clamp((u_aux-s)*1.0472*r+0.5,0.0,1.0);',
    '  vec3 auxOn=mix(mix(vec3(0.80,0.83,0.88),u_accent,0.30),vec3(1.0,0.58,0.10),u_warn);',
    '  c=mix(c,mix(vec3(0.075,0.087,0.108),auxOn,auxLit),cov(dt)*inAux);',
    '  c+=auxOn*0.10*exp(-max(dt,0.0)/6.0)*auxLit*inAux*in0;',
    // the pointer's stem: a faint line from the well to the ticks, under the numerals
    '  float th=(u_val-0.5)*SW;',
    '  vec2 d=vec2(sin(th),cos(th));',          // once: the stem, the blade, its shadow and the tip all turn by it
    '  float al=p.x*d.x-p.y*d.y,pe=p.x*d.y+p.y*d.x;',
    '  c=mix(c,mix(hot,vec3(1.0),0.4),0.34*cov(max(abs(pe)-0.75,max(RW+3.0-al,al-207.0))));',
    // ticks and numerals, brighter where the pointer is
    '  float ink=texture2D(u_face,v_uv).r;',
    '  float by=(t-u_val)/0.075;',
    '  vec3 inkc=mix(vec3(0.56,0.60,0.66),vec3(1.0),exp(-by*by));',
    '  c=mix(c,inkc,ink);',
    // the pointer's blade over the ticks: its shadow on the face, its glow, then the blade
    '  c*=1.0-0.44*cov(blade(p-vec2(2.5,4.0),d)-1.0)*in0;',
    '  float g=exp(-abs(pe)/5.5)*smoothstep(196.0,212.0,al)*(1.0-smoothstep(246.0,258.0,al));',
    '  vec2 tip=p-Rt*vec2(d.x,-d.y);',
    '  c+=hot*(0.55*g+0.60*exp(-dot(tip,tip)/70.0))*in0;',
    '  c=mix(c,vec3(1.0),cov(blade(p,d)));',
    '  gl_FragColor=vec4(dither(c),base.a);',
    '}',
].join('\n');

/* The centre's card: a pane of dark glass floating over the ground, with two dividers. The layer is
 * the card and M px around it for its shadow. */
/** Builds the theme's layers; returns update(signals), to be called about 20 times a second. */
const k = require('./draw.js');
const MODES = k.MODES, WHITE = k.WHITE, DIM = k.DIM, FAINT = k.FAINT, clamp01 = k.clamp01;

function build(e) {
    const cr = e.cr, L = { x: 430, y: 346 }, R = { x: 1490, y: 346 }, D = 560;
    const accent = e.channel(MODES.comfort.accent), speed = k.sweep(e), rv = k.revs(e), flare = k.pulse(e, 0.22);
    const fuel = e.channel(0), oil = e.channel(0);

    // nothing below y 644: BMW's own strip stays whole, and covering it makes some cars draw black boxes
    const pic = e.art.pictures.meridian_ground;
    const ground = e.effect({ x: 0, y: 0, w: 1920, h: 624, z: 0, fs: GROUND_FS, blend: k.GROUND_BLEND, uniforms: { u_covers: pic.covers } });
    cr.bind(ground, 'u_tex', e.picture('meridian_ground'));
    accent.link(ground, 'u_accent');
    const stage = e.effect({ x: 0, y: 624, w: 1920, h: 20, z: 0, fs: STAGE_FS, blend: k.GROUND_BLEND, uniforms: { u_dials: [L.x, L.y, R.x, R.y], u_y0: 624 } });
    accent.link(stage, 'u_accent');
    const dialBase = e.picture('dial_base');

    const faces = {};
    const face = (name) => faces[name] || (faces[name] = e.face(name));
    const dial = (c, main, aux, faceName) => {
        const ref = e.effect({ x: c.x - D / 2, y: c.y - D / 2, w: D, h: D, z: 2, fs: DIAL_FS, uniforms: { u_warn: 0, u_set: [0, 0] } });
        cr.bind(ref, 'u_base', dialBase);
        cr.bind(ref, 'u_face', face(faceName));
        main.link(ref, 'u_val');
        aux.link(ref, 'u_aux');
        accent.link(ref, 'u_accent');
        return ref;
    };
    let units = 'us';
    const speedDial = dial(L, speed, fuel, 'speed_mph');
    const revDial = dial(R, rv.val, oil, 'tach');
    cr.uniform(speedDial, 'u_th', [2, 2]);
    cr.uniform(speedDial, 'u_peak', [-1]);
    cr.uniform(speedDial, 'u_flash', [0]);
    rv.th.link(revDial, 'u_th');
    rv.peak.link(revDial, 'u_peak');
    rv.flash.link(revDial, 'u_flash');
    k.glow(e, 'meridian_glow', { row: 'core', col: accent, show: flare, z: 4 });

    // a label by the vertical middle of its digits
    const at = (font, cx, cy, w, o) => {
        const f = e.font(font);
        return e.label(Object.assign({ font: font, x: Math.round(cx - w / 2), y: Math.round(cy - f.mid), w: w }, o));
    };
    const speedNum = at('xl', L.x, L.y - 8, 260, { color: WHITE, text: '0', max: 3 });
    const speedUnit = at('sm', L.x, L.y + 78, 140, { color: DIM, text: 'mph', max: 8 });
    speedUnit.base = DIM;
    const mark = k.setSpeed(e, speedDial);
    const gear = at('xl', R.x, R.y - 8, 260, { color: WHITE, text: 'P', max: 2 });
    at('sm', R.x, R.y + 78, 160, { color: DIM, text: 'x1000 rpm', max: 9 });
    at('sm', L.x, L.y + 204, 120, { color: FAINT, text: 'FUEL', spacing: 3, max: 4 });
    at('sm', R.x, R.y + 204, 120, { color: FAINT, text: 'OIL', spacing: 3, max: 4 });

    const mode = at('sm', 960, 192, 440, { color: MODES.comfort.accent.concat(1), text: MODES.comfort.name, spacing: 7, max: 18 });

    // between the dials: tiles, more of them in sport and sport plus
    const lv = k.levels(e), der = k.derive();
    k.tiles(e, 'meridian', lv, k.RACE);

    let lastMode = 'comfort', lastTune = 0, tick = 0, warnFuel = -1, warnOil = -1;
    return function update(s) {
        const us = s.units !== 'metric';
        if ((us ? 'us' : 'metric') !== units) {
            units = us ? 'us' : 'metric';
            cr.bind(speedDial, 'u_face', face(us ? 'speed_mph' : 'speed_kmh'));
        }
        const v = us ? s.speedKmh * 0.621371 : s.speedKmh;
        // 70 ms to cover a 50 ms tick: each move still runs when the next arrives, so the pointer never rests
        speed.show(clamp01(v / (us ? 160 : 260)));
        rv.set(s.rpm, s.mode);
        flare.show(s.gear);
        const r = k.reads(s);       // a missing reading: its gauge empty, its number as dashes
        fuel.to(r.has('fuel') ? clamp01(s.fuel) : 0, 800);
        oil.to(r.has('oilC') ? clamp01((s.oilC - 50) / 100) : 0, 800);
        gear.set(r.text('gear'));
        k.unit(speedUnit, s, r, true); mark(s, r);
        if ((s.mode !== lastMode || (s.tune || 0) !== lastTune) && MODES[s.mode]) {
            lastMode = s.mode; lastTune = s.tune || 0;
            accent.to(MODES[s.mode].accent, 600);       // the whole cluster's light turns together
            mode.set(MODES[s.mode].name + (s.tune ? '  MAP ' + s.tune : ''));
            mode.color(MODES[s.mode].accent.concat(1));
        }
        lv.set(k.levelOf(s.mode));
        lv.update(s, r, der(s));
        const wf = r.has('fuel') && s.fuel < 0.12 ? 1 : 0, wo = r.has('oilC') && s.oilC > 130 ? 1 : 0;
        if (wf !== warnFuel) { warnFuel = wf; cr.uniform(speedDial, 'u_warn', [wf]); }
        if (wo !== warnOil) { warnOil = wo; cr.uniform(revDial, 'u_warn', [wo]); }
        if (tick++ % 2) return;     // readouts ten times a second: fast enough to follow, slow enough to read
        speedNum.set(r.has('speedKmh') ? Math.round(v) : r.text('speed'));
    };
}

module.exports = { build: build, name: 'Meridian' };
