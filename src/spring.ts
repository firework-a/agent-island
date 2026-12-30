/* 弹簧与数学工具：半隐式欧拉 + 1/120s 子步进（同参考项目 xl / stepSpring） */

const DT = 1 / 120;

export class Spring {
  x: number;
  v: number;
  t: number;
  freq: number;
  damp: number;

  constructor(x = 0, freq = 5.4, damp = 0.8) {
    this.x = x;
    this.v = 0;
    this.t = x;
    this.freq = freq;
    this.damp = damp;
  }

  setProfile(freq: number, damp: number): void {
    this.freq = freq;
    this.damp = damp;
  }

  step(dt: number): void {
    const n = Math.max(1, Math.ceil(dt / DT));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (-2 * this.damp * this.freq * this.v - this.freq * this.freq * (this.x - this.t)) * h;
      this.x += this.v * h;
      if (!Number.isFinite(this.x) || !Number.isFinite(this.v)) {
        this.x = this.t;
        this.v = 0;
      }
    }
  }
}

export const clamp = (n: number, a: number, b: number): number => Math.min(b, Math.max(a, n));

export const pad2 = (n: number): string => String(n).padStart(2, "0");
