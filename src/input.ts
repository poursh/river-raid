// One input abstraction. Gameplay only ever sees InputState + edge actions, so
// a gamepad source can be added later without touching the scene.

import Phaser from 'phaser';
import type { InputState } from './sim/sim';

export type Action = 'start' | 'pause' | 'mute' | 'musicMute' | 'volUp' | 'volDown' | 'crt' | 'flash';

export interface InputSource {
  poll(out: InputState): void;
  /** True once per press. */
  pressed(a: Action): boolean;
}

export class KeyboardInput implements InputSource {
  private keys: Record<string, Phaser.Input.Keyboard.Key>;
  private act: Record<Action, Phaser.Input.Keyboard.Key[]>;

  constructor(scene: Phaser.Scene) {
    const kb = scene.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    const mk = (code: number) => kb.addKey(code, true);
    this.keys = {
      left: mk(K.LEFT),
      a: mk(K.A),
      right: mk(K.RIGHT),
      d: mk(K.D),
      space: mk(K.SPACE),
      z: mk(K.Z),
      x: mk(K.X),
      j: mk(K.J),
      up: mk(K.UP),
      w: mk(K.W),
      down: mk(K.DOWN),
      s: mk(K.S),
    };
    this.act = {
      start: [mk(K.ENTER), mk(K.SPACE)],
      pause: [mk(K.P), mk(K.ESC)],
      mute: [mk(K.M)],
      musicMute: [mk(K.N)],
      volUp: [mk(K.CLOSED_BRACKET)],
      volDown: [mk(K.OPEN_BRACKET)],
      crt: [mk(K.C)],
      flash: [mk(K.F)],
    };
  }

  poll(out: InputState): void {
    const k = this.keys;
    out.left = k.left.isDown || k.a.isDown;
    out.right = k.right.isDown || k.d.isDown;
    out.fire = k.space.isDown || k.z.isDown || k.x.isDown || k.j.isDown;
    out.up = k.up.isDown || k.w.isDown;
    out.down = k.down.isDown || k.s.isDown;
  }

  pressed(a: Action): boolean {
    let hit = false;
    for (const key of this.act[a]) if (Phaser.Input.Keyboard.JustDown(key)) hit = true;
    return hit;
  }
}
