'use strict';
/**
 * Circuit: a ring of revs in the middle with the gear and speed inside it, rows of readings each side.
 * Comfort has three large rows a side, Sport four with shift lights, Sport Plus six. The ring stands on two
 * machined rings in a mesh of hexagons that takes the drive mode's colour; it sweeps once when the theme comes
 * up, keeps a marker at the last peak and beats red at the mode's red point; the light in its middle flares
 * when the gear changes.
 * With BMW's map up (s.bmw.map) the ring gives its place to the map: the revs run as a bar of the ring's own 54
 * segments over the window, numbered 0 to 8 under it (in Comfort, which has no shift lights, the bar is as tall as
 * the lights and the bar together), and the gear and the speed stand at the ring's own size (109 px digits) at the
 * two ends of a pane of glass under the window, the drive mode between them. The rows each side stay as they are.
 * Static art: tools/bake.py race_art() "Circuit". Plain Node 8.
 */
const k = require('./draw.js');
const CY = 380;
/* BMW's map: between the rows (they end at x 640 and begin at 1280), from under the rev bar's numerals down to the pane. */
const MAP = { x: 652, y: 202, w: 616, h: 294 };
/* The rev bar over it: 29 px under the shift lights, 55 px from the lights' own top edge where there are none. Either
 * leans 9.6 px over its height, so its segments stand on the same 606.4 px the baked numerals (circuit_nums) count. */
const BAR = { x: 652, y: 138, w: 616, h: 29 }, TALL = { x: 652, y: 112, w: 616, h: 55 }, LEAN = 9.6;
const PANE = { x: 652, y: 506, w: 616, h: 132 }, SIDE = 232;       // the pane; how much of each end is the gear's, the speed's
const WITH_MAP = { '0': 'keep', '1': 'keep', '2': 'keep', '012': 'drop' };     // the rows stay; the dial's face goes

/* The revs as a straight bar: leaning segments, green, amber, red at the mode's points, the newest brightest, a soft
 * light over and under the lit ones, the last peak's segment held as a marker, the whole lit part beating red past
 * the red point (as kit.js REV_FS does from a baked band). The layer is the bar and 8 px round it. */
const REVBAR_FS = k.COMMON + [
    'uniform float u_val;',
    'uniform vec2 u_th;',
    'uniform vec3 u_seg;',         // segments, lean, gap in px
    'uniform float u_a;',
    'uniform float u_peak;',
    'uniform float u_flash;',
    'void main(){',
    '  vec2 p=v_uv*u_size-8.0;',
    '  float H=u_size.y-16.0,W=u_size.x-16.0-u_seg.y*H;',
    '  float x=p.x-(H-p.y)*u_seg.y,w=W/u_seg.x,i=floor(x/w),f=x-i*w,g=0.5*u_seg.z;',
    '  float t=(i+0.5)/u_seg.x,inx=step(0.0,x)*step(x,W),dy=max(-p.y,p.y-H);',
    '  float body=cov(max(g-f,f-(w-g)))*cov(dy)*inx;',
    '  vec3 col=ramp(t,u_th);',
    '  float on=clamp((u_val-t)*u_seg.x+0.5,0.0,1.0);',
    '  float nh=clamp(1.0-(u_val-t)/0.22,0.0,1.0);',
    '  float rd=clamp(u_flash*2.0,0.0,1.0),br=mix(1.0,0.42+0.58*clamp(u_flash*2.0-1.0,0.0,1.0),rd);',
    '  vec3 hot=mix(col,vec3(1.0,0.14,0.10),rd);',
    '  vec3 lit=mix(hot,vec3(1.0),0.06+0.30*nh)*(0.74+0.26*nh)*br*(1.0+0.22*(1.0-clamp(p.y/H,0.0,1.0)));',
    '  float pk=step(abs(t-u_peak),0.5/u_seg.x)*(1.0-on);',
    '  vec3 seg=mix(mix(col*0.15,lit,on),vec3(1.0,0.96,0.88),pk);',
    '  float halo=0.42*exp(-max(dy,0.0)/3.2)*on*br*inx*(0.40+0.60*nh);',
    '  float a=body+(1.0-body)*halo;',
    '  gl_FragColor=vec4(dither((seg*body+hot*(1.0-body)*halo)/max(a,0.0001)),a*u_a);',
    '}',
].join('\n');

/* The bar's baked ticks and numerals (kit.js TINT_FS), red from 7 on as the ring's are. */
const NUMS_FS = k.COMMON + [
    'uniform sampler2D u_tex;',
    'uniform vec3 u_col;',
    'uniform float u_a;',
    'uniform float u_red;',
    'void main(){gl_FragColor=vec4(mix(u_col,vec3(1.0,0.20,0.18),step(u_red,v_uv.x)),u_a*texture2D(u_tex,v_uv).r);}',
].join('\n');

/* The pane under the map: dark glass, its rim in the drive mode's colour along the top, and two leaning lines that
 * part the gear (left) and the speed (right) from the middle. */
const PANE_FS = k.COMMON + [
    'uniform vec3 u_accent;',
    'uniform float u_a;',
    'uniform vec2 u_div;',         // where the two lines cross the pane's middle height
    'void main(){',
    '  vec2 p=v_uv*u_size;',
    '  vec2 q=abs(p-0.5*u_size)-0.5*u_size+11.0;',
    '  float d=length(max(q,0.0))+min(max(q.x,q.y),0.0)-10.0;',
    '  float v=p.y/u_size.y;',
    '  float lx=p.x+(p.y-0.5*u_size.y)*0.30;',
    '  float mid=step(u_div.x,lx)*step(lx,u_div.y);',
    '  vec3 c=mix(vec3(0.046,0.052,0.066),vec3(0.016,0.019,0.025),v)*(1.0+0.35*(1.0-mid))+u_accent*(0.030+0.045*mid)*(1.0-v);',
    '  c=mix(c,mix(u_accent*0.90,vec3(0.10,0.11,0.13),smoothstep(0.0,0.55,v)),cov(abs(d+0.9)-0.8));',
    '  float fade=smoothstep(0.08,0.24,v)*(1.0-smoothstep(0.76,0.92,v));',
    '  c+=vec3(0.20,0.21,0.25)*fade*cov(min(abs(lx-u_div.x),abs(lx-u_div.y))-0.6);',
    '  gl_FragColor=vec4(dither(c),0.94*cov(d)*u_a);',
    '}',
].join('\n');

function build(e) {
    const accent = e.channel(k.RACE_MODES.comfort.accent), rv = k.revs(e), flare = k.pulse(e, 0.30);
    k.ground(e, accent, 'circuit_ground');
    k.decor(e, 'circuit_mesh', accent, 0.20);
    const lv = k.levels(e);         // 0..2: comfort, sport, sport plus; 3..5: the same with BMW's map up
    // the drive mode's name is written by whichever layout is up
    const mode = { tinted: true, text: 'COMFORT', col: k.RACE_MODES.comfort.accent.concat(1), lab: null,
        set: function (t) { this.text = t; if (this.lab) this.lab.set(t); }, color: function (c) { this.col = c; if (this.lab) this.lab.color(c); },
        at: function (x, y, sp, z) { this.lab = k.at(e, 'cap', x, y, 300, { color: this.col, text: this.text, spacing: sp || 6, max: 10, z: z || 10 }); return this.lab; } };
    // a layout's own labels: filled at every update, out the moment the layout leaves
    const reads = (show, gear, speed, unit, name) => {
        k.mperfFollow(show, null, 0, (on) => { if (!on) { [gear, speed].forEach((l) => l.color(k.WHITE.slice(0, 3).concat(0))); unit.color(k.DIM.slice(0, 3).concat(0)); name.color(mode.col.slice(0, 3).concat(0)); if (mode.lab === name) mode.lab = null; } });
        return function (s, r) { gear.set(r.text('gear')); speed.set(r.text('speed')); unit.set(r.unit.toUpperCase()); };
    };
    // the ring, on its machined rings, with the gear and the speed inside
    lv.part('012', (show) => {
        const bezel = e.channel(0);
        k.glow(e, 'circuit_glow', { row: 'core', col: accent, show: flare });
        bezel.link(k.decor(e, 'circuit_bezel', [0.62, 0.66, 0.74], 0), 'u_a');
        k.mperfFollow(show, bezel, 0.9);
        k.mperfFollow(show, flare, 0.30);
        k.revBand(e, 'circuit_rev', rv.val, rv.rp, { peak: rv.peak, flash: rv.flash, glow: 1.3, show: show });
        return reads(show, k.at(e, 'bc_xl', 960, CY - 36, 240, { color: k.WHITE, text: 'P', max: 2 }), k.at(e, 'bc_lg', 960, CY + 74, 200, { color: k.WHITE, text: '0', max: 3 }),
            k.at(e, 'cap', 960, CY + 124, 120, { color: k.DIM, text: 'MPH', spacing: 2, max: 5 }), mode.at(960, 602));
    });
    k.mperfTiles(e, 'circuit', lv, k.RACE, { map: WITH_MAP });
    lv.part('1245', (show) => { k.lamps(e, 'circuit_leds', rv.shift, show, rv.flash); });
    // with the map: the revs as a bar over the window, its numerals under it
    const revBar = (r) => (show) => {
        const bar = e.effect({ x: r.x - 8, y: r.y - 8, w: r.w + 16, h: r.h + 16, z: 2, fs: REVBAR_FS, uniforms: { u_seg: [54, LEAN / r.h, 3] } });
        rv.val.link(bar, 'u_val'); rv.rp.th.link(bar, 'u_th'); rv.peak.link(bar, 'u_peak'); rv.flash.link(bar, 'u_flash'); show.link(bar, 'u_a');
    };
    lv.part('3', revBar(TALL));
    lv.part('45', revBar(BAR));
    // and gear | drive mode | speed in the pane under it (over the window frame's shadow, which would dull its rim)
    lv.part('345', (show) => {
        const n = e.art.faces.circuit_nums, Z = 22;
        const nums = e.effect({ x: n.x, y: n.y, w: n.w, h: n.h, z: Z, fs: NUMS_FS, uniforms: { u_col: [0.66, 0.70, 0.78], u_red: (BAR.x - n.x + 6.75 / 8 * (BAR.w - LEAN)) / n.w } });
        e.cr.bind(nums, 'u_tex', e.face('circuit_nums'));
        show.link(nums, 'u_a');
        const pane = e.effect({ x: PANE.x, y: PANE.y, w: PANE.w, h: PANE.h, z: Z - 1, fs: PANE_FS, uniforms: { u_div: [SIDE, PANE.w - SIDE] } });
        accent.link(pane, 'u_accent'); show.link(pane, 'u_a');
        const cy = PANE.y + PANE.h / 2, x0 = PANE.x + SIDE, x1 = PANE.x + PANE.w - SIDE;
        // the middle part leans as its two lines do: GEAR at its foot beside the gear, the unit at its head beside the
        // speed, the drive mode's name between them
        const name = k.at(e, 'cap', x0 + 2, cy + 36, 80, { align: 'left', color: k.DIM, text: 'GEAR', spacing: 2, max: 4, z: Z });
        k.mperfFollow(show, null, 0, (on) => { if (!on) name.color(k.DIM.slice(0, 3).concat(0)); });
        return reads(show, k.at(e, 'bc_xl', PANE.x + SIDE / 2 + 4, cy + 1, SIDE - 8, { color: k.WHITE, text: 'P', max: 2, z: Z }),
            k.at(e, 'bc_xl', PANE.x + PANE.w - SIDE / 2 - 2, cy + 1, SIDE - 8, { color: k.WHITE, text: '0', max: 3, z: Z }),
            k.at(e, 'cap', x1 - 2, cy - 36, 70, { align: 'right', color: k.DIM, text: 'MPH', spacing: 2, max: 5, z: Z }), mode.at(960, cy, 3, Z));
    });
    const frame = k.windowFrame(e, MAP, accent);
    const setMode = k.modes(accent, mode, k.RACE_MODES), der = k.derive();
    return function update(s) {
        const r = k.reads(s), d = der(s), map = !!(s.bmw && s.bmw.map);
        rv.set(s.rpm, s.mode);
        if (!map) flare.show(s.gear);
        setMode(s.mode);
        frame.to(map ? 1 : 0, 380);
        lv.set(k.levelOf(s.mode) + (map ? 3 : 0));
        lv.update(s, r, d);
    };
}

module.exports = { build: build, name: 'Circuit', map: MAP };
