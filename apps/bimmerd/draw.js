'use strict';
/**
 * What every theme is built from: a handful of small shaders that draw only what moves (an arc, a needle,
 * a bar, a row of lights), and helpers that place them and the baked art.
 *
 * The rule (README "GPU load"): nothing static is computed on the cluster. Soft light is a picture at a
 * quarter of its size, bodies are pictures, scales are one-byte ink; each shader here is a few dozen
 * operations a pixel, with at most eight uniforms, no loops.
 *
 * Angles are degrees in the helpers (0 up, clockwise) and radians in the shaders. Plain Node 8.
 */
const COMMON = [
    'precision highp float;',
    'varying vec2 v_uv;',
    'uniform vec2 u_size;',
    'const float PI=3.14159265;',
    'float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*0.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}',
    // triangular noise of one 8-bit step: hides banding, invisible itself
    'vec3 dither(vec3 c){vec2 p=gl_FragCoord.xy;return c+(hash(p)+hash(p+71.7)-1.0)/255.0;}',
    // coverage of a pixel whose centre is d px outside an edge
    'float cov(float d){return clamp(0.5-d,0.0,1.0);}',
    // toward the lamp, in the screen's own axes (y down)
    'const vec2 LAMP=vec2(-0.53,-0.85);',
    // how far along a scale (0..1) the direction of p is; the scale starts at a0 and sweeps sw clockwise
    'float along(vec2 p,float a0,float sw){float d=mod(atan(p.x,-p.y)-a0,2.0*PI);if(d>0.5*sw+PI)d-=2.0*PI;return d/sw;}',
    // shapes laid over one another, then written with their joint alpha
    'vec4 acc;',
    'void over(vec3 c,float a){acc=vec4(c*a,a)+acc*(1.0-a);}',
    'void emit(){gl_FragColor=vec4(dither(acc.rgb/max(acc.a,0.0001)),acc.a);}',
    // a rev gauge's colour at t: green, amber from th.x, red from th.y
    'vec3 ramp(float t,vec2 th){return mix(mix(vec3(0.20,0.95,0.38),vec3(1.0,0.70,0.08),smoothstep(th.x-0.008,th.x+0.008,t)),vec3(1.0,0.14,0.10),smoothstep(th.y-0.008,th.y+0.008,t));}',
    '',
].join('\n');

/* The ground: a baked picture of the soft light, plus the drive mode's colour where its alpha says. */
const PICT_FS = COMMON + [
    'uniform sampler2D u_tex;',
    'uniform vec3 u_accent;',
    'uniform vec2 u_covers;',
    'uniform float u_gain;',
    'void main(){',
    '  vec4 t=texture2D(u_tex,v_uv*u_size/u_covers);',
    '  gl_FragColor=vec4(dither((t.rgb+u_accent*t.a)*u_gain),1.0);',
    '}',
].join('\n');

/* A baked body (a dial, a panel): colour stored as square roots. */
const PLATE_FS = COMMON + [
    'uniform sampler2D u_tex;',
    'uniform float u_a;',
    'void main(){',
    '  vec4 t=texture2D(u_tex,v_uv);',
    '  gl_FragColor=vec4(dither(t.rgb*t.rgb),t.a*u_a);',
    '}',
].join('\n');

/* Baked ink (ticks, numerals, lines) in one colour. */
const TINT_FS = COMMON + [
    'uniform sampler2D u_tex;',
    'uniform vec3 u_col;',
    'uniform float u_a;',
    'void main(){gl_FragColor=vec4(u_col,u_a*texture2D(u_tex,v_uv).r);}',
].join('\n');

/* A round scale's ink, brightening where the pointer is; past u_red, ink outside radius u_geo.x turns red. */
const INK_FS = COMMON + [
    'uniform sampler2D u_tex;',
    'uniform vec3 u_col;',
    'uniform float u_a;',
    'uniform float u_val;',
    'uniform vec4 u_geo;',         // the radius red ink starts at, -, a0, sweep
    'uniform vec2 u_ctr;',
    'uniform float u_red;',
    'void main(){',
    '  vec2 p=v_uv*u_size-u_ctr;',
    '  float sg=u_geo.w<0.0?-1.0:1.0;p.x*=sg;',
    '  float t=along(p,u_geo.z*sg,abs(u_geo.w));',
    '  float by=(t-u_val)/0.075;',
    '  vec3 c=mix(u_col,vec3(1.0),exp(-by*by));',
    '  c=mix(c,vec3(1.0,0.33,0.26),smoothstep(u_red-0.003,u_red+0.003,t)*step(u_geo.x,length(p)));',
    '  gl_FragColor=vec4(c,u_a*texture2D(u_tex,v_uv).r);',
    '}',
].join('\n');

/* An arc that fills: track, lit part with its glow, and a bright head. */
const ARC_FS = COMMON + [
    'uniform float u_val;',
    'uniform vec3 u_accent;',
    'uniform vec4 u_geo;',         // radius, half width, a0, sweep (negative: counter-clockwise)
    'uniform vec2 u_ctr;',
    'uniform float u_red;',        // where the red zone starts, 0..1 (2: none)
    'uniform vec4 u_look;',        // track's alpha, glow in px, head's glow, how far back the lit part fades (in scale)
    'uniform vec2 u_th;',          // a rev gauge: amber and red from here (2, 2: one colour, u_accent)
    'void main(){',
    '  vec2 p=v_uv*u_size-u_ctr;',
    '  float sg=u_geo.w<0.0?-1.0:1.0;p.x*=sg;',
    '  float a0=u_geo.z*sg,sw=abs(u_geo.w);',
    '  float r=length(p),t=along(p,a0,sw),arc=sw*r;',
    '  float dt=abs(r-u_geo.x)-u_geo.y;',
    '  float lo=t*arc,hi=(1.0-t)*arc;',
    '  float inS=clamp(lo+0.5,0.0,1.0)*clamp(hi+0.5,0.0,1.0);',
    '  float red=smoothstep(u_red-0.003,u_red+0.003,t);',
    '  float lit=clamp((u_val-t)*arc+0.5,0.0,1.0)*clamp(lo+0.5,0.0,1.0);',
    '  vec3 hot=u_th.x<1.5?ramp(t,u_th):mix(u_accent,vec3(1.0,0.17,0.11),red);',
    '  float near=clamp(1.0-(u_val-t)/u_look.w,0.0,1.0);',
    '  acc=vec4(0.0);',
    '  over(mix(vec3(0.075,0.087,0.108),vec3(0.36,0.045,0.035),red),cov(dt)*inS*u_look.x);',
    '  over(hot,0.22*exp(-max(dt,0.0)/u_look.y)*lit*(0.25+0.75*near));',
    '  over(hot*(0.5+0.5*near),cov(dt)*lit);',
    '  float th=a0+u_val*sw;',
    '  vec2 tip=p-u_geo.x*vec2(sin(th),-cos(th));',
    '  over(mix(hot,vec3(1.0),0.7),u_look.z*exp(-dot(tip,tip)/(2.0*u_geo.y*u_geo.y+30.0)));',
    '  emit();',
    '}',
].join('\n');

/* A tapered needle with its shadow and a hub. */
const NEEDLE_FS = COMMON + [
    'uniform float u_val;',
    'uniform vec4 u_geo;',         // a0, sweep, where it starts and ends along itself (px from the centre)
    'uniform vec2 u_ctr;',
    'uniform vec3 u_col;',
    'uniform vec4 u_shape;',       // half width at its start, at its tip, the hub's radius, shadow strength
    'float ndl(vec2 p,float th){',
    '  float al=p.x*sin(th)-p.y*cos(th),pe=p.x*cos(th)+p.y*sin(th);',
    '  float k=clamp((al-u_geo.z)/(u_geo.w-u_geo.z),0.0,1.0);',
    '  return max(abs(pe)-mix(u_shape.x,u_shape.y,k),max(u_geo.z-al,al-u_geo.w));',
    '}',
    'void main(){',
    '  vec2 p=v_uv*u_size-u_ctr;',
    '  float th=u_geo.x+u_val*u_geo.y,r=length(p);',
    '  float pe=p.x*cos(th)+p.y*sin(th);',
    '  acc=vec4(0.0);',
    '  over(vec3(0.0),0.5*u_shape.w*clamp(0.5-ndl(p-vec2(3.0,5.0),th)/3.0,0.0,1.0));',
    '  over(u_col*(pe<0.0?1.0:0.74),cov(ndl(p,th)));',
    '  float h=u_shape.z;',
    '  over(vec3(0.0),0.5*step(0.5,h)*clamp(0.5-(length(p-vec2(3.0,5.0))-h)/4.0,0.0,1.0));',
    '  float nl=dot(p/max(r,0.001),LAMP);',
    '  over(mix(vec3(0.030,0.034,0.042),vec3(0.15,0.16,0.19),clamp(nl,0.0,1.0)*r/max(h,1.0)),cov(r-h));',
    '  over(vec3(0.34,0.36,0.41),cov(abs(r-h+0.8)-0.6)*clamp(nl*0.6+0.4,0.0,1.0)*step(0.5,h));',
    '  emit();',
    '}',
].join('\n');

/* A bar that fills from the left: smooth or in segments, upright or slanted, flat or rising. */
const BAR_FS = COMMON + [
    'uniform float u_val;',
    'uniform vec3 u_accent;',
    'uniform vec4 u_seg;',         // segments (0: one smooth bar), slant, gap in px, where red starts (2: none)
    'uniform vec4 u_look;',        // track's alpha, rise (0 flat .. 1 low at the left), -, amber below this value
    'uniform float u_show;',
    'uniform vec2 u_th;',
    'void main(){',
    '  vec2 p=v_uv*u_size;',
    '  float H=u_size.y,W=u_size.x-u_seg.y*H;',
    '  float x=p.x-(H-p.y)*u_seg.y,t=x/W,a,on,tt,nh;',
    '  if(u_seg.x>0.5){',
    '    float w=W/u_seg.x,i=floor(x/w),f=x-i*w,g=0.5*u_seg.z;',
    '    a=cov(max(g-f,f-(w-g)))*step(0.0,x)*step(x,W);',
    '    on=clamp(u_val*u_seg.x-i,0.0,1.0);tt=(i+0.5)/u_seg.x;',
    '    nh=clamp(1.0-(u_val*u_seg.x-i)/(0.3*u_seg.x),0.0,1.0);',
    '  }else{',
    '    float rr=0.5*H;',
    '    a=u_seg.y>0.0?clamp(x+0.5,0.0,1.0)*clamp(W-x+0.5,0.0,1.0):cov(length(vec2(max(abs(p.x-0.5*W)-(0.5*W-rr),0.0),p.y-rr))-rr);',
    '    on=clamp(u_val*W-x+0.5,0.0,1.0);tt=t;',
    '    nh=clamp(1.0-(u_val-t)/0.3,0.0,1.0);',
    '  }',
    '  float top=H*u_look.y*0.72*(1.0-pow(clamp(tt,0.0,1.0),1.3));',
    '  a*=clamp(p.y-top+0.5,0.0,1.0);',
    '  float red=step(u_seg.w,tt);',
    '  vec3 lit=mix(u_th.x<1.5?ramp(tt,u_th):u_accent,vec3(1.0),0.15+0.40*nh)*(0.62+0.38*nh);',
    '  lit=mix(lit,vec3(1.0,0.20,0.13),red);',
    '  lit=mix(lit,vec3(1.0,0.55,0.12),step(u_val,u_look.w));',
    '  lit*=1.0+0.25*(1.0-p.y/H);',
    '  vec3 off=mix(vec3(0.070,0.081,0.100),vec3(0.30,0.04,0.03),red);',
    '  gl_FragColor=vec4(dither(mix(off,lit,on)),a*mix(u_look.x,1.0,on)*u_show);',
    '}',
].join('\n');

/* Shift lights: a row of lamps coming on from the left, green then amber then red, all blue at the end. */
const DOTS_FS = COMMON + [
    'uniform float u_val;',
    'uniform vec4 u_n;',           // lamps, the value the first comes on at, radius, pitch
    'void main(){',
    '  vec2 p=v_uv*u_size;',
    '  float i=clamp(floor(p.x/u_n.w),0.0,u_n.x-1.0);',
    '  float d=length(p-vec2((i+0.5)*u_n.w,0.5*u_size.y))-u_n.z;',
    '  float k=(u_val-u_n.y)/(1.0-u_n.y)*(u_n.x+1.0);',
    '  float on=clamp(k-i,0.0,1.0),f=i/(u_n.x-1.0);',
    '  vec3 col=f<0.38?vec3(0.20,0.95,0.38):(f<0.72?vec3(1.0,0.72,0.10):vec3(1.0,0.16,0.10));',
    '  col=mix(col,vec3(0.45,0.66,1.0),step(u_n.x+0.5,k));',
    '  acc=vec4(0.0);',
    '  over(col,0.40*on*exp(-max(d,0.0)/5.0));',
    '  over(mix(vec3(0.055,0.064,0.080),col,on),cov(d));',
    '  over(vec3(0.17,0.19,0.22),cov(abs(d)-0.6)*(1.0-on));',
    '  emit();',
    '}',
].join('\n');

/* A pane of dark glass with a lit top edge, a shadow, and dividers between u_div columns.
 * The layer is the card and M px around it. */
const CARD_M = 26;
const CARD_FS = COMMON + [
    'uniform vec3 u_accent;',
    'uniform float u_div;',
    'const float M=26.0,RAD=14.0;',
    'void main(){',
    '  vec2 p=v_uv*u_size;',
    '  vec2 h=0.5*u_size-M;',
    '  vec2 q=abs(p-0.5*u_size)-h+RAD;',
    '  float d=length(max(q,0.0))+min(max(q.x,q.y),0.0)-RAD;',
    '  float v=(p.y-M)/(2.0*h.y);',
    '  vec3 c=mix(vec3(0.040,0.046,0.058),vec3(0.018,0.021,0.027),v);',
    '  c+=u_accent*0.020*(1.0-v);',
    '  c=mix(c,mix(vec3(0.34,0.36,0.41),vec3(0.07,0.08,0.10),smoothstep(0.0,0.7,v)),cov(abs(d+0.7)-0.6));',
    '  float cw=2.0*h.x/u_div,fx=(p.x-M)/cw;',
    '  float fade=smoothstep(0.10,0.30,v)*(1.0-smoothstep(0.70,0.90,v));',
    '  c+=vec3(0.13,0.14,0.16)*fade*cov(abs(fract(fx+0.5)-0.5)*cw-0.5)*step(0.5,fx)*step(fx,u_div-0.5);',
    '  float inside=cov(d);',
    '  vec2 qs=abs(p-0.5*u_size-vec2(4.0,8.0))-h+RAD;',
    '  float ds=length(max(qs,0.0))+min(max(qs.x,qs.y),0.0)-RAD;',
    '  gl_FragColor=vec4(dither(c)*inside,mix(0.55*exp(-max(ds,0.0)/9.0),0.94,inside));',
    '}',
].join('\n');

const MODES = {
    comfort: { name: 'COMFORT', accent: [0.46, 0.72, 1.00] },
    sport: { name: 'SPORT', accent: [1.00, 0.36, 0.14] },
    sportplus: { name: 'SPORT PLUS', accent: [1.00, 0.15, 0.10] },
    eco: { name: 'ECO PRO', accent: [0.22, 0.86, 0.70] },
};
const WHITE = [0.95, 0.96, 0.98, 1], DIM = [0.50, 0.54, 0.60, 1], FAINT = [0.36, 0.39, 0.44, 1];
const rad = (d) => d * Math.PI / 180;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
/** Is reading k (its name in the state: 'oilC', 'fuel', ...) real? s.have says which the car has sent and not marked
 *  invalid (car.js state()); a state without it (the tools' made-up ones) has them all. A missing reading is never
 *  printed as a number, never fills a bar and never trips a warning: print(), lacks() and derive() below see to it. */
function has(s, k) { return !s.have || s.have[k] === true; }

/** The baked ground over the whole theme area (1920x644), tinted by the accent channel. */
function ground(e, accent, name) {
    const pic = e.art.pictures[name];
    const ref = e.effect({ x: 0, y: 0, w: 1920, h: 644, z: 0, fs: PICT_FS, uniforms: { u_covers: pic.covers, u_gain: 1 / pic.gain } });
    e.cr.bind(ref, 'u_tex', e.picture(name));
    accent.link(ref, 'u_accent');
    return ref;
}
/** A baked body at x, y. */
function plate(e, name, x, y, z) {
    const pic = e.art.pictures[name];
    const ref = e.effect({ x: x, y: y, w: pic.w, h: pic.h, z: z || 1, fs: PLATE_FS, uniforms: { u_a: 1 } });
    e.cr.bind(ref, 'u_tex', e.picture(name));
    return ref;
}
/** Baked ink at x, y in one colour (link an accent channel to u_col to make it follow the mode). */
function tint(e, name, x, y, z, col, alpha) {
    const a = e.art.faces[name];
    const ref = e.effect({ x: x, y: y, w: a.w, h: a.h, z: z || 3, fs: TINT_FS, uniforms: { u_col: col || [0.56, 0.60, 0.66], u_a: alpha === undefined ? 1 : alpha } });
    e.cr.bind(ref, 'u_tex', e.face(name));
    return ref;
}
/** A round scale's ink centred on cx, cy, brightening at the channel's pointer. */
function ink(e, name, o) {
    const a = e.art.faces[name], ctr = a.ctr || [a.w / 2, a.h / 2];     // the scale's centre in the ink: baked off-centre for part scales
    const ref = e.effect({ x: Math.round(o.cx - ctr[0]), y: Math.round(o.cy - ctr[1]), w: a.w, h: a.h, z: o.z || 3, fs: INK_FS,
        uniforms: { u_col: o.col || [0.56, 0.60, 0.66], u_a: 1, u_geo: [o.redR || 0, 0, rad(o.a0), rad(o.sweep)], u_ctr: ctr, u_red: o.red || 2 } });
    e.cr.bind(ref, 'u_tex', e.face(name));
    o.val.link(ref, 'u_val');
    return ref;
}
// the layer of something round: o.box [x, y, w, h] on the panel, or the square about the centre
function round(o, reach) {
    const b = o.box || [Math.round(o.cx - reach), Math.round(o.cy - reach), 2 * Math.ceil(reach), 2 * Math.ceil(reach)];
    return { x: b[0], y: b[1], w: b[2], h: b[3], ctr: [o.cx - b[0], o.cy - b[1]] };
}
/** An arc gauge: o cx, cy, R, hw, a0, sweep, val, accent, red, look [track, glow, head, fade], z, box. */
function arc(e, o) {
    const look = o.look || [1, 7, 0.6, 0.42], l = round(o, o.R + o.hw + 3 * look[1]);
    const ref = e.effect({ x: l.x, y: l.y, w: l.w, h: l.h, z: o.z || 2, fs: ARC_FS,
        uniforms: { u_geo: [o.R, o.hw, rad(o.a0), rad(o.sweep)], u_ctr: l.ctr, u_red: o.red || 2, u_look: look } });
    if (o.th) o.th.link(ref, 'u_th'); else e.cr.uniform(ref, 'u_th', [2, 2]);
    o.val.link(ref, 'u_val');
    if (o.accent.link) o.accent.link(ref, 'u_accent'); else e.cr.uniform(ref, 'u_accent', o.accent);
    return ref;
}
/** A needle: o cx, cy, a0, sweep, r0, r1, val, col, w0, w1, hub, shadow, z, box. */
function needle(e, o) {
    const l = round(o, Math.max(o.r1, Math.abs(o.r0), o.hub || 0) + 10);
    const ref = e.effect({ x: l.x, y: l.y, w: l.w, h: l.h, z: o.z || 5, fs: NEEDLE_FS,
        uniforms: { u_geo: [rad(o.a0), rad(o.sweep), o.r0, o.r1], u_ctr: l.ctr, u_shape: [o.w0 || 3, o.w1 || 1.2, o.hub || 0, o.shadow === undefined ? 1 : o.shadow] } });
    o.val.link(ref, 'u_val');
    if (o.col.link) o.col.link(ref, 'u_col'); else e.cr.uniform(ref, 'u_col', o.col);
    return ref;
}
/** A bar: o x, y, w, h, val, accent, segs, slant, gap, red, track, rise, warn, z. */
function bar(e, o) {
    const ref = e.effect({ x: o.x, y: o.y, w: o.w, h: o.h, z: o.z || 2, fs: BAR_FS,
        uniforms: { u_show: 1, u_seg: [o.segs || 0, o.slant || 0, o.gap === undefined ? 2 : o.gap, o.red || 2], u_look: [o.track === undefined ? 1 : o.track, o.rise || 0, 0, o.warn === undefined ? -1 : o.warn] } });
    o.val.link(ref, 'u_val');
    if (o.accent.link) o.accent.link(ref, 'u_accent'); else e.cr.uniform(ref, 'u_accent', o.accent);
    if (o.show) o.show.link(ref, 'u_show');
    if (o.th) o.th.link(ref, 'u_th'); else e.cr.uniform(ref, 'u_th', [2, 2]);
    return ref;
}
/** Shift lights centred on cx, cy: o n, from, radius, pitch, val. */
function dots(e, o) {
    const n = o.n || 9, pitch = o.pitch || 34, r = o.radius || 8, h = 2 * r + 24;
    const ref = e.effect({ x: Math.round(o.cx - n * pitch / 2), y: Math.round(o.cy - h / 2), w: n * pitch, h: h, z: o.z || 2, fs: DOTS_FS, uniforms: { u_n: [n, o.from || 0.6, r, pitch] } });
    o.val.link(ref, 'u_val');
    return ref;
}
/** A glass card x, y, w, h with `div` columns. */
function card(e, accent, o) {
    const ref = e.effect({ x: o.x - CARD_M, y: o.y - CARD_M, w: o.w + 2 * CARD_M, h: o.h + 2 * CARD_M, z: o.z || 1, fs: CARD_FS, uniforms: { u_div: o.div || 1 } });
    accent.link(ref, 'u_accent');
    return ref;
}
/** A label placed by the vertical middle of its digits: centred on cx, or with o.align 'left'/'right' from cx. */
function at(e, font, cx, cy, w, o) {
    const f = e.font(font), al = (o && o.align) || 'center';
    const x = al === 'left' ? cx : al === 'right' ? cx - w : cx - w / 2;
    const lab = e.label(Object.assign({ font: font, x: Math.round(x), y: Math.round(cy - f.mid), w: w }, o));
    if (o && o.dash && !glyph(e, font, 45)) dashes(e, lab, font, cx, cy, al, o);
    return lab;
}
/* A face's glyph as its atlas lists it ('code:x,y,w,h,left,top,advance'), or null where the face has none. */
function glyph(e, font, code) {
    const m = new RegExp(' ' + code + ':-?\\d+,-?\\d+,(-?\\d+),(-?\\d+),-?\\d+,(-?\\d+),(-?\\d+)').exec(' ' + e.art.fonts[font].glyphs);
    return m ? { w: +m[1], h: +m[2], top: +m[3], adv: +m[4] } : null;
}
/* Dashes for a readout whose face was baked without '-' (the largest faces hold digits and gear letters only):
 * o.dash of them, one in each digit's place, drawn in the label's colour while the label is given nothing but
 * dashes. Lit by a plain uniform: it costs one small layer and no shared value. A face baked with '-' gets none. */
const DASH_FS = COMMON + [
    'uniform vec4 u_col;',         // the label's colour; alpha 0 while the label shows a reading
    'uniform vec2 u_n;',           // dashes, the gap between two of them in px
    'void main(){',
    '  float w=u_size.x/u_n.x,f=mod(v_uv.x*u_size.x,w),g=0.5*u_n.y;',
    '  gl_FragColor=vec4(u_col.rgb,u_col.a*cov(max(g-f,f-(w-g))));',
    '}',
].join('\n');
function dashes(e, lab, font, cx, cy, al, o) {
    const d = glyph(e, font, 48), n = o.dash, gap = Math.round(d.adv * 0.4), th = Math.max(3, Math.round(d.h * 0.09));
    const W = n * d.adv, x = al === 'left' ? cx : al === 'right' ? cx - W : cx - W / 2;
    const ref = e.effect({ x: Math.round(x), y: Math.round(cy - th / 2), w: W, h: th, z: o.z === undefined ? 10 : o.z, fs: DASH_FS, uniforms: { u_n: [n, gap], u_col: [0, 0, 0, 0] } });
    const set = lab.set, color = lab.color;
    let col = (o.color || [1, 1, 1, 1]).slice(), on = false;
    const put = () => e.cr.uniform(ref, 'u_col', [col[0], col[1], col[2], on ? (col[3] === undefined ? 1 : col[3]) : 0]);
    lab.set = function (s) { s = String(s); const dash = /^-+$/.test(s); set(dash ? '' : s); if (dash !== on) { on = dash; put(); } };
    lab.color = function (c) { color(c); col = c.slice(); if (on) put(); };
}

/** The signals as a theme prints them, in the driver's units: us (mph and miles), f (\u00b0F) and psi are chosen
 *  one by one (s.units, s.temp, s.pressure); a state without the last two has them follow the speed's unit. */
function reads(s) {
    const us = s.units !== 'metric';
    const f = s.temp === 'f' || s.temp === 'c' ? s.temp === 'f' : us;
    const psi = s.pressure === 'psi' || s.pressure === 'bar' ? s.pressure === 'psi' : us;
    const r = {
        us: us, f: f, psi: psi,
        speed: !has(s, 'speedKmh') ? 0 : us ? s.speedKmh * 0.621371 : s.speedKmh,
        top: us ? 160 : 260,
        unit: us ? 'mph' : 'km/h',
        deg: (c) => (f ? Math.round(c * 9 / 5 + 32) + '\u00b0F' : Math.round(c) + '\u00b0C'),
        // what a theme prints for a reading by its tile's name ('speed', 'gear', 'time', 'oil', ...): dashes while it is missing
        text: (what, d) => print(what, s, r, d),
        // is reading k (its name in the state) real
        has: (k) => has(s, k),
    };
    r.range = print('range', s, r); r.boost = print('boost', s, r);
    return r;
}

/** Follows the drive mode: turns the accent channel and, if given, a label. Returns fn(mode). */
function modes(accent, label, palette) {
    const pal = palette || MODES;
    let last = null;
    return function (mode) {
        if (mode === last || !pal[mode]) return;
        const first = last === null;
        last = mode;
        accent.to(pal[mode].accent, first ? 1 : 600);
        if (label) { label.set(pal[mode].name || MODES[mode].name); if (label.tinted) label.color(pal[mode].accent.concat(1)); }
    };
}

/* ---- the race kit: baked bands, tiles in one byte a pixel, detail levels, a live trace ---- */

/* A baked band (tools/tiles.py): each pixel knows its segment; segments below u_val are lit. The colour
 * runs u_c0, u_c1 from u_th.x, u_c2 from u_th.y; unlit segments keep a little of their colour. */
const MAP_FS = COMMON + [
    'uniform sampler2D u_tex;',
    'uniform float u_val;',
    'uniform vec3 u_c0;',
    'uniform vec3 u_c1;',
    'uniform vec3 u_c2;',
    'uniform vec2 u_th;',          // where u_c1 and u_c2 start
    'uniform vec2 u_seg;',         // segments, how bright an unlit segment is
    'uniform float u_a;',
    'void main(){',
    '  vec4 m=texture2D(u_tex,v_uv);',
    '  float t=m.r;',
    '  vec3 col=mix(mix(u_c0,u_c1,step(u_th.x,t)),u_c2,step(u_th.y,t));',
    '  float on=clamp((u_val-t)*u_seg.x+0.5,0.0,1.0);',
    '  float nh=clamp(1.0-(u_val-t)/0.22,0.0,1.0);',
    '  vec3 lit=mix(col,vec3(1.0),0.06+0.30*nh)*(0.74+0.26*nh);',
    '  gl_FragColor=vec4(dither(mix(col*u_seg.y,lit,on)*m.g),m.a*u_a);',
    '}',
].join('\n');

const v3 = (c) => 'vec3(' + c.map((x) => x.toFixed(3)).join(',') + ')';
/* A whole level of tiles from one byte a pixel (tools/tiles.py says how the byte is laid out). The palette
 * is written into the shader: pal = { white, dim, c1..c5, top, bottom (the bodies' colours) }. */
function tilesFS(pal, glass) {
    const ink = ['white', 'dim', 'c1', 'c2', 'c3', 'c4', 'c5'].map((n) => v3(pal[n]));
    const A = (glass || 0.94).toFixed(3), B = (1 - (glass || 0.94)).toFixed(3);
    // glass (a number: how solid a pane is): bytes from 226 are a pane's own pixels in 30 steps of light,
    // baked with its shading (tiles.py Paint.glass), and the pane lets the light under it through
    const lo = v3(pal.bottom.map((x) => x * 0.5)), hi = v3(pal.top.map((x) => x * 2.4));
    return COMMON + [
        'uniform sampler2D u_tex;',
        'uniform float u_a;',
        'void main(){',
        '  float k=floor(texture2D(u_tex,v_uv).r*255.0+0.5)-1.0;',
        glass ? '  float sh=step(224.5,k),s=(k-225.0)/29.0;k=mix(k,119.0,sh);' : '',
        '  float q=floor(k/15.0),c=(k-q*15.0+1.0)/15.0;',
        '  float on=step(7.5,q);q-=8.0*on;',
        glass ? '  vec3 body=mix(' + lo + ',' + hi + ',0.30);' : '  vec3 body=mix(' + v3(pal.top) + ',' + v3(pal.bottom) + ',v_uv.y);',
        '  vec3 col=q<0.5?' + ink[0] + ':(q<1.5?' + ink[1] + ':(q<2.5?' + ink[2] + ':(q<3.5?' + ink[3] + ':(q<4.5?' + ink[4] + ':(q<5.5?' + ink[5] + ':(q<6.5?' + ink[6] + ':body))))));',
        '  vec3 rgb=mix(col,mix(body,col,c),on);',
        glass ? '  rgb=mix(rgb,mix(' + lo + ',' + hi + ',s),sh);' : '',
        '  float a=mix(c*(q>6.5?' + A + ':1.0),' + A + '+' + B + '*c,on)*step(-0.5,k);',
        '  gl_FragColor=vec4(dither(rgb),a*u_a);',
        '}',
    ].filter((l) => l !== '').join('\n');
}

/* Baked soft light (tools/bake.py halo(), tiles.py Glow), added to what is under it: a part u_uv of its picture,
 * times u_col, times u_a. One texture read a pixel. */
const GLOW_FS = COMMON + [
    'uniform sampler2D u_tex;',
    'uniform vec4 u_uv;',
    'uniform vec3 u_col;',
    'uniform float u_a;',
    'void main(){',
    '  vec3 c=texture2D(u_tex,u_uv.xy+v_uv*u_uv.zw).rgb*u_col*u_a;',
    '  gl_FragColor=vec4(c+(dither(c)-c)*clamp(dot(c,vec3(80.0)),0.0,1.0),1.0);',
    '}',
].join('\n');

/* A rev band or a row of shift lights from a baked band (tools/tiles.py): green, amber from u_th.x, red from
 * u_th.y. Segments below u_val are lit, the newest brightest; the picture's halo (B) glows round the lit ones;
 * the segment at u_peak stays lit as a marker; u_flash turns the lit part red and beats it. */
const REV_FS = COMMON + [
    'uniform sampler2D u_tex;',
    'uniform float u_val;',
    'uniform vec2 u_th;',
    'uniform vec3 u_seg;',         // segments, how bright an unlit segment is, the halo's strength
    'uniform float u_a;',
    'uniform float u_peak;',
    'uniform float u_flash;',      // 0: none; 0.5 .. 1: red, dim to bright
    'void main(){',
    '  vec4 m=texture2D(u_tex,v_uv);',
    '  float t=m.r;',
    '  vec3 col=mix(mix(vec3(0.20,0.95,0.38),vec3(1.0,0.70,0.08),step(u_th.x,t)),vec3(1.0,0.14,0.10),step(u_th.y,t));',
    '  float on=clamp((u_val-t)*u_seg.x+0.5,0.0,1.0);',
    '  float nh=clamp(1.0-(u_val-t)/0.22,0.0,1.0);',
    '  float rd=clamp(u_flash*2.0,0.0,1.0),br=mix(1.0,0.42+0.58*clamp(u_flash*2.0-1.0,0.0,1.0),rd);',
    '  vec3 hot=mix(col,vec3(1.0,0.14,0.10),rd);',
    '  vec3 lit=mix(hot,vec3(1.0),0.06+0.30*nh)*(0.74+0.26*nh)*br;',
    '  float pk=step(abs(t-u_peak),0.5/u_seg.x)*(1.0-on);',
    '  vec3 seg=mix(mix(col*u_seg.y,lit,on),vec3(1.0,0.96,0.88),pk)*m.g;',
    '  float gon=clamp((u_val-t)*u_seg.x*0.3+0.5,0.0,1.0);',     // the halo comes on over three segments: no hard end
    '  float g=m.b*u_seg.z*(gon*(0.40+0.60*nh)*br+0.6*clamp(1.5-abs(t-u_peak)*u_seg.x,0.0,1.0)*(1.0-gon));',
    '  float a=m.a+(1.0-m.a)*g;',
    '  gl_FragColor=vec4(dither((seg*m.a+mix(hot,vec3(1.0),0.12)*(1.0-m.a)*g)/max(a,0.0001)),a*u_a);',
    '}',
].join('\n');
const RACE = { white: [0.95, 0.96, 0.98], dim: [0.42, 0.46, 0.52], c1: [0.16, 0.74, 1.00], c2: [0.22, 0.92, 0.42], c3: [1.00, 0.80, 0.08], c4: [1.00, 0.48, 0.10], c5: [1.00, 0.20, 0.18],
    black: [0.02, 0.02, 0.03], top: [0.052, 0.058, 0.072], bottom: [0.022, 0.025, 0.032] };
const AMBER = [1.00, 0.70, 0.08], RED = [1.00, 0.14, 0.10], GREEN = [0.20, 0.95, 0.38], HOT = [1.00, 0.97, 0.90];
/* the race themes' drive mode colours: further apart than the road themes', so a mode is told at a glance */
const RACE_MODES = {
    comfort: { name: 'COMFORT', accent: [0.22, 0.60, 1.00] },
    sport: { name: 'SPORT', accent: [1.00, 0.62, 0.06] },
    sportplus: { name: 'SPORT PLUS', accent: [1.00, 0.17, 0.15] },
    eco: { name: 'ECO PRO', accent: [0.14, 0.86, 0.58] },
};

/* Traces of the last half minute. The picture is one row: R speed, G revs, B boost, A acceleration, each 0..1,
 * oldest at the left; u_shift slides it by one sample between two uploads so it does not step. */
const SCOPE_FS = COMMON + [
    'uniform sampler2D u_tex;',
    'uniform float u_shift;',
    'uniform vec4 u_on;',          // how visible each trace is
    'uniform vec3 u_c1;',
    'uniform vec2 u_a;',           // the whole scope's alpha, how strongly each trace glows
    'const float N=256.0;',
    'float tr(float y,float a,float b,float dx,float H){float yy=6.0+(1.0-a)*H;return abs(y-yy)/sqrt(1.0+(a-b)*(a-b)*H*H/(dx*dx));}',
    'void main(){',
    '  vec2 p=v_uv*u_size;',
    '  float H=u_size.y-12.0,dx=u_size.x/(N-3.0);',
    '  float u=(p.x/dx+1.0+u_shift)/N;',
    '  vec4 a=texture2D(u_tex,vec2(u,0.5)),b=texture2D(u_tex,vec2(u+0.5/N,0.5));',
    '  float edge=clamp(p.x/40.0,0.0,1.0);',
    '  acc=vec4(0.0);',
    '  float under=clamp((p.y-6.0-(1.0-a.r)*H)/H,0.0,1.0);',
    '  over(vec3(0.60,0.66,0.76),0.20*u_on.x*step(0.0001,under)*(1.0-under)*(1.0-under));',
    '  float d3=tr(p.y,a.a,b.a,0.5*dx,H),d2=tr(p.y,a.b,b.b,0.5*dx,H),d1=tr(p.y,a.g,b.g,0.5*dx,H),d0=tr(p.y,a.r,b.r,0.5*dx,H);',
    '  float gl=0.34*u_a.y;',
    '  over(vec3(0.20,0.92,0.42),u_on.w*max(cov(d3-1.1),gl*exp(-d3/4.5)));',
    '  over(vec3(1.00,0.80,0.08),u_on.z*max(cov(d2-1.1),gl*exp(-d2/4.5)));',
    '  over(u_c1,u_on.y*max(cov(d1-1.2),gl*exp(-d1/4.5)));',
    '  over(vec3(0.95,0.96,0.98),u_on.x*max(cov(d0-1.4),gl*exp(-d0/5.5)));',
    '  gl_FragColor=vec4(dither(acc.rgb/max(acc.a,0.0001)),acc.a*edge*u_a.x);',
    '}',
].join('\n');

/** 0 comfort and eco, 1 sport, 2 sport plus: how much a theme shows. */
function levelOf(mode) { return mode === 'sportplus' ? 2 : mode === 'sport' ? 1 : 0; }

/** What the car does not send but a driver wants: acceleration, peaks, a standing-start time. Returns fn(s) -> d. */
function derive() {
    // lack: what has nothing to show yet, because the reading it comes from is missing (lacks() reads it)
    const d = { g: 0, gPk: 0, boostPk: 0, rpmPk: 0, vmax: 0, sprint: null, running: false, lack: { g: true, gpk: true, vmax: true, boostpk: true, rpmpk: true } };
    let pv = null, pt = 0, t0 = 0, armed = false;
    return function (s) {
        const now = Date.now(), v = s.speedKmh, goal = s.units !== 'metric' ? 96.56 : 100;
        d.lack.g = !has(s, 'speedKmh');
        if (has(s, 'boostBar')) { d.boostPk = Math.max(d.boostPk, s.boostBar || 0); d.lack.boostpk = false; }
        if (has(s, 'rpm') && s.rpm < 9000) { d.rpmPk = Math.max(d.rpmPk, s.rpm); d.lack.rpmpk = false; }
        // no speed: no acceleration, no run against the clock, and none starts from the jump when it comes back
        if (d.lack.g) { pv = null; d.g = 0; armed = false; d.running = false; return d; }
        d.lack.gpk = d.lack.vmax = false;
        if (pv !== null) {
            const dt = Math.max(0.001, (now - pt) / 1000);
            const raw = (v - pv) / 3.6 / dt / 9.81;
            // a step no car can make is the signal waking up or dropping out, not the car
            if (dt > 0.02 && dt < 2.5 && Math.abs(raw) < 1.6) d.g += (raw - d.g) * Math.min(1, dt * 5);
        }
        pv = v; pt = now;
        if (v < 250) { d.vmax = Math.max(d.vmax, v); d.gPk = Math.max(d.gPk, Math.min(2, d.g)); }
        if (v < 0.8) { armed = true; d.running = false; }
        else if (armed && !d.running) { d.running = true; armed = false; t0 = now; }
        if (d.running) {
            d.live = (now - t0) / 1000;
            if (v >= goal) { d.sprint = d.live; d.running = false; }
            else if (d.live > 40) d.running = false;
        }
        return d;
    };
}

/* What a tile prints (s the signals, r the driver's units, d the derived values). */
const WHAT = {
    speed: (s, r) => String(Math.round(r.speed)),
    unit: (s, r) => r.unit.toUpperCase(),
    rpm: (s) => String(Math.round(s.rpm / 10) * 10),
    gear: (s) => s.gear,
    oil: (s, r) => r.deg(s.oilC),
    coolant: (s, r) => r.deg(s.coolantC),
    boost: (s, r) => (r.psi ? (Math.max(0, s.boostBar) * 14.5038).toFixed(1) + ' psi' : Math.max(0, s.boostBar).toFixed(2) + ' bar'),
    boostpk: (s, r, d) => (r.psi ? (d.boostPk * 14.5038).toFixed(1) + ' psi' : d.boostPk.toFixed(2) + ' bar'),
    fuel: (s) => Math.round(clamp01(s.fuel) * 100) + '%',
    range: (s, r) => (r.us ? Math.round(s.rangeKm * 0.621371) + ' mi' : Math.round(s.rangeKm) + ' km'),
    time: (s) => s.time,
    outside: (s, r) => r.deg(s.outsideC),
    g: (s, r, d) => (d.g < -0.005 ? '-' : '+') + Math.abs(d.g).toFixed(2),
    gpk: (s, r, d) => d.gPk.toFixed(2),
    sprint: (s, r, d) => (d.running ? d.live.toFixed(1) : d.sprint === null ? '-.-' : d.sprint.toFixed(1)),
    sprint_t: (s, r) => (r.us ? '0-60 MPH' : '0-100 KM/H'),
    vmax: (s, r, d) => String(Math.round(r.us ? d.vmax * 0.621371 : d.vmax)),
    rpmpk: (s, r, d) => String(Math.round(d.rpmPk / 10) * 10),
};
/* The reading (its name in the state) a tile, its bar and its warning need. */
const NEED = { speed: 'speedKmh', rpm: 'rpm', gear: 'gear', oil: 'oilC', coolant: 'coolantC', boost: 'boostBar', fuel: 'fuel', range: 'rangeKm', time: 'time', outside: 'outsideC' };
/* What a tile prints while its reading is missing: dashes in the shape of its digits, with its unit. */
const DEG = (r) => '--' + (r.f ? '\u00b0F' : '\u00b0C'), PRESS = (r) => (r.psi ? '--.- psi' : '-.-- bar');
const DASH = {
    speed: () => '--', rpm: () => '----', gear: () => '-', oil: DEG, coolant: DEG, outside: DEG, boost: PRESS, boostpk: PRESS,
    fuel: () => '--%', range: (r) => (r.us ? '-- mi' : '-- km'), time: () => '--:--',
    g: () => '-.--', gpk: () => '-.--', vmax: () => '--', rpmpk: () => '----',
};
/** Is what tile "what" shows missing: its reading (s.have), or for a derived value the reading it is worked out from (d.lack). */
function lacks(what, s, d) { return NEED[what] ? !has(s, NEED[what]) : !!(d && d.lack && d.lack[what]); }
/** The one place a reading becomes text: what tile "what" prints, or its dashes while it is missing. */
function print(what, s, r, d) { return lacks(what, s, d) ? DASH[what](r) : WHAT[what](s, r, d); }
/* How many dashes stand in for tile "what" where its face has no '-' (at()'s o.dash): only where it prints nothing else. */
function bare(what) { const t = DASH[what] ? DASH[what]({}) : ''; return /^-+$/.test(t) ? t.length : 0; }
const BARS = {
    boost: (s) => clamp01(s.boostBar / 1.4), fuel: (s) => clamp01(s.fuel), g: (s, r, d) => clamp01(Math.abs(d.g) / 0.8), rpm: (s) => clamp01(s.rpm / 8000),
};
const WARN = {
    fuel: (s) => (s.fuel < 0.12 ? AMBER : null), coolant: (s) => (s.coolantC > 112 ? RED : null), oil: (s) => (s.oilC > 128 ? RED : null),
    g: (s, r, d) => (d.g < -0.05 ? RED : null),
};

/** Detail levels. part(mask, build): build(show) makes layers that exist only while the level is in mask
 *  ('12': sport and sport plus), fading by the channel `show`; it may return an update(s, r, d). */
function levels(e) {
    const parts = [], gen = e.gen;
    let cur = -1;
    function enter(p, first) {
        p.g = e.group(() => { p.show = e.channel(0); p.update = p.build(p.show) || null; });
        p.free = p.show.free || null;          // what the part holds besides layers (its own picture)
        p.show.to(1, first ? 1 : 380);
    }
    function leave(p) {
        const g = p.g, free = p.free;
        p.show.to(0, 260);
        p.g = null; p.update = null; p.free = null;
        setTimeout(() => { try { if (e.gen === gen) { e.dropGroup(g); if (free) free(); } } catch (err) { e.log('level change: ' + err.message); } }, 300);
    }
    return {
        part: function (mask, build) { parts.push({ mask: String(mask), build: build, g: null, update: null }); },
        set: function (n) {
            if (n === cur) return;
            const first = cur < 0;
            cur = n;
            parts.forEach((p) => { const on = p.mask.indexOf(String(n)) >= 0; if (on && !p.g) enter(p, first); else if (!on && p.g) leave(p); });
        },
        update: function (s, r, d) { parts.forEach((p) => { if (p.update) p.update(s, r, d); }); },
        level: function () { return cur; },
    };
}

/** The theme's baked tiles (assets.json "tiles"), one part for each level they were baked for. pal: see tilesFS. */
function tiles(e, id, lv, pal, o) {
    const light = e.art.pictures[id + '_glow'];        // baked for the themes whose tiles are glass
    const t = e.art.tiles[id], fsrc = tilesFS(pal, light ? (o && o.glass) || 0.86 : 0), z = (o && o.z) || (light ? 2 : 1);
    const masks = {};
    Object.keys(e.art.pictures).forEach((n) => { const p = e.art.pictures[n]; if (p.tiles === id) masks[p.mask] = n; });
    if (light) e.picture(id + '_glow');
    const users = {};
    Object.keys(masks).forEach((mask) => {
        // Art that several levels share is sent once and stays. A single level's own art is sent when the level is
        // entered and taken out of the display's memory once it is left: only one of them is on screen at a time,
        // and holding all three was the largest single use of picture memory. It costs one upload (about an
        // eighth of a second) at a change of drive mode.
        const own = mask.length === 1;
        if (!own) e.picture(masks[mask]);
        lv.part(mask, (show) => {
            const p = e.art.pictures[masks[mask]];
            if (own) {
                users[mask] = (users[mask] || 0) + 1;
                show.free = function () { if (--users[mask] === 0) e.release(masks[mask]); };
            }
            if (light && light.rows[mask]) glow(e, id + '_glow', { row: mask, show: show, z: z - 1 });
            const ref = e.effect({ x: p.x, y: p.y, w: p.w, h: p.h, z: mask.length > 2 ? z : z + 1, fs: fsrc });   // a level's own art lies over the art all levels share
            e.cr.bind(ref, 'u_tex', e.picture(masks[mask]));
            show.link(ref, 'u_a');
            const labs = t.labels.filter((L) => L.m === mask).map((L) => ({ what: L.what, col: pal[L.color], warn: null,
                lab: at(e, L.font, L.x, L.y, L.w, { align: L.align, color: pal[L.color].concat(1), max: L.max || 10, spacing: L.sp || 0, z: z + 10, dash: bare(L.what) }) }));
            const bars = t.bars.filter((B) => B.m === mask).map((B) => {
                const ch = e.channel(0), col = e.channel(pal[B.color]);
                bar(e, { x: B.x, y: B.y, w: B.w, h: B.h, val: ch, accent: col, z: z + 2, show: show });
                return { what: B.what, ch: ch, col: col, base: pal[B.color] };
            });
            let tick = 0;
            return function (s, r, d) {
                bars.forEach((B) => {
                    const miss = lacks(B.what, s, d);       // a missing reading: an empty bar in its own colour
                    B.ch.to(miss ? 0 : BARS[B.what](s, r, d), 120);
                    if (WARN[B.what]) B.col.to((!miss && WARN[B.what](s, r, d)) || B.base, 200);
                });
                if (tick++ % 2) return;
                labs.forEach((L) => {
                    L.lab.set(print(L.what, s, r, d));
                    const w = WARN[L.what] && !lacks(L.what, s, d) ? WARN[L.what](s, r, d) : null;
                    if (w !== L.warn) { L.warn = w; L.lab.color((w || L.col).concat(1)); }
                });
            };
        });
    });
}

/** A baked band where its picture says: o val, c0 (a colour or the accent channel), c1, c2, th [c1 from, c2 from], off, show, z. */
function band(e, name, o) {
    const p = e.art.pictures[name], th = o.th || [2, 2];
    const ref = e.effect({ x: p.x, y: p.y, w: p.w, h: p.h, z: o.z || 2, fs: MAP_FS,
        uniforms: { u_seg: [p.n, o.off === undefined ? 0.15 : o.off], u_c1: o.c1 || AMBER, u_c2: o.c2 || RED, u_a: 1 } });
    if (th.link) th.link(ref, 'u_th'); else e.cr.uniform(ref, 'u_th', th);
    e.cr.bind(ref, 'u_tex', e.picture(name));
    o.val.link(ref, 'u_val');
    if (o.c0.link) o.c0.link(ref, 'u_c0'); else e.cr.uniform(ref, 'u_c0', o.c0);
    if (o.show) o.show.link(ref, 'u_a');
    return ref;
}
/* Where a rev gauge turns amber and red, and so where the shift lights fill, in each drive mode (rpm). */
// B58 (M340i): torque 1800-5000, peak power 5800 and held to about 6500, limiter 7000. Amber is 'in the power', red is 'shift now'.
const SHIFT = { eco: [3000, 4500], comfort: [4500, 6000], sport: [5500, 6500], sportplus: [5800, 6800] };
/** A rev gauge's colour points, following the drive mode. th: the channel a gauge takes; set(mode); lamp(rpm): 0..1 for shift lights. */
function revPoints(e) {
    const of = (m) => SHIFT[m].map((x) => x / 8000), th = e.channel(of('comfort'));
    let last = null, red = SHIFT.comfort[1];
    return { th: th, red: function () { return red; },
        set: function (mode) { if (mode === last || !SHIFT[mode]) return; th.to(of(mode), last === null ? 1 : 500); last = mode; red = SHIFT[mode][1]; },
        lamp: function (rpm) { return clamp01((rpm - (red - 2600)) / 2600); } };
}
/** A full-colour rev band: green, amber, red at the points rp gives. o: off, glow (the halo's strength), peak and
 *  flash (channels, see revs()), show, th, z. */
function revBand(e, name, val, rp, o) {
    o = o || {};
    const p = e.art.pictures[name], th = o.th || rp.th;
    const ref = e.effect({ x: p.x, y: p.y, w: p.w, h: p.h, z: o.z || 2, fs: REV_FS,
        uniforms: { u_seg: [p.n, o.off === undefined ? 0.15 : o.off, o.glow === undefined ? 1 : o.glow], u_a: 1 } });
    if (th.link) th.link(ref, 'u_th'); else e.cr.uniform(ref, 'u_th', th);
    e.cr.bind(ref, 'u_tex', e.picture(name));
    val.link(ref, 'u_val');
    if (o.peak) o.peak.link(ref, 'u_peak'); else e.cr.uniform(ref, 'u_peak', [-1]);
    if (o.flash) o.flash.link(ref, 'u_flash'); else e.cr.uniform(ref, 'u_flash', [0]);
    if (o.show) o.show.link(ref, 'u_a');
    return ref;
}
/** Shift lights from a baked band: green, amber, red. flash: the channel that beats them at the red point. */
function lamps(e, name, val, show, flash) { return revBand(e, name, val, null, { th: [0.34, 0.67], off: 0.10, show: show, flash: flash }); }

/** Baked soft light, added to what is under it. o: row (which part of the picture), col (a colour or a channel),
 *  a, show (a channel for its strength), z. */
function glow(e, name, o) {
    o = o || {};
    const r = e.art.pictures[name].rows[o.row || 'all'];
    const ref = e.effect({ x: r.x, y: r.y, w: r.w, h: r.h, z: o.z || 1, fs: GLOW_FS, blend: 'add', uniforms: { u_uv: r.uv, u_a: o.a === undefined ? 1 : o.a } });
    e.cr.bind(ref, 'u_tex', e.picture(name));
    if (o.col && o.col.link) o.col.link(ref, 'u_col'); else e.cr.uniform(ref, 'u_col', o.col || [1, 1, 1]);
    if (o.show) o.show.link(ref, 'u_a');
    return ref;
}
/** A baked material or pattern (bake.py mat()) where it was baked, in one colour (or following a channel). */
function decor(e, name, col, alpha, z) {
    const a = e.art.faces[name], ref = tint(e, name, a.x, a.y, z || 1, col.link ? [0, 0, 0] : col, alpha);
    if (col.link) col.link(ref, 'u_col');
    return ref;
}

/** Beats a channel between 1 and 0.5 three times a second (on), or lets it fall back to 0. The display runs the
 *  loop itself; without shared values the channel just goes to 1. */
function blink(e, ch, on) {
    if (on && ch.ref) {
        ch.from = [1]; ch.goal = [1]; ch.dur = 0;
        ch.anim = e.cr.animate(ch.ref, { property: 'value', keys: '0:1 150:1 190:0.5 300:0.5 340:1', loop: true, anim: ch.anim });
    } else if (on) ch.to(1, 60);
    else { ch.from = [1]; ch.goal = [1]; ch.dur = 0; ch.to(0, 160); }
}

/** A pointer's channel that sweeps to the top of its scale and back once when the theme is built, as a car's
 *  instruments do. show(v) takes it to v (0..1) at every update, and says whether the sweep is over. */
function sweep(e) {
    const ch = e.channel(0);
    let t0 = 0, stage = 0;
    // the driver's "Start-up sweep" off (the app sets e.noSweep before a theme is built): straight to the reading
    if (e.noSweep) { ch.show = function (v) { ch.to(v, 70); return true; }; return ch; }
    ch.show = function (v) {
        const now = Date.now();
        // the sweep waits for the theme's art: the display takes pictures at about 5500 KB a second, and a sweep
        // that ran while they were still arriving would be over before anything showed
        if (!t0) t0 = now + Math.round(e.bytes / 5632) + 200;
        if (now < t0) return false;
        if (stage === 0) { stage = 1; ch.run(0, 1, 560); }
        const age = now - t0;
        if (age >= 1100) { ch.to(v, 70); return true; }
        if (age > 600 && stage === 1) { stage = 2; ch.to(v, 460); }
        return false;
    };
    return ch;
}

/** The revs of a theme, with the motion a race dash has. Returns the channels a gauge follows:
 *    val    0..1 of 8000 rpm; sweeps up and back once when the theme is built
 *    peak   the highest the revs have been lately: held a moment, then falling back (a marker on the band)
 *    flash  beats while the revs are past the mode's red point
 *    shift  0..1 for shift lights
 *  and set(rpm, mode), called at every update. Each change is one message; the display does the moving. */
function revs(e) {
    const val = sweep(e), peak = e.channel(-1), flash = e.channel(0), shift = sweep(e), rp = revPoints(e);
    let hold = 0, falling = false, beating = false;
    return { val: val, peak: peak, flash: flash, shift: shift, rp: rp, th: rp.th,
        set: function (rpm, mode) {
            const now = Date.now(), v = clamp01(rpm / 8000);
            rp.set(mode);
            shift.show(rp.lamp(rpm));
            if (!val.show(v)) return;           // still sweeping
            if (v >= peak.now()[0]) { peak.to(v, 70); hold = now + 900; falling = false; }
            else if (now > hold && !falling) { falling = true; peak.to(0, Math.round(peak.now()[0] * 5000) + 1); }
            const over = rpm >= rp.red() - (beating ? 150 : 0);
            if (over !== beating) { beating = over; blink(e, flash, over); }
        } };
}

/** A channel that jumps to 1 and falls back to `rest` whenever what it is shown changes (a gear change's flash). */
function pulse(e, rest, ms) {
    const ch = e.channel(rest || 0);
    let last = null;
    ch.show = function (v) { if (v !== last) { if (last !== null) ch.run(1, rest || 0, ms || 520); last = v; } };
    return ch;
}

/** A scope of live traces over x, y, w, h. Returns { push(speed, revs, boost, g) each 0..1, on: the traces' channel }. */
function scope(e, o) {
    const N = 256, pic = e.live(N, 1), buf = Buffer.alloc(N * 4), shift = e.channel(0), on = e.channel(o.on || [1, 0, 0, 0]);
    const ref = e.effect({ x: o.x, y: o.y, w: o.w, h: o.h, z: o.z || 3, fs: SCOPE_FS, uniforms: { u_a: [1, o.glow || 0] } });
    e.cr.bind(ref, 'u_tex', pic.ref);
    shift.link(ref, 'u_shift'); on.link(ref, 'u_on');
    if (o.c1.link) o.c1.link(ref, 'u_c1'); else e.cr.uniform(ref, 'u_c1', o.c1);
    const byte = (x) => Math.round(clamp01(x) * 255);
    return { on: on, push: function (a, b, c, d) {
        buf.copy(buf, 0, 4);
        buf[N * 4 - 4] = byte(a); buf[N * 4 - 3] = byte(b); buf[N * 4 - 2] = byte(c); buf[N * 4 - 1] = byte(d);
        pic.put(buf);
        shift.run(0, 1, o.every || 100);
    } };
}

/* The frame round a window onto BMW's own picture (its map). The window itself is a hole through every layer
 * (engine.cutout), so nothing inside it is ours: this draws only outside it, a soft shadow that seats the hole in
 * the theme, a thin line in the theme's colour and brighter corner brackets. u_r: the hole inside this layer. */
const WINDOW_FS = COMMON + [
    'uniform vec4 u_r;',
    'uniform vec3 u_col;',
    'uniform float u_show;',
    'void main(){',
    '  vec2 p=v_uv*u_size;',
    '  vec2 c=u_r.xy+u_r.zw*0.5;',
    '  vec2 q=abs(p-c)-u_r.zw*0.5;',
    '  float d=length(max(q,0.0))+min(max(q.x,q.y),0.0);',
    '  float shade=(1.0-smoothstep(0.0,16.0,d))*0.55;',
    '  float line=(1.0-smoothstep(0.8,2.0,abs(d-4.0)));',
    '  vec2 e=u_r.zw*0.5-abs(p-c);',
    '  float corner=step(min(e.x,e.y),46.0)*step(max(e.x,e.y),46.0);',
    '  float edge=mix(0.42,1.0,step(max(e.x,e.y),46.0));',
    '  float out_=step(0.0,d);',
    '  float a=max(shade,line*edge)*out_*u_show;',
    '  vec3 col=mix(vec3(0.0),u_col,line*edge);',
    '  gl_FragColor=vec4(col,a+corner*0.0);',
    '}',
].join('\n');

/** Frames a window onto BMW's picture at r {x, y, w, h}; col an [r, g, b] or a channel. Returns the channel that
 *  shows it: .to(1, ms) when the window opens, .to(0, ms) when it closes. */
function windowFrame(e, r, col, z) {
    const P = 18, show = e.channel(0);
    const ref = e.effect({ x: r.x - P, y: r.y - P, w: r.w + 2 * P, h: r.h + 2 * P, z: z === undefined ? 20 : z, fs: WINDOW_FS, uniforms: { u_r: [P, P, r.w, r.h] } });
    if (col && col.link) col.link(ref, 'u_col'); else e.cr.uniform(ref, 'u_col', col || WHITE);
    show.link(ref, 'u_show');
    return show;
}

/* ---- beside BMW's map (Meridian, Horizon, Strata, Vanta): tiles a shader draws, a part of the baked ones, and the
 * change between a theme's usual layout and the one that makes room for the map ---- */

/* A row or column of up to four tile bodies in one layer: dark glass, a border in each tile's own colour, a halo
 * round it where the theme's baked tiles have one. No loops; the tile under a pixel comes from its place. */
const MERIDIAN_RACK_FS = COMMON + [
    'uniform vec4 u_n;',           // tiles, pitch, a tile's length along the row, 1: a column
    'uniform vec4 u_look;',        // corner radius, border in px, the halo's strength, the margin round the tiles in px
    'uniform vec3 u_c0;',
    'uniform vec3 u_c1;',
    'uniform vec3 u_c2;',
    'uniform vec3 u_c3;',
    'uniform float u_a;',
    'void main(){',
    '  vec2 p=v_uv*u_size-u_look.w,sz=u_size-2.0*u_look.w;',
    '  float col=step(0.5,u_n.w);',
    '  float i=clamp(floor(mix(p.x,p.y,col)/u_n.y),0.0,u_n.x-1.0);',
    '  vec2 h=0.5*mix(vec2(u_n.z,sz.y),vec2(sz.x,u_n.z),col);',
    '  vec2 c=mix(vec2(i*u_n.y,0.0),vec2(0.0,i*u_n.y),col)+h;',
    '  vec2 w=abs(p-c)-h+u_look.x;',
    '  float d=length(max(w,0.0))+min(max(w.x,w.y),0.0)-u_look.x;',
    '  vec3 k=i<0.5?u_c0:(i<1.5?u_c1:(i<2.5?u_c2:u_c3));',
    '  float v=clamp((p.y-c.y+h.y)/(2.0*h.y),0.0,1.0);',
    '  vec3 body=mix(vec3(0.052,0.058,0.072),vec3(0.022,0.025,0.032),v)+k*u_look.z*0.07*exp(d/16.0);',
    '  acc=vec4(0.0);',
    '  over(k,u_look.z*0.55*exp(-max(d,0.0)/5.0)*step(0.0,d));',
    '  over(body,0.94*cov(d));',
    '  over(k,cov(abs(d+0.5*u_look.y)-0.5*u_look.y));',
    '  gl_FragColor=vec4(dither(acc.rgb/max(acc.a,0.0001)),acc.a*u_a);',
    '}',
].join('\n');

/** Up to four tiles in a row (or, o.col, a column) from x, y, each w by h: the body is one shader layer, the caption
 *  and the reading are text. For what a theme shows beside BMW's map, where its baked tiles do not fit.
 *  o: items [{ what, cap (its caption; capWhat: one that is printed, as 'sprint_t'), color (a name in the palette),
 *  bar (true: a thin bar under the reading) }], font, capFont, gap, rad, border, halo, style ('center': the reading in
 *  the middle; 'right': at the right, under the caption; 'line': caption and reading on one line), cy and vy (the
 *  caption's and the reading's middle, from the tile's top), pad, pal, show, z. Returns update(s, r, d). */
function meridianChips(e, o) {
    const pal = o.pal || RACE, it = o.items, n = it.length, gap = o.gap === undefined ? 12 : o.gap, M = o.halo ? 14 : 2, z = o.z || 2;
    const len = o.col ? o.h : o.w, pitch = len + gap, pad = o.pad === undefined ? 16 : o.pad, style = o.style || 'center';
    const u = { u_n: [n, pitch, len, o.col ? 1 : 0], u_look: [o.rad === undefined ? 10 : o.rad, o.border || 2, o.halo || 0, M] };
    for (let i = 0; i < 4; i++) u['u_c' + i] = pal[(it[i] || it[0]).color || 'white'];
    const ref = e.effect({ x: o.x - M, y: o.y - M, w: (o.col ? o.w : n * pitch - gap) + 2 * M, h: (o.col ? n * pitch - gap : o.h) + 2 * M, z: z, fs: MERIDIAN_RACK_FS, uniforms: u });
    if (o.show) o.show.link(ref, 'u_a'); else e.cr.uniform(ref, 'u_a', [1]);
    const cy = o.cy === undefined ? (style === 'line' ? o.h / 2 : 22) : o.cy;
    const vy = o.vy === undefined ? (style === 'line' ? o.h / 2 : Math.round((o.h + 22) / 2)) : o.vy;
    const cells = it.map((t, i) => {
        const x0 = o.x + (o.col ? 0 : i * pitch), y0 = o.y + (o.col ? i * pitch : 0), col = pal[t.color || 'white'];
        const cap = at(e, o.capFont || 'cap', x0 + pad, y0 + cy, o.w - 2 * pad, { align: 'left', color: col.concat(1), text: t.cap || '', spacing: 2, max: 12, z: z + 10 });
        const lab = style === 'center' ? at(e, t.font || o.font, x0 + o.w / 2, y0 + vy - (t.bar ? 7 : 0), o.w - 8, { color: pal.white.concat(1), max: 10, z: z + 10, dash: bare(t.what) })
            : at(e, t.font || o.font, x0 + o.w - pad, y0 + vy, o.w - 2 * pad, { align: 'right', color: pal.white.concat(1), max: 10, z: z + 10, dash: bare(t.what) });
        let ch = null;
        if (t.bar) { ch = e.channel(0); bar(e, { x: x0 + pad, y: y0 + o.h - 15, w: o.w - 2 * pad, h: 6, val: ch, accent: col, z: z + 2, show: o.show }); }
        return { t: t, cap: cap, lab: lab, ch: ch, warn: null };
    });
    let tick = 0;
    return function (s, r, d) {
        cells.forEach((c) => { if (c.ch) c.ch.to(lacks(c.t.what, s, d) ? 0 : BARS[c.t.what](s, r, d), 120); });
        if (tick++ % 2) return;
        cells.forEach((c) => {
            c.lab.set(print(c.t.what, s, r, d));
            if (c.t.capWhat) c.cap.set(print(c.t.capWhat, s, r, d));
            const w = WARN[c.t.what] && !lacks(c.t.what, s, d) ? WARN[c.t.what](s, r, d) : null;
            if (w !== c.warn) { c.warn = w; c.lab.color((w || pal.white).concat(1)); }
        });
    };
}

/** Part of a theme's baked tiles drawn alone: crop { x, y, w, h } on the panel, out of the picture `name` (art every
 *  level shares, which is never released). The tiles outside the crop are simply not there. */
function strataCrop(e, name, crop, pal, show, z) {
    const p = e.art.pictures[name];
    const fs = tilesFS(pal, 0).replace('uniform float u_a;', 'uniform float u_a;\nuniform vec4 u_uv;').replace('texture2D(u_tex,v_uv)', 'texture2D(u_tex,u_uv.xy+v_uv*u_uv.zw)');
    const ref = e.effect({ x: crop.x, y: crop.y, w: crop.w, h: crop.h, z: z || 1, fs: fs, uniforms: { u_uv: [(crop.x - p.x) / p.w, (crop.y - p.y) / p.h, crop.w / p.w, crop.h / p.h] } });
    e.cr.bind(ref, 'u_tex', e.picture(name));
    if (show) show.link(ref, 'u_a'); else e.cr.uniform(ref, 'u_a', [1]);
    return ref;
}

/** A theme's two layouts: the usual one, and the one that makes room for BMW's map. Each is a pair of levels():
 *  [what must never be missing (speed, gear, revs), the rest]. Returns set(level, map). The first of the pair changes
 *  at once; the rest of the layout coming in waits until the one going out has been taken down (levels() drops a
 *  part 300 ms after it is left), so the two are never both held: the layer and value counts stay those of one. */
function meridianLayouts(usual, withMap) {
    let cur = null, at = 0;
    return function (level, map) {
        const now = Date.now(), on = !!map;
        if (on !== cur) { at = cur === null ? 0 : now + 340; cur = on; (on ? usual : withMap).forEach((l) => l.set(9)); }
        const lay = on ? withMap : usual;
        lay[0].set(level);
        if (now >= at) lay[1].set(level);
    };
}

/* ---- Livery, Pitwall and Apex with BMW's map up: their middle is a window, so what lay there is drawn again at the
 * sides. Nothing new is baked: the shared tile art is shown in parts, where it was baked or moved (liveryCrop), its
 * soft light likewise (liveryGlowAt), and a level's readings sit in panes a small shader draws (liveryPanes). ---- */

/** Part of a theme's shared tile art (<id>_t012), pixel for pixel: src {x, y, w, h} on the panel as it was baked,
 *  drawn at to {x, y} (left out: where it was baked). o.hole {x, y, w, h} (on the panel, as baked) is left out of it.
 *  show: the channel of its alpha. The art is already in the display's memory (k.tiles holds it), so this costs a layer. */
function liveryCrop(e, id, src, to, show, o) {
    o = o || {};
    const name = id + '_t012', p = e.art.pictures[name], light = e.art.pictures[id + '_glow'], h = o.hole;
    const fs = tilesFS(o.pal || RACE, light ? 0.86 : 0)
        .replace('uniform float u_a;', 'uniform float u_a;\nuniform vec4 u_uv;\nuniform vec4 u_hole;')
        .replace('texture2D(u_tex,v_uv)', 'texture2D(u_tex,u_uv.xy+v_uv*u_uv.zw)')
        .replace('gl_FragColor=vec4(dither(rgb),a*u_a);', 'vec2 hp=v_uv*u_size;gl_FragColor=vec4(dither(rgb),a*u_a*(1.0-step(u_hole.x,hp.x)*step(hp.x,u_hole.z)*step(u_hole.y,hp.y)*step(hp.y,u_hole.w)));');
    const ref = e.effect({ x: to ? to.x : src.x, y: to ? to.y : src.y, w: src.w, h: src.h, z: o.z || (light ? 2 : 1), fs: fs,
        uniforms: { u_uv: [(src.x - p.x) / p.w, (src.y - p.y) / p.h, src.w / p.w, src.h / p.h],
            u_hole: h ? [h.x - src.x, h.y - src.y, h.x - src.x + h.w, h.y - src.y + h.h] : [1e5, 1e5, -1, -1] } });
    e.cr.bind(ref, 'u_tex', e.picture(name));
    show.link(ref, 'u_a');
    return ref;
}

/** A row of a theme's baked soft light (k.glow), all of it or the part o.clip {x, y, w, h} (on the panel, as baked),
 *  moved by o.dx, o.dy. o: col (a colour or a channel), show (the channel of its strength), a, z; fade [left, top,
 *  right, bottom]: over how many px the light dies away toward each edge of the part, so a cut through it does not show. */
function liveryGlowAt(e, name, row, o) {
    o = o || {};
    const r = e.art.pictures[name].rows[row], c = o.clip || r, f = o.fade;
    const uv = [r.uv[0] + (c.x - r.x) / r.w * r.uv[2], r.uv[1] + (c.y - r.y) / r.h * r.uv[3], c.w / r.w * r.uv[2], c.h / r.h * r.uv[3]];
    const fs = !f ? GLOW_FS : GLOW_FS.replace('uniform float u_a;', 'uniform float u_a;\nuniform vec4 u_fade;')
        .replace('*u_col*u_a;', '*u_col*u_a;\n  vec2 fp=v_uv*u_size,fq=u_size-fp;c*=clamp(fp.x/u_fade.x,0.0,1.0)*clamp(fp.y/u_fade.y,0.0,1.0)*clamp(fq.x/u_fade.z,0.0,1.0)*clamp(fq.y/u_fade.w,0.0,1.0);');
    const uni = { u_uv: uv, u_a: o.a === undefined ? 1 : o.a };
    if (f) uni.u_fade = f.map((x) => Math.max(x, 0.001));
    const ref = e.effect({ x: c.x + (o.dx || 0), y: c.y + (o.dy || 0), w: c.w, h: c.h, z: o.z || 1, fs: fs, blend: 'add', uniforms: uni });
    e.cr.bind(ref, 'u_tex', e.picture(name));
    if (o.col && o.col.link) o.col.link(ref, 'u_col'); else e.cr.uniform(ref, 'u_col', o.col || [1, 1, 1]);
    if (o.show) o.show.link(ref, 'u_a');
    return ref;
}

/* A grid of panes in one layer; each pane's colour is written into the shader. The layer is the grid and 14 px round it.
 *   head     Livery: dark glass under a solid header in the pane's colour, a line and a halo round it
 *   line     Pitwall: dark glass in a lit line with a halo
 *   rule     Apex: nothing but a short rule under where the caption goes (u_grid.w down the pane)
 *   bracket  Apex: the four corners of the pane */
const LIVERY_PANE = {
    head: ['  over(col,0.30*exp(-max(d,0.0)/4.5));',
        '  vec3 body=mix(mix(vec3(0.062,0.068,0.082),vec3(0.020,0.022,0.028),v),col,step(q.y,u_grid.w));',
        '  over(body,cov(d)*0.94);',
        '  over(col,cov(abs(d+1.0)-1.0));'],
    line: ['  over(col,0.34*exp(-max(d,0.0)/5.0));',
        '  over(mix(vec3(0.075,0.082,0.098),vec3(0.018,0.020,0.026),smoothstep(0.0,0.8,v))+col*0.03*(1.0-v),cov(d)*0.90);',
        '  over(mix(col,vec3(1.0),0.25),cov(abs(d+1.0)-0.9));'],
    rule: ['  over(col,0.85*cov(max(abs(q.x-0.5*sz.x)-22.0,abs(q.y-u_grid.w)-1.0)));'],
    bracket: ['  vec2 ed=min(q,sz-q);float lo=min(ed.x,ed.y),hi=max(ed.x,ed.y);',
        '  over(col,step(0.0,lo)*step(lo,2.0)*step(hi,36.0));'],
};
function liveryPanesFS(style, cols) {
    let pick = v3(cols[cols.length - 1]);
    for (let i = cols.length - 2; i >= 0; i--) pick = 'i<' + (i + 0.5).toFixed(1) + '?' + v3(cols[i]) + ':(' + pick + ')';
    return COMMON + [
        'uniform vec4 u_grid;',        // columns, rows, the gap between two panes, the header's height
        'uniform float u_show;',
        'const float M=14.0,RAD=7.0;',
        'void main(){',
        '  vec2 p=v_uv*u_size-M;',
        '  vec2 pitch=(u_size-2.0*M+u_grid.z)/u_grid.xy,sz=pitch-u_grid.z;',
        '  vec2 id=clamp(floor((p+0.5*u_grid.z)/pitch),vec2(0.0),u_grid.xy-1.0);',
        '  vec2 q=p-id*pitch;',
        '  float i=id.y*u_grid.x+id.x;',
        '  vec3 col=' + pick + ';',
        '  vec2 dd=abs(q-0.5*sz)-0.5*sz+RAD;',
        '  float d=length(max(dd,0.0))+min(max(dd.x,dd.y),0.0)-RAD,v=clamp(q.y/sz.y,0.0,1.0);',
        '  acc=vec4(0.0);',
    ].concat(LIVERY_PANE[style], ['  emit();', '  gl_FragColor.a*=u_show;', '}']).join('\n');
}
/** The panes of a grid, row by row: box {x, y, w, h}, cols, rows, gap -> [{x, y, w, h}]. */
function liveryGrid(box, cols, rows, gap) {
    const out = [], w = (box.w + gap) / cols - gap, h = (box.h + gap) / rows - gap;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) out.push({ x: box.x + i * (w + gap), y: box.y + j * (h + gap), w: w, h: h });
    return out;
}
/** Draws a grid of panes over box {x, y, w, h}: o style ('head', 'line', 'rule', 'bracket'), cols, rows, gap, head (the
 *  header's height), colors (one [r, g, b] a pane, row by row), show (a channel), z. One layer. */
function liveryPanes(e, box, o) {
    const M = 14, n = o.cols * o.rows, colors = [];
    for (let i = 0; i < n; i++) colors.push(o.colors[Math.min(i, o.colors.length - 1)]);
    const ref = e.effect({ x: box.x - M, y: box.y - M, w: box.w + 2 * M, h: box.h + 2 * M, z: o.z || 2, fs: liveryPanesFS(o.style || 'line', colors),
        uniforms: { u_grid: [o.cols, o.rows, o.gap || 0, o.head || 0] } });
    o.show.link(ref, 'u_show');
    return ref;
}

/** Readings as labels, printed and coloured as k.tiles does it. A cell: what, font, x, y, w, align, color, max, sp (the
 *  value); cap ('TEXT', or '@what' for a caption that is itself printed, as '@sprint_t'), capX, capY, capW, capAlign,
 *  capColor; bar {x, y, w, h, color}. show: the channel the bars fade by. Returns update(s, r, d). */
function liveryReads(e, cells, show, o) {
    o = o || {};
    const pal = o.pal || RACE, z = o.z || 12, labs = [], bars = [];
    cells.forEach((c) => {
        if (c.cap !== undefined) {
            const live = c.cap.charAt(0) === '@', col = pal[c.capColor || 'dim'];
            const lab = at(e, 'cap', c.capX, c.capY, c.capW || 200, { align: c.capAlign || 'center', color: col.concat(1), max: 12, spacing: 2, z: z, text: live ? '' : c.cap });
            if (live) labs.push({ what: c.cap.slice(1), col: col, warn: null, lab: lab });
        }
        if (c.what) {
            const col = pal[c.color || 'white'];
            labs.push({ what: c.what, col: col, warn: null,
                lab: at(e, c.font, c.x, c.y, c.w, { align: c.align || 'center', color: col.concat(1), max: c.max || 10, spacing: c.sp || 0, z: z, dash: bare(c.what) }) });
        }
        if (c.bar) {
            const ch = e.channel(0), col = e.channel(pal[c.bar.color]);
            bar(e, { x: c.bar.x, y: c.bar.y, w: c.bar.w, h: c.bar.h, val: ch, accent: col, z: o.barZ || 4, show: show });
            bars.push({ what: c.bar.what || c.what, ch: ch, col: col, base: pal[c.bar.color] });
        }
    });
    let tick = 0;
    return function (s, r, d) {
        bars.forEach((B) => {
            const miss = lacks(B.what, s, d);
            B.ch.to(miss ? 0 : BARS[B.what](s, r, d), 120);
            if (WARN[B.what]) B.col.to((!miss && WARN[B.what](s, r, d)) || B.base, 200);
        });
        if (tick++ % 2) return;
        labs.forEach((L) => {
            L.lab.set(print(L.what, s, r, d));
            const w = WARN[L.what] && !lacks(L.what, s, d) ? WARN[L.what](s, r, d) : null;
            if (w !== L.warn) { L.warn = w; L.lab.color((w || L.col).concat(1)); }
        });
    };
}
/** The cells (for liveryReads) of the readings a theme's shared art carries: pick { what: {dx, dy} } says which, and
 *  how far each has moved from where it was baked. A reading's bar comes with it. */
function liveryKeep(e, id, pick) {
    const t = e.art.tiles[id], out = [];
    t.labels.filter((L) => L.m === '012' && pick[L.what]).forEach((L) => {
        const m = pick[L.what], c = { what: L.what, font: L.font, x: L.x + (m.dx || 0), y: L.y + (m.dy || 0), w: L.w, align: L.align, color: L.color, max: L.max, sp: L.sp };
        t.bars.filter((B) => B.m === '012' && B.what === L.what).forEach((B) => { c.bar = { x: B.x + (m.dx || 0), y: B.y + (m.dy || 0), w: B.w, h: B.h, color: B.color }; });
        out.push(c);
    });
    return out;
}

/** Pitwall's traces (k.scope) with a view that can be made again elsewhere: the history is kept here, and
 *  view({x, y, w, h, z}, show) draws it there, fading by the channel show. Returns { on, push, view }. */
function pitwallScope(e, o) {
    const N = 256, pic = e.live(N, 1), buf = Buffer.alloc(N * 4), shift = e.channel(0), on = e.channel(o.on || [1, 0, 0, 0]);
    const fs = SCOPE_FS.replace('uniform vec2 u_a;', 'uniform vec2 u_a;\nuniform float u_show;').replace('acc.a*edge*u_a.x', 'acc.a*edge*u_a.x*u_show');
    const byte = (x) => Math.round(clamp01(x) * 255);
    return { on: on,
        push: function (a, b, c, d) {
            buf.copy(buf, 0, 4);
            buf[N * 4 - 4] = byte(a); buf[N * 4 - 3] = byte(b); buf[N * 4 - 2] = byte(c); buf[N * 4 - 1] = byte(d);
            pic.put(buf);
            shift.run(0, 1, o.every || 100);
        },
        view: function (r, show) {
            const ref = e.effect({ x: r.x, y: r.y, w: r.w, h: r.h, z: r.z || 3, fs: fs, uniforms: { u_a: [1, o.glow || 0] } });
            e.cr.bind(ref, 'u_tex', pic.ref);
            shift.link(ref, 'u_shift'); on.link(ref, 'u_on');
            if (o.c1.link) o.c1.link(ref, 'u_c1'); else e.cr.uniform(ref, 'u_c1', o.c1);
            show.link(ref, 'u_show');
            return ref;
        } };
}

/* ---- M Sport, Paddock and Circuit with BMW's map up: a level's baked sheet drawn in pieces ----
 * A piece is a rectangle of a sheet, a texel a pixel, drawn where it was baked or somewhere else. It can be made
 * narrower or lower (u_cut: from a seam on, the sheet is read further along, so a tile keeps both its ends), and two
 * small rectangles of it can be read from a little way off (u_p1, u_p2, u_ps: a baked title painted out with the
 * tile's own body, for a tile that shows something else). One texture read a pixel, as the whole sheet's shader. */
const MPERF_AT = [
    'uniform vec4 u_src;',         // the piece's corner in the sheet, the sheet's size (px)
    'uniform vec4 u_cut;',         // seam x and the px left out from there on; the same for y
    'uniform vec4 u_p1;',          // x0, y0, x1, y1 in the piece
    'uniform vec4 u_p2;',
    'uniform vec2 u_ps;',
    'float mperfIn(vec4 r,vec2 p){return step(r.x,p.x)*step(p.x,r.z)*step(r.y,p.y)*step(p.y,r.w);}',
    'vec2 mperfAt(){',
    '  vec2 p=v_uv*u_size;',
    '  vec2 q=p+u_ps*min(mperfIn(u_p1,p)+mperfIn(u_p2,p),1.0);',
    '  return (u_src.xy+q+step(u_cut.xz,p)*u_cut.yw)/u_src.zw;',
    '}',
    '',
].join('\n');
function mperfPieceFS(pal, glass) {
    const whole = tilesFS(pal, glass), read = 'texture2D(u_tex,v_uv)';
    if (!glass || whole.split(read).length !== 2 || whole.split('void main(){').length !== 2) throw new Error('mperfPieceFS: the tiles\' shader is not as it was');
    return whole.replace('void main(){', MPERF_AT + 'void main(){').replace(read, 'texture2D(u_tex,mperfAt())');
}
/* The baked glow under a piece: kit GLOW_FS, read through the same seams, and fading out over its last 10 px so a
 * piece's light has no edge where the rest of the level's is left out. */
const MPERF_GLOW_FS = COMMON + [
    'uniform sampler2D u_tex;',
    'uniform vec4 u_uv;',          // the glow's row in its picture
    'uniform vec3 u_col;',
    'uniform float u_a;',
    'uniform vec4 u_src;',         // this layer's corner in the row, the row's size (panel px)
    'uniform vec4 u_cut;',
    'void main(){',
    '  vec2 p=v_uv*u_size;',
    '  vec2 ed=min(p,u_size-p);',
    '  vec3 c=texture2D(u_tex,u_uv.xy+(u_src.xy+p+step(u_cut.xz,p)*u_cut.yw)/u_src.zw*u_uv.zw).rgb*u_col*u_a*clamp(min(ed.x,ed.y)*0.1,0.0,1.0);',
    '  gl_FragColor=vec4(c+(dither(c)-c)*clamp(dot(c,vec3(80.0)),0.0,1.0),1.0);',
    '}',
].join('\n');
function mperfGlow(e, name, row, c, to, cuts, show, z) {
    const r = e.art.pictures[name].rows[row], g = c.glow === undefined ? 10 : c.glow, m = g.length ? g : [g, g, g, g];   // margins: left, top, right, bottom
    const x0 = Math.max(r.x, c.x - m[0]), y0 = Math.max(r.y, c.y - m[1]), x1 = Math.min(r.x + r.w, c.x + c.w + m[2]), y1 = Math.min(r.y + r.h, c.y + c.h + m[3]);
    const ref = e.effect({ x: to[0] - (c.x - x0), y: to[1] - (c.y - y0), w: x1 - x0 - cuts[1], h: y1 - y0 - cuts[3], z: z, fs: MPERF_GLOW_FS, blend: 'add',
        uniforms: { u_uv: r.uv, u_col: [1, 1, 1], u_src: [x0 - r.x, y0 - r.y, r.w, r.h], u_cut: [cuts[0] + c.x - x0, cuts[1], cuts[2] + c.y - y0, cuts[3]] } });
    e.cr.bind(ref, 'u_tex', e.picture(name));
    show.link(ref, 'u_a');
    return ref;
}
/** Has channel ch follow a level part's fade: it goes to v as the part comes and to 0 as it leaves (a part's `show`
 *  is 0..1; this is for what wants another strength, or is not a layer of the part). fn(on), if given, is told too. */
function mperfFollow(show, ch, v, fn) {
    const to = show.to;
    show.to = function (x, ms) { const on = [].concat(x)[0] > 0; if (ch) ch.to(on ? v : 0, ms); if (fn) fn(on, ms); return to.call(show, x, ms); };
}
/** k.tiles for a theme that makes room for BMW's map. lv has six levels: 0..2 as ever, and 3..5 the same three with
 *  the map up. o.map says what each of the theme's sheets (by its mask: '0', '1', '2', '012') does then:
 *    'keep'  it stays as it is (nothing of it lies under the window, or all of what does)
 *    'drop'  it goes
 *    a plan  it is drawn anew, from pieces of the same sheet:
 *      pieces  [{ x, y, w, h: a rectangle of the panel as the sheet was baked; to [x, y]: where it is drawn (left out:
 *                 in place); cut [seam x, px], cutY [seam y, px]: made narrower, lower (baked positions); paint
 *                 [[x0, y0, x1, y1], ..]: at most two baked titles to paint out (baked positions, left of and above
 *                 any seam), read from `by` [dx, dy] away; glow: the margin its baked glow is drawn with, false: none }]
 *      glow    'all': the level's whole glow as it is, instead of one for each piece
 *      labels  [ 'fuel' (as baked) | { like: 'oil', dx, dy, and anything to change } | { what or text, font, x, y, w,
 *                align, color, max, sp } ]
 *      bars    [ 'fuel' | { like, dx, dy, w } | { what, x, y, w, h, color } ]
 *      rest    true: every baked label and bar not named, but for those in drop [what, ..], as well
 *  A part's labels go out the moment it leaves, so two layouts' numbers never lie over each other while one fades. */
function mperfTiles(e, id, lv, pal, o) {
    o = o || {};
    const light = e.art.pictures[id + '_glow'];
    const t = e.art.tiles[id], G = light ? o.glass || 0.86 : 0, fsrc = tilesFS(pal, G), z = o.z || (light ? 2 : 1);
    const plans = o.map || {}, piece = mperfPieceFS(pal, G);
    const up = (mask) => mask.split('').map((c) => String(+c + 3)).join('');
    const masks = {};
    Object.keys(e.art.pictures).forEach((n) => { const p = e.art.pictures[n]; if (p.tiles === id) masks[p.mask] = n; });
    if (light) e.picture(id + '_glow');
    const users = {};
    // a single level's own sheet is sent when a part that draws it comes and released when the last such has gone (k.tiles)
    const hold = (mask, show) => {
        if (mask.length !== 1) return;
        users[mask] = (users[mask] || 0) + 1;
        show.free = function () { if (--users[mask] === 0) e.release(masks[mask]); };
    };
    function fill(show, Ls, Bs) {
        const labs = Ls.map((L) => ({ what: L.what, col: pal[L.color], warn: null,
            lab: at(e, L.font, L.x, L.y, L.w, { align: L.align, color: pal[L.color].concat(1), max: L.max || 10, spacing: L.sp || 0, z: z + 10, dash: L.what ? bare(L.what) : 0, text: L.text || '' }) }));
        const bars = Bs.map((B) => {
            const ch = e.channel(0), col = e.channel(pal[B.color]);
            bar(e, { x: B.x, y: B.y, w: B.w, h: B.h, val: ch, accent: col, z: z + 2, show: show });
            return { what: B.what, ch: ch, col: col, base: pal[B.color] };
        });
        mperfFollow(show, null, 0, (on) => { if (!on) labs.forEach((L) => L.lab.color((L.warn || L.col).concat(0))); });
        let tick = 0;
        return function (s, r, d) {
            bars.forEach((B) => {
                const miss = lacks(B.what, s, d);
                B.ch.to(miss ? 0 : BARS[B.what](s, r, d), 120);
                if (WARN[B.what]) B.col.to((!miss && WARN[B.what](s, r, d)) || B.base, 200);
            });
            if (tick++ % 2) return;
            labs.forEach((L) => {
                if (!L.what) return;
                L.lab.set(print(L.what, s, r, d));
                const w = WARN[L.what] && !lacks(L.what, s, d) ? WARN[L.what](s, r, d) : null;
                if (w !== L.warn) { L.warn = w; L.lab.color((w || L.col).concat(1)); }
            });
        };
    }
    function planned(list, mask, plan, key) {
        const out = [], named = {};
        (plan[key] || []).forEach((d) => {
            if (typeof d === 'string') d = { like: d };
            if (!d.like) { out.push(d); return; }
            const b = list.filter((x) => x.m === mask && x.what === d.like)[0];
            if (!b) throw new Error(id + ': level ' + mask + ' has no baked "' + d.like + '" in its ' + key);
            const c = Object.assign({}, b, d);
            c.x = d.x === undefined ? b.x + (d.dx || 0) : d.x; c.y = d.y === undefined ? b.y + (d.dy || 0) : d.y;
            named[d.like] = 1; out.push(c);
        });
        if (plan.rest) list.filter((x) => x.m === mask && !named[x.what] && (plan.drop || []).indexOf(x.what) < 0).forEach((x) => out.push(x));
        return out;
    }
    Object.keys(masks).forEach((mask) => {
        const plan = plans[mask], name = masks[mask], zz = mask.length > 2 ? z : z + 1, lit = light && light.rows[mask];
        if (mask.length !== 1) e.picture(name);
        lv.part(plan === 'keep' ? mask + up(mask) : mask, (show) => {
            const p = e.art.pictures[name];
            hold(mask, show);
            if (lit) glow(e, id + '_glow', { row: mask, show: show, z: z - 1 });
            const ref = e.effect({ x: p.x, y: p.y, w: p.w, h: p.h, z: zz, fs: fsrc });
            e.cr.bind(ref, 'u_tex', e.picture(name));
            show.link(ref, 'u_a');
            return fill(show, t.labels.filter((L) => L.m === mask), t.bars.filter((B) => B.m === mask));
        });
        if (!plan || typeof plan === 'string') return;
        lv.part(up(mask), (show) => {
            const p = e.art.pictures[name];
            hold(mask, show);
            if (lit && plan.glow === 'all') glow(e, id + '_glow', { row: mask, show: show, z: z - 1 });
            plan.pieces.forEach((c) => {
                const to = c.to || [c.x, c.y], cx = c.cut || [1e5, 0], cy = c.cutY || [1e5, 0], cuts = [cx[0] - c.x, cx[1], cy[0] - c.y, cy[1]];
                const pt = (c.paint || []).map((r) => [r[0] - c.x, r[1] - c.y, r[2] - c.x, r[3] - c.y]);
                if (lit && plan.glow !== 'all' && c.glow !== false) mperfGlow(e, id + '_glow', mask, c, to, cuts, show, z - 1);
                const ref = e.effect({ x: to[0], y: to[1], w: c.w - cx[1], h: c.h - cy[1], z: zz, fs: piece,
                    uniforms: { u_src: [c.x - p.x, c.y - p.y, p.w, p.h], u_cut: cuts, u_p1: pt[0] || [-9, -9, -9, -9], u_p2: pt[1] || [-9, -9, -9, -9], u_ps: c.by || [0, 24] } });
                e.cr.bind(ref, 'u_tex', e.picture(name));
                show.link(ref, 'u_a');
            });
            return fill(show, planned(t.labels, mask, plan, 'labels'), planned(t.bars, mask, plan, 'bars'));
        });
    });
}

module.exports = { COMMON: COMMON, MODES: MODES, WHITE: WHITE, DIM: DIM, FAINT: FAINT, clamp01: clamp01, rad: rad,
    RACE: RACE, RACE_MODES: RACE_MODES, HOT: HOT, AMBER: AMBER, RED: RED, GREEN: GREEN, levelOf: levelOf, derive: derive, levels: levels, tiles: tiles, band: band, revPoints: revPoints, revBand: revBand, lamps: lamps, scope: scope,
    revs: revs, sweep: sweep, glow: glow, decor: decor, pulse: pulse, blink: blink,
    ground: ground, plate: plate, tint: tint, ink: ink, arc: arc, needle: needle, bar: bar, dots: dots, card: card, at: at, reads: reads, modes: modes,
    liveryCrop: liveryCrop, liveryGlowAt: liveryGlowAt, liveryGrid: liveryGrid, liveryPanes: liveryPanes, liveryReads: liveryReads, liveryKeep: liveryKeep, pitwallScope: pitwallScope,
    has: has, lacks: lacks, print: print, windowFrame: windowFrame,
    mperfTiles: mperfTiles, mperfFollow: mperfFollow,
    meridianChips: meridianChips, meridianLayouts: meridianLayouts, strataCrop: strataCrop };
