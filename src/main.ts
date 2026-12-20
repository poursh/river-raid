import Phaser from 'phaser';
import { VIEW_H, VIEW_W } from './config';
import { CRTPipeline, CRT_KEY } from './crt';
import { GameScene } from './GameScene';

// Largest zoom that lands on whole device pixels, so every art pixel is the
// same size on screen (integer scaling, nearest neighbour).
function pickZoom(): number {
  const dpr = window.devicePixelRatio || 1;
  const z = Math.floor(Math.min((window.innerWidth * dpr) / VIEW_W, (window.innerHeight * dpr) / VIEW_H));
  return Math.max(1, z) / dpr;
}

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: VIEW_W,
  height: VIEW_H,
  backgroundColor: '#04121c',
  pixelArt: true,
  antialias: false,
  roundPixels: true,
  audio: { noAudio: true },
  fps: { target: 60, forceSetTimeOut: false },
  scale: { mode: Phaser.Scale.NONE, zoom: pickZoom() },
  render: { powerPreference: 'high-performance', batchSize: 4096 },
  input: { keyboard: { capture: [] } },
  callbacks: {
    postBoot: (g) => {
      const r = g.renderer;
      if (r.type === Phaser.WEBGL) {
        (r as Phaser.Renderer.WebGL.WebGLRenderer).pipelines.addPostPipeline(CRT_KEY, CRTPipeline);
      }
    },
  },
  scene: [GameScene],
});

window.addEventListener('resize', () => game.scale.setZoom(pickZoom()));
