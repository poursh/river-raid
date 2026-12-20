// One bounded post pass: scanlines, cheap bloom, slight chromatic aberration
// toward the edges, vignette. Single fragment shader, 9 texture taps. Toggle
// off for the low-quality path (no post pass at all).

import Phaser from 'phaser';
import { TUNING } from './config';

const FRAG = `
precision mediump float;
uniform sampler2D uMainSampler;
uniform vec2 uRes;
uniform float uScan;
uniform float uGlow;
uniform float uChroma;
uniform float uVig;
varying vec2 outTexCoord;

void main() {
  vec2 uv = outTexCoord;
  vec2 px = 1.0 / uRes;
  vec2 c = uv - 0.5;
  float d = dot(c, c);
  vec2 shift = c * d * 4.0 * uChroma * px * 1.6;

  vec3 col;
  col.r = texture2D(uMainSampler, uv + shift).r;
  col.g = texture2D(uMainSampler, uv).g;
  col.b = texture2D(uMainSampler, uv - shift).b;

  vec3 sum = texture2D(uMainSampler, uv + vec2(px.x * 1.5, 0.0)).rgb
           + texture2D(uMainSampler, uv - vec2(px.x * 1.5, 0.0)).rgb
           + texture2D(uMainSampler, uv + vec2(0.0, px.y * 1.5)).rgb
           + texture2D(uMainSampler, uv - vec2(0.0, px.y * 1.5)).rgb
           + texture2D(uMainSampler, uv + px * 2.5).rgb
           + texture2D(uMainSampler, uv - px * 2.5).rgb
           + texture2D(uMainSampler, uv + vec2(px.x, -px.y) * 2.5).rgb
           + texture2D(uMainSampler, uv + vec2(-px.x, px.y) * 2.5).rgb;
  vec3 glow = max(sum * 0.125 - 0.30, 0.0) * uGlow;
  col += glow;

  float row = floor(uv.y * uRes.y);
  col *= 1.0 - uScan * mod(row, 2.0);

  float v = smoothstep(0.30, 0.78, length(c * vec2(1.0, 1.15)));
  col *= 1.0 - uVig * v;

  gl_FragColor = vec4(col, 1.0);
}
`;

export const CRT_KEY = 'CRT';

export class CRTPipeline extends Phaser.Renderer.WebGL.Pipelines.PostFXPipeline {
  constructor(game: Phaser.Game) {
    super({ game, name: CRT_KEY, fragShader: FRAG });
  }

  onPreRender(): void {
    const f = TUNING.postfx;
    this.set2f('uRes', this.renderer.width, this.renderer.height);
    this.set1f('uScan', f.scanlineStrength);
    this.set1f('uGlow', f.glowStrength);
    this.set1f('uChroma', f.chromaStrength);
    this.set1f('uVig', f.vignetteStrength);
  }
}

// Register the CRT post pipeline once. Called from GameScene.applyCrt(): the
// scene's create() runs before Game's postBoot callback, so registering there
// left the first applyCrt() with no pipeline to attach.
export function ensureCrtPipeline(renderer: Phaser.Renderer.Canvas.CanvasRenderer | Phaser.Renderer.WebGL.WebGLRenderer): void {
  if (renderer.type !== Phaser.WEBGL) return;
  const pm = (renderer as Phaser.Renderer.WebGL.WebGLRenderer).pipelines;
  if (!pm.postPipelineClasses.has(CRT_KEY)) pm.addPostPipeline(CRT_KEY, CRTPipeline);
}
