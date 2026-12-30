import { describe, expect, it } from "vitest";
import { clamp, pad2, Spring } from "../src/spring";

describe("Spring", () => {
  it("收敛到目标值且不冲过头（临界阻尼）", () => {
    const s = new Spring(40, 10, 1);
    s.t = 224;
    let peak = 0;
    for (let i = 0; i < 240; i++) {
      s.step(1 / 60);
      peak = Math.max(peak, s.x);
    }
    expect(s.x).toBeCloseTo(224, 3);
    expect(peak).toBeLessThanOrEqual(224.01);
  });

  it("大 dt 分步积分也不会发散", () => {
    const s = new Spring(0, 9, 0.82);
    s.t = 360;
    s.step(2);
    expect(Number.isFinite(s.x)).toBe(true);
    expect(s.x).toBeGreaterThan(0);
  });

  it("clamp 与 pad2", () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(pad2(7)).toBe("07");
  });
});
