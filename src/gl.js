// The weather layer: draws byte grids on the graphics card, re-projected onto the map.
import { modelUV, radarUV, lonOf, latOf } from "./geo.js";
import { lut } from "./colour.js";
import { TYPES } from "./encode.js";
const band = (v) => `${(v - 0.04).toFixed(3)},${(v + 0.04).toFixed(3)}`; // short blend from one kind to the next
const M = 40; // mesh squares across the view
const VS = `#version 300 es
in vec2 p; in vec4 uv; in vec2 g; out vec2 vm; out vec2 vr; out vec2 vg;
void main(){ vm=uv.xy; vr=uv.zw; vg=g; gl_Position=vec4(p,0.,1.); }`;
const HEAD = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vm; in vec2 vr; in vec2 vg; out vec4 o; uniform float fade;
float edge(vec2 u){ vec2 d=min(u,1.-u); return smoothstep(0.,.035,min(d.x,d.y)); }`;
const RAIN = HEAD + `
uniform sampler2D ra,rb,rf,rg,ma,mb,mf,ta,tb; uniform vec2 rs,ms,ns; uniform float rm,rk,rw,mm,tm; uniform bool useR,useM,useT,rFlow,mFlow,ahead;
// Smooth (B-spline) sampling so 1 km pixels do not show as squares when zoomed in.
float cub(sampler2D t, vec2 u, vec2 s){
  vec2 c=u*s-.5, f=fract(c); c-=f; vec2 f2=f*f,f3=f2*f;
  vec2 w0=(1.-3.*f+3.*f2-f3)/6., w1=(4.-6.*f2+3.*f3)/6., w3=f3/6., w2=1.-w0-w1-w3;
  vec2 a=w0+w1,b=w2+w3, h0=(c-.5+w1/a)/s, h1=(c+1.5+w3/b)/s;
  return (texture(t,h0).r*a.x*a.y+texture(t,vec2(h1.x,h0.y)).r*b.x*a.y+texture(t,vec2(h0.x,h1.y)).r*a.x*b.y+texture(t,h1).r*b.x*b.y);
}
vec3 ramp(float r){ // mm/h
  float l=log(max(r,.05))/2.302585;
  vec3 c=mix(vec3(.16,.36,.72),vec3(.13,.55,.98),smoothstep(-1.,0.,l));
  c=mix(c,vec3(.36,.86,1.),smoothstep(0.,.65,l)); c=mix(c,vec3(1.,.9,.35),smoothstep(.75,1.1,l));
  c=mix(c,vec3(1.,.42,.1),smoothstep(1.15,1.45,l)); return mix(c,vec3(.8,.06,.12),smoothstep(1.5,1.8,l)); }
void main(){
  float v=0., inR=0.;
  if(useR){
    float cov=smoothstep(.15,.85,texture(ra,vr).r*255.);
    inR=cov*step(0.,vr.x)*step(vr.x,1.)*step(0.,vr.y)*step(vr.y,1.)*rw;
    if(inR>0.) inR*=texture(rg,vr).r;
    if(inR>0.){
      vec2 d=rFlow?texture(rf,vr).rg/rs:vec2(0.);
      if(ahead) v=cub(ra,vr-d*rk,rs)*(1.-.05*rk);
      else v=mix(cub(ra,vr-d*rm,rs),cub(rb,vr+d*(1.-rm),rs),rm);
    }
  }
  float e=edge(vm), mv=0.;
  if(useM&&inR<1.&&e>0.){ vec2 d=mFlow?texture(mf,vm).rg/ms:vec2(0.); mv=mix(cub(ma,vm-d*mm,ms),cub(mb,vm+d*(1.-mm),ns),mm); }
  // Each source keeps its own clean edge at 0.1 mm/h, one screen pixel wide; only their opacity is blended.
  vec2 tt=(vec2(v,mv)*255.-2.)/253., w=max(fwidth(tt),vec2(.006)), k=vec2(inR,(1.-inR)*e)*smoothstep(vec2(.091)-w,vec2(.091)+w,tt);
  float cover=k.x+k.y; if(cover<=.002){o=vec4(0.);return;}
  float t=dot(tt,k)/cover, r=.05*exp(t*7.6009), a=cover*mix(.8,.95,smoothstep(.09,.4,t));
  vec3 c=ramp(r);
  if(useT&&e>0.){
    float s=(mix(texture(ta,vm).r,texture(tb,vm).r,tm)*255.-1.)/254., q=smoothstep(-1.,1.,log(max(r,.05))/2.302585);
    vec3 sl=mix(vec3(.05,.48,.27),vec3(.4,1.,.55),q), ws=mix(vec3(.42,.2,.78),vec3(.8,.64,1.),q), sn=mix(vec3(.86,.2,.62),vec3(1.,.84,.95),q);
    c=mix(c,sl,smoothstep(${band(TYPES.sleet)},s)); c=mix(c,ws,smoothstep(${band(TYPES.wetSnow)},s)); c=mix(c,sn,smoothstep(${band(TYPES.snow)},s));
  }
  a*=fade; o=vec4(c*a,a);
}`;
const FIELD = HEAD + `
uniform sampler2D ma,mb,va,vb,lt; uniform float mm; uniform bool fog; uniform bool globe;
void main(){
  vec2 u=globe?vg:vm; float e=globe?1.:edge(vm); if(e<=0.){o=vec4(0.);return;}
  float v=mix(texture(ma,u).r,texture(mb,u).r,mm);
  vec4 c=texture(lt,vec2((v*255.+.5)/256.,.5)); c.a*=smoothstep(.2,.9,v*255.);
  if(fog){ float k=(mix(texture(va,u).r,texture(vb,u).r,mm)*255.-1.)/10.; float f=1.-smoothstep(.6,2.,k); c=mix(c,vec4(.98,.78,.42,.9),f); }
  float a=c.a*e*fade; o=vec4(c.rgb*a,a);
}`;
export class WeatherLayer {
  constructor() { this.id = "weather"; this.type = "custom"; this.renderingMode = "2d"; this.scene = null; this.tex = new WeakMap(); this.fade = 1; }
  onAdd(map, gl) {
    this.map = map; this.gl = gl;
    const mk = (fs) => {
      const p = gl.createProgram();
      for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); }
      ["p", "uv", "g"].forEach((n, i) => gl.bindAttribLocation(p, i, n)); gl.linkProgram(p);
      const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
      return { p, u };
    };
    this.rain = mk(RAIN); this.field = mk(FIELD);
    this.vao = gl.createVertexArray(); this.vb = gl.createBuffer(); this.ib = gl.createBuffer(); this.v = new Float32Array((M + 1) ** 2 * 8);
    const idx = new Uint16Array(M * M * 6); let k = 0;
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) { const a = y * (M + 1) + x; idx.set([a, a + 1, a + M + 1, a + 1, a + M + 2, a + M + 1], k); k += 6; }
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vb); gl.bufferData(gl.ARRAY_BUFFER, this.v.byteLength, gl.DYNAMIC_DRAW);
    for (const [i, n, o] of [[0, 2, 0], [1, 4, 8], [2, 2, 24]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 32, o); }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); gl.bindVertexArray(null);
    this.luts = Object.fromEntries(["gust", "temp", "cloud", "prob", "cover"].map((n) => [n, this.make(gl.RGBA8, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, lut(n))]));
  }
  make(int, w, h, fmt, type, data) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    // The map library leaves its own upload settings behind; these grids need the defaults.
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, int, w, h, 0, fmt, type, data);
    for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b);
    return t;
  }
  of(g) { let t = this.tex.get(g); if (!t) { const gl = this.gl; t = g.data instanceof Float32Array ? this.make(gl.RG16F, g.w, g.h, gl.RG, gl.FLOAT, g.data) : this.make(gl.R8, g.w, g.h, gl.RED, gl.UNSIGNED_BYTE, g.data); this.tex.set(g, t); } return t; }
  free(list) { for (const g of list) { const t = this.tex.get(g); if (t) { this.gl.deleteTexture(t); this.tex.delete(g); } } }
  mesh(b) { // work out where each corner of the mesh falls on each grid
    const v = this.v; let k = 0;
    for (let j = 0; j <= M; j++) { const lat = latOf(b.y0 + ((b.y1 - b.y0) * j) / M); for (let i = 0; i <= M; i++) {
      const lon = lonOf(b.x0 + ((b.x1 - b.x0) * i) / M), m = modelUV(lon, lat), r = Math.abs(lon + 2) < 25 ? radarUV(lon, lat) : [-1, -1];
      v[k++] = (2 * i) / M - 1; v[k++] = 1 - (2 * j) / M; v[k++] = m[0]; v[k++] = m[1]; v[k++] = r[0]; v[k++] = r[1]; v[k++] = (lon + 180.5) / 361; v[k++] = (lat + 90.5) / 181;
    } }
  }
  render() {
    const s = this.scene; if (!s) return;
    const gl = this.gl, { p, u } = s.type === "rain" ? this.rain : this.field; let unit = 0;
    const T = (n, g, raw) => { if (!u[n]) return; gl.activeTexture(gl.TEXTURE0 + unit); const t = raw || this.of(g); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(u[n], unit++); };
    gl.useProgram(p); gl.uniform1f(u.fade, this.fade);
    const blank = (this.blank ??= { data: new Uint8Array(1), w: 1, h: 1 }), still = (this.still ??= { data: new Float32Array(2), w: 1, h: 1 });
    if (s.type === "rain") {
      const r = s.radar, m = s.model, t = s.snow;
      T("ra", r?.a || blank); T("rb", r?.b || blank); T("rf", r?.flow || still); T("rg", r?.a.mask || blank); T("ma", m?.a || blank); T("mb", m?.b || blank); T("mf", s.mflow || still); T("ta", t?.a || blank); T("tb", t?.b || blank);
      gl.uniform2f(u.rs, 1725, 2175); gl.uniform2f(u.ms, m?.a.w || 1, m?.a.h || 1); gl.uniform2f(u.ns, m?.b.w || 1, m?.b.h || 1);
      gl.uniform1f(u.rm, r?.mix || 0); gl.uniform1f(u.rk, r?.k || 0); gl.uniform1f(u.rw, r?.weight ?? 1); gl.uniform1f(u.mm, m?.mix || 0); gl.uniform1f(u.tm, t?.mix || 0);
      for (const [n, b] of [["useR", !!r], ["useM", !!m], ["useT", !!t], ["rFlow", !!r?.flow], ["mFlow", !!s.mflow], ["ahead", !!r?.ahead]]) gl.uniform1i(u[n], b ? 1 : 0);
    } else {
      T("ma", s.f.a); T("mb", s.f.b); T("va", s.vis?.a || blank); T("vb", s.vis?.b || blank); T("lt", null, this.luts[s.lut]);
      gl.uniform1f(u.mm, s.f.mix); gl.uniform1i(u.fog, s.vis ? 1 : 0); gl.uniform1i(u.globe, s.lut === "prob" ? 1 : 0);
    }
    this.mesh(this.bounds());
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.v);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawElements(gl.TRIANGLES, M * M * 6, gl.UNSIGNED_SHORT, 0); gl.bindVertexArray(null);
  }
  bounds() { const c = this.map.getCenter(), z = 512 * 2 ** this.map.getZoom(), e = this.map.getContainer(), w = e.clientWidth / z / 2, h = e.clientHeight / z / 2, x = (c.lng + 180) / 360, y = (1 - Math.log(Math.tan(Math.PI / 4 + (c.lat * Math.PI) / 360)) / Math.PI) / 2; return { x0: x - w, x1: x + w, y0: y - h, y1: y + h }; }
}
