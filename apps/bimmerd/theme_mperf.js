'use strict';
/**
 * M Sport: the three colours of a works car on carbon, Alcantara and brushed metal. Two wings of leaning rev
 * segments close on the middle, where the shift lamps sit over the drive mode's name; under them a metal-framed
 * binnacle holds the gear, three leaning stripes and the speed, and stitched pads of readings lean away each
 * side. Comfort shows six wide pads, Sport ten with the shift lamps, Sport Plus twelve. The lamp bar's housing is
 * there in every mode; its lamps light from Sport. The wings sweep once when the theme comes up, keep a marker at
 * the last peak and beat red at the mode's red point; the binnacle's light flares when the gear changes.
 * With BMW's map up (s.bmw.map) the binnacle is the map's frame: the window lies inside its stitching, and the gear
 * and the speed move out to a large metal-framed pad at the head of each side, still the two largest things on the
 * panel. Under them Comfort has four readings, Sport six, Sport Plus eight.
 * Static art: tools/bake.py mperf_art(). Plain Node 8.
 */
const k = require('./draw.js');

// light blue, dark blue, red; amber for what runs hot; silver for the metal
const PAL = { white: [0.95, 0.96, 0.98], dim: [0.50, 0.54, 0.60], c1: [0.42, 0.76, 0.94], c2: [0.11, 0.25, 0.58], c3: [0.88, 0.13, 0.17], c4: [1.00, 0.66, 0.10], c5: [0.74, 0.77, 0.83],
    black: [0.02, 0.02, 0.03], top: [0.086, 0.089, 0.097], bottom: [0.024, 0.025, 0.028] };
const MODES = {
    comfort: { name: 'COMFORT', accent: [0.42, 0.76, 0.94] },
    sport: { name: 'SPORT', accent: [0.25, 0.48, 1.00] },
    sportplus: { name: 'SPORT PLUS', accent: [0.96, 0.15, 0.19] },
    eco: { name: 'ECO PRO', accent: [0.14, 0.86, 0.58] },
};

/* The ground seen through carbon cloth: the baked soft light (as kit.js PICT_FS), times a small tile of the
 * weave read a texel a pixel and repeated. Two texture reads a pixel, nothing else. */
const CLOTH_FS = k.COMMON + [
    'uniform sampler2D u_tex;',
    'uniform sampler2D u_weave;',
    'uniform vec3 u_accent;',
    'uniform vec2 u_covers;',
    'uniform float u_gain;',
    'uniform vec3 u_cell;',        // the tile's size in px, how strongly the weave shows
    'void main(){',
    '  vec2 p=v_uv*u_size;',
    '  vec4 t=texture2D(u_tex,p/u_covers);',
    '  float w=texture2D(u_weave,fract(p/u_cell.xy)).r;',
    '  gl_FragColor=vec4(dither((t.rgb+u_accent*t.a)*u_gain*(1.0-0.5*u_cell.z+u_cell.z*w*2.0)),1.0);',
    '}',
].join('\n');

function cloth(e, accent) {
    const pic = e.art.pictures.mperf_ground, wv = e.art.pictures.mperf_weave;
    const ref = e.effect({ x: 0, y: 0, w: 1920, h: 644, z: 0, fs: CLOTH_FS, uniforms: { u_covers: pic.covers, u_gain: 1 / pic.gain, u_cell: [wv.w, wv.h, 0.8] } });
    e.cr.bind(ref, 'u_tex', e.picture('mperf_ground'));
    e.cr.bind(ref, 'u_weave', e.picture('mperf_weave'));
    accent.link(ref, 'u_accent');
    return ref;
}

/* The shift lamps, from a baked band as kit.js REV_FS reads one, but each lamp has a hot core: the picture's G is
 * how deep in the lamp a pixel is, and a lit lamp runs from its colour at the rim to nearly white there. B is a
 * wide halo round the lit lamps. One texture read a pixel. */
const LAMP_FS = k.COMMON + [
    'uniform sampler2D u_tex;',
    'uniform float u_val;',
    'uniform vec2 u_th;',
    'uniform vec3 u_seg;',         // lamps, how bright an unlit lamp is, the halo's strength
    'uniform float u_a;',
    'uniform float u_flash;',      // 0: none; 0.5 .. 1: red, dim to bright
    'void main(){',
    '  vec4 m=texture2D(u_tex,v_uv);',
    '  float t=m.r;',
    '  vec3 col=mix(mix(vec3(0.20,0.95,0.38),vec3(1.0,0.70,0.08),step(u_th.x,t)),vec3(1.0,0.14,0.10),step(u_th.y,t));',
    '  float on=clamp((u_val-t)*u_seg.x+0.5,0.0,1.0);',
    '  float rd=clamp(u_flash*2.0,0.0,1.0),br=mix(1.0,0.42+0.58*clamp(u_flash*2.0-1.0,0.0,1.0),rd);',
    '  vec3 hot=mix(col,vec3(1.0,0.14,0.10),rd);',
    '  vec3 lit=mix(hot,vec3(1.0,0.98,0.92),0.82*m.g*m.g)*br;',
    '  vec3 seg=mix(col*u_seg.y*(0.5+0.5*m.g),lit,on);',
    '  float g=min(m.b*u_seg.z,1.0)*on*br;',
    '  float a=m.a+(1.0-m.a)*g;',
    '  gl_FragColor=vec4(dither((seg*m.a+hot*(1.0-m.a)*g)/max(a,0.0001)),a*u_a);',
    '}',
].join('\n');

function lamps(e, val, show, flash) {
    const p = e.art.pictures.mperf_leds;
    const ref = e.effect({ x: p.x, y: p.y, w: p.w, h: p.h, z: 4, fs: LAMP_FS, uniforms: { u_seg: [p.n, 0.10, 1.0], u_th: [0.34, 0.67] } });
    e.cr.bind(ref, 'u_tex', e.picture('mperf_leds'));
    val.link(ref, 'u_val'); show.link(ref, 'u_a'); flash.link(ref, 'u_flash');
    return ref;
}

/* BMW's map: inside the binnacle's inner stitching, which is clear from y 286 to 601 and leans in from 560..1358 at
 * the top to 615..1303 at the foot. It cannot be taller: the wings' numerals end at y 244 just over the binnacle, and
 * BMW draws no map below y 600. */
const MAP = { x: 620, y: 294, w: 680, h: 300 };
/* The pads with the map up are sheets of their own, baked as levels 3, 4 and 5 (tools/bake.py mperf_art(), mlevel):
 * a large metal-framed pad at the head of each zone for the gear and the speed (face bc_gt, digits 115 px), two rows
 * of readings under it. k.mperfTiles shows each at its level; only the binnacle needs telling to stay. */
const WITH_MAP = { '012': 'keep' };     // its gear, stripes and speed lie wholly inside the window

/* The binnacle's middle going dark before the window opens in it (the app says so about 0.4 s ahead) and lighting
 * again once it has closed: a plain dark pane over where the hole is cut, over the gear, the stripes and the speed. */
const BLIND_FS = k.COMMON + [
    'uniform float u_a;',
    'void main(){gl_FragColor=vec4(dither(mix(vec3(0.030,0.033,0.040),vec3(0.012,0.013,0.016),v_uv.y)),u_a);}',
].join('\n');

function build(e) {
    const accent = e.channel(MODES.comfort.accent), rv = k.revs(e), flare = k.pulse(e, 0.30);
    cloth(e, accent);
    k.decor(e, 'mperf_nums', [0.62, 0.66, 0.72], 0.95, 3);
    k.glow(e, 'mperf_glow', { row: 'gear', col: accent, show: flare, z: 5 });
    ['mperf_rev_l', 'mperf_rev_r'].forEach((n) => k.revBand(e, n, rv.val, rv.rp, { off: 0.30, peak: rv.peak, flash: rv.flash, glow: 1.3 }));
    const lv = k.levels(e);         // 0..2: comfort, sport, sport plus; 3..5: the same with BMW's map up
    k.mperfTiles(e, 'mperf', lv, PAL, { map: WITH_MAP });
    lv.part('1245', (show) => { lamps(e, rv.shift, show, rv.flash); });
    lv.part('345', (show) => { show.link(e.effect({ x: MAP.x, y: MAP.y, w: MAP.w, h: MAP.h, z: 15, fs: BLIND_FS }), 'u_a'); });
    const frame = k.windowFrame(e, MAP, accent);
    const mode = k.at(e, 'cap', 960, 199, 300, { color: MODES.comfort.accent.concat(1), text: 'COMFORT', spacing: 6, max: 10 });
    mode.tinted = true;
    const setMode = k.modes(accent, mode, MODES), der = k.derive();
    return function update(s) {
        const r = k.reads(s), d = der(s);
        rv.set(s.rpm, s.mode);
        flare.show(s.gear);
        setMode(s.mode);
        const map = !!(s.bmw && s.bmw.map);
        frame.to(map ? 1 : 0, 380);
        lv.set(k.levelOf(s.mode) + (map ? 3 : 0));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'M Sport', map: MAP };
