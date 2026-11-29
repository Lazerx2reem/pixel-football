// Rendering pipeline:
//   1. world  -> scene FBO (320x180): pitch layer + instanced, y-sorted sprites
//   2. post   -> lit FBO   (320x180): 2D lights, Bayer dither, 32-colour quantize
//   3. hud    -> lit FBO: palette-exact UI sprites drawn unlit on top
//   4. present-> canvas: integer upscale, letterbox, optional scanlines/vignette
// Everything samples with NEAREST and the camera is always a whole pixel.
//
// Menu screens (career, teams, extras) skip 1-3: beginMenu() points the sprite batch at a
// separate 400x225 menu FBO (cleared to INK), the screen is drawn there unlit with palette
// tints only (palette-exact, like the HUD), and present() upscales that FBO with its own
// integer scale. Menu panels are opaque over the whole view, so no match is drawn behind.
// Which target is presented is decided per frame (beginWorld / beginMenu), so a frame is
// never shown at the wrong size, and switching allocates nothing.

import { VIEW_W, VIEW_H, MENU_W, MENU_H, LIGHTING } from './config.js';
import { PAL_F, PALETTE_SIZE } from './palette.js';
import { program, uniforms, texture, framebuffer } from './gl.js';

export const MAX_LIGHTS = 12;
const FLOATS_PER_SPRITE = 12;

const SPRITE_VS = `#version 300 es
layout(location=0) in vec4 aDst;   // x, y, w, h in target pixels (y down)
layout(location=1) in vec4 aSrc;   // x, y, w, h in texture pixels
layout(location=2) in vec4 aTint;  // rgb multiplier, alpha
uniform vec2 uView;
uniform vec2 uTex;
out vec2 vUv;
out vec4 vTint;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vec2 p = aDst.xy + c * aDst.zw;
  vUv = (aSrc.xy + c * aSrc.zw) / uTex;
  vTint = aTint;
  gl_Position = vec4(p.x / uView.x * 2.0 - 1.0, 1.0 - p.y / uView.y * 2.0, 0.0, 1.0);
}`;

const SPRITE_FS = `#version 300 es
precision mediump float;
uniform sampler2D uAtlas;
in vec2 vUv;
in vec4 vTint;
out vec4 o;
void main() {
  vec4 t = texture(uAtlas, vUv);           // premultiplied
  o = t * vec4(vTint.rgb * vTint.a, vTint.a);
}`;

const FULLSCREEN_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const POST_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform vec3 uPal[${PALETTE_SIZE}];
uniform vec4 uLight[${MAX_LIGHTS}];     // x, y (view px, y down), radius, intensity
uniform vec3 uLightCol[${MAX_LIGHTS}];
uniform int uLightCount;
uniform vec3 uAmbient;
uniform vec2 uCam;                       // whole-pixel camera: anchors dither to the world
uniform float uDither;
in vec2 vUv;
out vec4 o;

const float BAYER[16] = float[16](
   0.0,  8.0,  2.0, 10.0,
  12.0,  4.0, 14.0,  6.0,
   3.0, 11.0,  1.0,  9.0,
  15.0,  7.0, 13.0,  5.0);
const vec3 W = vec3(0.30, 0.50, 0.20);

void main() {
  vec2 px = vec2(gl_FragCoord.x, ${VIEW_H}.0 - gl_FragCoord.y);
  vec3 c = texture(uScene, vUv).rgb;

  // Cheap 2D lighting: ambient + soft radial pools.
  vec3 l = uAmbient;
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= uLightCount) break;
    vec2 d = px - uLight[i].xy;
    float r = uLight[i].z;
    float t = clamp(1.0 - dot(d, d) / (r * r), 0.0, 1.0);
    l += uLightCol[i] * (t * t * uLight[i].w);
  }
  c = min(c * l, vec3(1.0));

  // Nearest and second-nearest palette entries.
  float d1 = 1e9, d2 = 1e9;
  vec3 c1 = vec3(0.0), c2 = vec3(0.0);
  for (int i = 0; i < ${PALETTE_SIZE}; i++) {
    vec3 df = c - uPal[i];
    float dd = dot(df * df, W);
    if (dd < d1) { d2 = d1; c2 = c1; d1 = dd; c1 = uPal[i]; }
    else if (dd < d2) { d2 = dd; c2 = uPal[i]; }
  }
  // Ordered dither between the two, with the Bayer matrix pinned to world pixels
  // so nothing crawls when the camera scrolls.
  vec3 ab = c2 - c1;
  float t = clamp(dot((c - c1) * W, ab) / max(dot(ab * W, ab), 1e-6), 0.0, 1.0) * uDither;
  ivec2 ip = ivec2(floor(px + uCam));
  float th = (BAYER[(ip.x & 3) + (ip.y & 3) * 4] + 0.5) / 16.0;
  o = vec4(t > th ? c2 : c1, 1.0);
}`;

const PRESENT_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uScale;      // integer upscale factor
uniform vec2 uOrigin;      // viewport origin in device pixels
uniform float uFx;         // scanlines + vignette
in vec2 vUv;
out vec4 o;
void main() {
  vec3 c = texture(uTex, vUv).rgb;
  if (uFx > 0.5) {
    if (uScale >= 3.0) {
      float row = mod(gl_FragCoord.y - uOrigin.y, uScale);
      if (row < max(1.0, floor(uScale / 4.0))) c *= 0.80;
    }
    vec2 q = vUv - 0.5;
    c *= 1.0 - dot(q, q) * 0.85;
  }
  o = vec4(c, 1.0);
}`;

export class Renderer {
  constructor(canvas, gl, maxSprites = 4096) {
    this.canvas = canvas;
    this.gl = gl;
    this.max = maxSprites;
    this.data = new Float32Array(maxSprites * FLOATS_PER_SPRITE);
    this.n = 0;
    this.scale = 1;
    this.vx = 0; this.vy = 0;       // letterbox origin in device pixels (match / title view)
    this.menuScale = 1;
    this.mvx = 0; this.mvy = 0;     // the same for the 400x225 menu view
    this.menuMode = false;          // the frame being built is a menu frame (beginMenu)
    this.targetW = VIEW_W;          // size of the target the sprite batch draws into
    this.targetH = VIEW_H;
    this.viewW = VIEW_W;            // the last presented frame: size, scale, letterbox origin
    this.viewH = VIEW_H;
    this.viewScale = 1;
    this.viewX = 0; this.viewY = 0;
    this.fx = true;
    this.lightCount = 0;
    this.lights = new Float32Array(MAX_LIGHTS * 4);
    this.lightCols = new Float32Array(MAX_LIGHTS * 3);
    this.ambient = new Float32Array(LIGHTING.ambient);
    this.dither = LIGHTING.ditherStrength;
    this.camX = 0; this.camY = 0;

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    this.spriteProg = program(gl, SPRITE_VS, SPRITE_FS);
    this.spriteU = uniforms(gl, this.spriteProg, ['uView', 'uTex', 'uAtlas']);
    this.postProg = program(gl, FULLSCREEN_VS, POST_FS);
    this.postU = uniforms(gl, this.postProg,
      ['uScene', 'uPal', 'uLight', 'uLightCol', 'uLightCount', 'uAmbient', 'uCam', 'uDither']);
    this.presentProg = program(gl, FULLSCREEN_VS, PRESENT_FS);
    this.presentU = uniforms(gl, this.presentProg, ['uTex', 'uScale', 'uOrigin', 'uFx']);

    // Instance buffer + VAO for the sprite batch.
    this.vao = gl.createVertexArray();
    this.vbo = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    const stride = FLOATS_PER_SPRITE * 4;
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, stride, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
    this.emptyVao = gl.createVertexArray();   // for fullscreen triangles

    this.scene = framebuffer(gl, VIEW_W, VIEW_H);
    this.lit = framebuffer(gl, VIEW_W, VIEW_H);
    this.menu = framebuffer(gl, MENU_W, MENU_H);

    gl.useProgram(this.postProg);
    gl.uniform3fv(this.postU.uPal, PAL_F);
    gl.uniform1i(this.postU.uScene, 0);
    gl.useProgram(this.presentProg);
    gl.uniform1i(this.presentU.uTex, 0);
    gl.useProgram(this.spriteProg);
    gl.uniform1i(this.spriteU.uAtlas, 0);
    gl.activeTexture(gl.TEXTURE0);
  }

  makeTexture(source) {
    const t = texture(this.gl, source.width, source.height, source);
    return { tex: t, w: source.width, h: source.height };
  }

  // Re-upload a canvas into a texture made by makeTexture (same premultiplied upload
  // as gl.js texture()). Not to be called between Scene.draw and the HUD flush.
  updateTexture(t, source) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    t.w = source.width; t.h = source.height;
  }

  // Backing store = device pixels; pick the largest whole-number scale that fits, for the
  // match view (320x180) and the menu view (400x225) each.
  resize(deviceW, deviceH) {
    const c = this.canvas;
    if (c.width !== deviceW || c.height !== deviceH) {
      c.width = deviceW;
      c.height = deviceH;
    }
    let s = Math.floor(Math.min(deviceW / VIEW_W, deviceH / VIEW_H));
    if (s < 1) s = 1;
    this.scale = s;
    this.vx = Math.floor((deviceW - VIEW_W * s) / 2);
    this.vy = Math.floor((deviceH - VIEW_H * s) / 2);
    let m = Math.floor(Math.min(deviceW / MENU_W, deviceH / MENU_H));
    if (m < 1) m = 1;
    this.menuScale = m;
    this.mvx = Math.floor((deviceW - MENU_W * m) / 2);
    this.mvy = Math.floor((deviceH - MENU_H * m) / 2);
  }

  // ---- sprite batch ---------------------------------------------------------
  // Tint is a palette index (or -1 for untinted) so UI colours stay on-palette.
  add(sx, sy, sw, sh, dx, dy, dw, dh, tint, alpha) {
    if (this.n >= this.max) return;
    const d = this.data;
    let o = this.n * FLOATS_PER_SPRITE;
    d[o++] = dx; d[o++] = dy; d[o++] = dw; d[o++] = dh;
    d[o++] = sx; d[o++] = sy; d[o++] = sw; d[o++] = sh;
    if (tint < 0) { d[o++] = 1; d[o++] = 1; d[o++] = 1; }
    else { const p = tint * 3; d[o++] = PAL_F[p]; d[o++] = PAL_F[p + 1]; d[o++] = PAL_F[p + 2]; }
    d[o] = alpha;
    this.n++;
  }

  flush(tex) {
    const gl = this.gl;
    if (this.n === 0) return;
    gl.useProgram(this.spriteProg);
    gl.uniform2f(this.spriteU.uView, this.targetW, this.targetH);
    gl.uniform2f(this.spriteU.uTex, tex.w, tex.h);
    gl.bindTexture(gl.TEXTURE_2D, tex.tex);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.n * FLOATS_PER_SPRITE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n);
    this.n = 0;
  }

  // ---- lights ---------------------------------------------------------------
  clearLights() { this.lightCount = 0; }

  // Adds the light stored as 7 floats at src[o..]: world x, world y, radius,
  // intensity, r, g, b. Taking the numbers from a typed array (rather than as
  // arguments) keeps fractional values from being boxed on every call.
  addLight(src, o, camX, camY, gain) {
    const x = src[o] - camX, y = src[o + 1] - camY, radius = src[o + 2], intensity = src[o + 3] * gain;
    if (this.lightCount >= MAX_LIGHTS || intensity <= 0) return;
    // Skip lights that cannot reach the view at all.
    if (x < -radius || y < -radius || x > VIEW_W + radius || y > VIEW_H + radius) return;
    const i = this.lightCount++, L = this.lights, C = this.lightCols;
    L[i * 4] = x; L[i * 4 + 1] = y; L[i * 4 + 2] = radius; L[i * 4 + 3] = intensity;
    C[i * 3] = src[o + 4]; C[i * 3 + 1] = src[o + 5]; C[i * 3 + 2] = src[o + 6];
  }

  // ---- passes ---------------------------------------------------------------
  beginWorld(camX, camY) {
    const gl = this.gl;
    this.camX = camX; this.camY = camY;
    this.menuMode = false;
    this.targetW = VIEW_W; this.targetH = VIEW_H;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fbo);
    gl.viewport(0, 0, VIEW_W, VIEW_H);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.n = 0;
  }

  // A menu frame: the sprite batch draws unlit into the 400x225 menu FBO, cleared to INK
  // (palette index 0). present() then shows this FBO instead of the lit buffer.
  beginMenu() {
    const gl = this.gl;
    this.menuMode = true;
    this.targetW = MENU_W; this.targetH = MENU_H;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.menu.fbo);
    gl.viewport(0, 0, MENU_W, MENU_H);
    gl.clearColor(PAL_F[0], PAL_F[1], PAL_F[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.n = 0;
  }

  // Lighting + dither + palette quantize into the lit buffer. HUD draws follow.
  post() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.lit.fbo);
    gl.viewport(0, 0, VIEW_W, VIEW_H);
    gl.disable(gl.BLEND);
    gl.useProgram(this.postProg);
    gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
    gl.uniform4fv(this.postU.uLight, this.lights);
    gl.uniform3fv(this.postU.uLightCol, this.lightCols);
    gl.uniform1i(this.postU.uLightCount, this.lightCount);
    gl.uniform3fv(this.postU.uAmbient, this.ambient);
    gl.uniform2f(this.postU.uCam, this.camX, this.camY);
    gl.uniform1f(this.postU.uDither, this.dither);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);
    this.n = 0;
  }

  present() {
    const gl = this.gl;
    const menu = this.menuMode;
    const s = menu ? this.menuScale : this.scale;
    const w = menu ? MENU_W : VIEW_W, h = menu ? MENU_H : VIEW_H;
    const vx = menu ? this.mvx : this.vx, vy = menu ? this.mvy : this.vy;
    this.viewW = w; this.viewH = h; this.viewScale = s; this.viewX = vx; this.viewY = vy;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // GL's origin is bottom-left; centre the letterbox the same way on both axes.
    const oy = this.canvas.height - vy - h * s;
    gl.viewport(vx, oy, w * s, h * s);
    gl.disable(gl.BLEND);
    gl.useProgram(this.presentProg);
    gl.bindTexture(gl.TEXTURE_2D, menu ? this.menu.tex : this.lit.tex);
    gl.uniform1f(this.presentU.uScale, s);
    gl.uniform2f(this.presentU.uOrigin, vx, oy);
    gl.uniform1f(this.presentU.uFx, this.fx ? 1 : 0);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);
  }

  // Touch controls (src/touch.js): after present(), the sprite batch draws straight into the
  // canvas at the match view's integer scale, over the presented frame and out into the
  // letterbox bars: target x runs 0..VIEW_W + 2 * side, with the view itself at x side..side +
  // VIEW_W (y 0..VIEW_H as the view). Palette tints only, whole pixels: palette-exact. Then
  // flush(atlas). Only over a match / title frame (not a menu frame).
  beginOverlay(side) {
    const gl = this.gl, s = this.scale;
    this.targetW = VIEW_W + 2 * side; this.targetH = VIEW_H;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(this.vx - side * s, this.canvas.height - this.vy - VIEW_H * s, this.targetW * s, VIEW_H * s);
    this.n = 0;
  }

  // Debug/test only: read the canvas as it is now (call in the same task as the render, before
  // the browser shows it), rows bottom-up. out: a Uint8Array of width * height * 4 bytes.
  readCanvas(out) {
    const gl = this.gl, w = this.canvas.width, h = this.canvas.height;
    const data = out || new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return { w, h, data };
  }

  // Debug/test only: read back the quantized 320x180 match frame (the lit buffer).
  readLit(out) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.lit.fbo);
    gl.readPixels(0, 0, VIEW_W, VIEW_H, gl.RGBA, gl.UNSIGNED_BYTE, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return out;
  }

  // Debug/test only: read back the frame presented last (320x180 match / title, or 400x225
  // menu), rows bottom-up as readPixels gives them. out: a Uint8Array of at least
  // MENU_W * MENU_H * 4 bytes (made here when omitted). Returns { w, h, scale, data }.
  readFrame(out) {
    const gl = this.gl, w = this.viewW, h = this.viewH;
    const data = out || new Uint8Array(MENU_W * MENU_H * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, w === MENU_W ? this.menu.fbo : this.lit.fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { w, h, scale: this.viewScale, data };
  }
}
