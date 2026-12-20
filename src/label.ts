// Pixel-font text built from pooled images. setText only touches frames when
// the string actually changed, so HUD updates allocate nothing per frame.

import Phaser from 'phaser';
import { FONT_H, FONT_W, glyphFrame } from './art';

export type Align = 'left' | 'center' | 'right';

export class Label {
  private main: Phaser.GameObjects.Image[] = [];
  private shadow: Phaser.GameObjects.Image[] = [];
  private text = '';
  private x = 0;
  private y = 0;
  private align: Align = 'left';
  readonly scale: number;
  private visibleFlag = true;

  constructor(
    scene: Phaser.Scene,
    maxChars: number,
    scale: number,
    color: number,
    depth: number,
    shadowColor: number | null = 0x000814,
    parent?: Phaser.GameObjects.Container,
  ) {
    this.scale = scale;
    for (let i = 0; i < maxChars; i++) {
      if (shadowColor !== null) {
        const s = scene.add.image(0, 0, 'font', 0).setOrigin(0, 0).setScale(scale).setTint(shadowColor).setDepth(depth);
        s.setVisible(false);
        this.shadow.push(s);
        parent?.add(s);
      }
    }
    for (let i = 0; i < maxChars; i++) {
      const m = scene.add.image(0, 0, 'font', 0).setOrigin(0, 0).setScale(scale).setTint(color).setDepth(depth + 0.1);
      m.setVisible(false);
      this.main.push(m);
      parent?.add(m);
    }
  }

  setColor(c: number): this {
    for (const m of this.main) m.setTint(c);
    return this;
  }

  setPos(x: number, y: number, align: Align = this.align): this {
    if (x === this.x && y === this.y && align === this.align) return this;
    this.x = x;
    this.y = y;
    this.align = align;
    this.layout(true);
    return this;
  }

  setText(t: string): this {
    if (t === this.text) return this;
    this.text = t;
    this.layout(false);
    return this;
  }

  get value(): string {
    return this.text;
  }

  get width(): number {
    return this.text.length * FONT_W * this.scale;
  }

  setVisible(v: boolean): this {
    if (v === this.visibleFlag) return this;
    this.visibleFlag = v;
    this.layout(true);
    return this;
  }

  private layout(_pos: boolean): void {
    const n = Math.min(this.text.length, this.main.length);
    const adv = FONT_W * this.scale;
    const w = this.text.length * adv - this.scale; // trailing 1px gap
    let x0 = this.x;
    if (this.align === 'center') x0 = Math.round(this.x - w / 2);
    else if (this.align === 'right') x0 = Math.round(this.x - w);
    for (let i = 0; i < this.main.length; i++) {
      const m = this.main[i];
      const show = this.visibleFlag && i < n;
      m.setVisible(show);
      const s = this.shadow[i];
      if (s) s.setVisible(show);
      if (!show) continue;
      const f = glyphFrame(this.text[i]);
      m.setFrame(f);
      m.setPosition(x0 + i * adv, this.y);
      if (s) {
        s.setFrame(f);
        s.setPosition(x0 + i * adv + this.scale, this.y + this.scale);
      }
    }
  }

  get height(): number {
    return FONT_H * this.scale;
  }
}
