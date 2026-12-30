/* jsdom 缺少的浏览器 API：测试里用最小桩替代 */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

(globalThis as any).ResizeObserver = ResizeObserverStub;

if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

// 帧循环由测试手动调用 _tick 驱动，不真的排队动画帧
window.requestAnimationFrame = (() => 1) as typeof window.requestAnimationFrame;
window.cancelAnimationFrame = () => {};
