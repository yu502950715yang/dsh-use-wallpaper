import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBackgroundLayer,
  WEB_COMPANION_RECHECK_MS,
  WEB_ORIGIN_FETCH_TIMEOUT_MS,
  WEB_RESIZE_RELOAD_DELAY_MS,
  WEB_RESIZE_RELOAD_TIMEOUT_MS,
} from '../../src/client/background-layer.js';

const COMPANION_BASE = `http://127.0.0.1:41234/w/${'c'.repeat(43)}`;
function companionResponse(): Response {
  return { ok: true, json: async () => ({ version: 1, baseUrl: COMPANION_BASE }) } as unknown as Response;
}
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 16; i += 1) await Promise.resolve();
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (globalThis as { __DSH_TRANSPORT__?: unknown }).__DSH_TRANSPORT__;
});

describe('createBackgroundLayer (DOM)', () => {
  it('renders image into fill and toggles kenburns class', () => {
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const layer = createBackgroundLayer(root);
    layer.showImage('/p.gif', false);
    const img = root.querySelector('.wp-bg-fill img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.src).toContain('/p.gif');
    expect(img.classList.contains('wp-kenburns')).toBe(false);
    layer.showImage('/q.jpg', true);
    const img2 = root.querySelector('.wp-bg-fill img') as HTMLImageElement;
    expect(img2.classList.contains('wp-kenburns')).toBe(true);
  });
  it('applies overlay opacity', () => {
    const root = document.createElement('div');
    const layer = createBackgroundLayer(root);
    layer.setOverlayOpacity(0.5);
    const overlay = root.querySelector('.wp-bg-overlay') as HTMLElement;
    expect(overlay.style.opacity).toBe('0.5');
  });
  it('sets data-we-wallpaper on body when wallpaper active, removes when none', () => {
    document.body.innerHTML = '';
    document.body.removeAttribute('data-we-wallpaper');
    const root = document.createElement('div');
    document.body.appendChild(root);
    const layer = createBackgroundLayer(root);
    expect(document.body.hasAttribute('data-we-wallpaper')).toBe(false);
    layer.showImage('/p.gif', false);
    expect(document.body.getAttribute('data-we-wallpaper')).toBe('true');
    layer.showNone();
    expect(document.body.hasAttribute('data-we-wallpaper')).toBe(false);
  });
  it('keeps data-we-wallpaper across media switches, clears on showNone', () => {
    document.body.innerHTML = '';
    document.body.removeAttribute('data-we-wallpaper');
    const root = document.createElement('div');
    document.body.appendChild(root);
    const layer = createBackgroundLayer(root);
    layer.showImage('/a.jpg', true);
    layer.showVideo('/b.mp4');
    expect(document.body.getAttribute('data-we-wallpaper')).toBe('true');
    layer.showNone();
    expect(document.body.hasAttribute('data-we-wallpaper')).toBe(false);
  });

  it('showSceneCanvas 把模糊层 canvas 的缓冲对齐前景（不再停在 300×150 被 CSS 拉伸）', () => {
    // 2026-09-10 Task5：模糊层 canvas 若保持 HTML 默认 300×150，会被
    // `.wp-scene-blur{width:100%;height:100%;transform:scale(1.1)}` 放大到全屏（模糊/失真），
    // 且 DOM 序在前 → `document.querySelector('canvas')` 读到它而非真正渲染的 canvas。
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const layer = createBackgroundLayer(root);
    const fg = document.createElement('canvas');
    fg.width = 3840; // 视口 1920 × dpr 2
    fg.height = 2160;
    const blur = document.createElement('canvas');
    expect(blur.width).toBe(300); // HTML 默认值
    layer.showSceneCanvas(fg, blur);
    expect(blur.width).toBe(3840);
    expect(blur.height).toBe(2160);
    expect(blur.classList.contains('wp-scene-blur')).toBe(true);
    expect(fg.classList.contains('wp-scene-canvas')).toBe(true);
  });

  // AGENT.md §5.30：无 allow-same-origin 的沙箱是 opaque origin，壁纸自己的 img/video 也算跨源，
  // WebGL texImage2D 会抛 SecurityError（web 壁纸空白）⇒ 改用另一回环主机名承载壁纸。
  it('showWeb：另一回环主机名可达时跨源承载，并保留 allow-same-origin', async () => {
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({} as Response);
    try {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/9/index.html');
      await vi.waitFor(() => expect(root.querySelector('.wp-bg-fill iframe')).not.toBeNull());
      const frame = root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement;
      // jsdom 的 location 是 http://localhost:3000 → 应为互换后的 127.0.0.1
      expect(frame.getAttribute('src')).toBe('http://127.0.0.1:3000/wallpapers/web/9/index.html');
      expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
      expect(frame.getAttribute('allow')).toBe('autoplay; fullscreen');
      expect(frame.getAttribute('scrolling')).toBe('no'); // 壁纸是背景：不允许子帧滚动条吃掉视口
      expect(fetchSpy).toHaveBeenCalledWith(
        'http://127.0.0.1:3000/wallpapers/web/9/index.html',
        expect.objectContaining({ mode: 'no-cors' }),
      );
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).not.toBe('/wallpapers/companion-origin');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('showWeb：另一主机名不可达时退回同源 + 纯 allow-scripts 沙箱', async () => {
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('network error'));
    try {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/9/index.html');
      await vi.waitFor(() => expect(root.querySelector('.wp-bg-fill iframe')).not.toBeNull());
      const frame = root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement;
      expect(frame.getAttribute('src')).toBe('http://localhost:3000/wallpapers/web/9/index.html');
      expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).not.toBe('/wallpapers/companion-origin');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  // 桌面壳由 dsh-app://app 承载：经 DSH 认证转发向插件领取回环伴生源，iframe 不再带 DSH 凭据直连。
  it('showWeb：桌面壳向控制路由领取伴生源，保留 allow-same-origin 沙箱', async () => {
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const g = globalThis as { __DSH_TRANSPORT__?: unknown };
    g.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl: 'http://127.0.0.1:19387' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(companionResponse());
    try {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/3789244610/index.html');
      await vi.waitFor(() => expect(root.querySelector('.wp-bg-fill iframe')).not.toBeNull());
      const frame = root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement;
      expect(frame.getAttribute('src')).toBe(`${COMPANION_BASE}/3789244610/index.html`);
      expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
      expect(frame.getAttribute('allow')).toBe('autoplay; fullscreen');
      expect(frame.getAttribute('scrolling')).toBe('no');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('/wallpapers/companion-origin', expect.objectContaining({
        cache: 'no-store',
        signal: expect.any(AbortSignal),
      }));
      layer.showNone();
    } finally {
      fetchSpy.mockRestore();
      delete g.__DSH_TRANSPORT__;
    }
  });

  it('showWeb：控制请求失败回退桌面旧直连，同一层只 warn 一次', async () => {
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const g = globalThis as { __DSH_TRANSPORT__?: unknown };
    g.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl: 'http://127.0.0.1:19387' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('no network in test'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/3789244610/index.html');
      await vi.waitFor(() => expect(root.querySelector('.wp-bg-fill iframe')).not.toBeNull());
      const frame = root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement;
      expect(frame.getAttribute('src')).toBe('http://127.0.0.1:19387/wallpapers/web/3789244610/index.html');
      expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      // 下一次 showWeb 重新尝试；仍是同层生命周期，不再重复告警。
      layer.showWeb('/wallpapers/web/3789244610/index.html');
      await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
      await flushMicrotasks();
      expect(root.querySelectorAll('.wp-bg-fill iframe')).toHaveLength(1);
      expect((root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement).getAttribute('src'))
        .toBe('http://127.0.0.1:19387/wallpapers/web/3789244610/index.html');
      expect(warnSpy).toHaveBeenCalledTimes(1);
      layer.showNone();
    } finally {
      warnSpy.mockRestore();
      fetchSpy.mockRestore();
      delete g.__DSH_TRANSPORT__;
    }
  });

  it('showWeb：宿主重载更换伴生源后，定时复核自动换源重建 iframe', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const g = globalThis as { __DSH_TRANSPORT__?: unknown };
    g.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl: 'http://127.0.0.1:19387' };
    const NEXT_BASE = `http://127.0.0.1:52345/w/${'d'.repeat(43)}`;
    const nextResponse = () => ({ ok: true, json: async () => ({ version: 1, baseUrl: NEXT_BASE }) }) as unknown as Response;
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(companionResponse())
      .mockResolvedValue(nextResponse());
    try {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/3857278001/index.html');
      await flushMicrotasks();
      const first = root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement;
      expect(first.getAttribute('src')).toBe(`${COMPANION_BASE}/3857278001/index.html`);
      await vi.advanceTimersByTimeAsync(WEB_COMPANION_RECHECK_MS);
      await flushMicrotasks();
      const frames = root.querySelectorAll('.wp-bg-fill iframe');
      expect(frames).toHaveLength(1);
      expect(frames[0]).not.toBe(first);
      expect(frames[0].getAttribute('src')).toBe(`${NEXT_BASE}/3857278001/index.html`);
      expect(frames[0].getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
      expect(fetchSpy.mock.calls[1]?.[0]).toBe('/wallpapers/companion-origin');
      layer.showNone();
    } finally {
      fetchSpy.mockRestore();
      delete g.__DSH_TRANSPORT__;
      vi.useRealTimers();
    }
  });

  it('showWeb：伴生源暂时不可用回退旧直连后，恢复时自动换回伴生源', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const g = globalThis as { __DSH_TRANSPORT__?: unknown };
    g.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl: 'http://127.0.0.1:19387' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('host reloading'))
      .mockResolvedValue(companionResponse());
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/9/index.html');
      await flushMicrotasks();
      expect((root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement).getAttribute('src'))
        .toBe('http://127.0.0.1:19387/wallpapers/web/9/index.html');
      expect(warnSpy).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(WEB_COMPANION_RECHECK_MS);
      await flushMicrotasks();
      const frame = root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement;
      expect(frame.getAttribute('src')).toBe(`${COMPANION_BASE}/9/index.html`);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      layer.showNone();
    } finally {
      warnSpy.mockRestore();
      fetchSpy.mockRestore();
      delete g.__DSH_TRANSPORT__;
      vi.useRealTimers();
    }
  });

  it('showWeb：复核失败时保留现有帧并继续重试；未变化不重建，切走后停止复核', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const g = globalThis as { __DSH_TRANSPORT__?: unknown };
    g.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl: 'http://127.0.0.1:19387' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(companionResponse())
      .mockRejectedValueOnce(new TypeError('host reloading'))
      .mockResolvedValue(companionResponse());
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/9/index.html');
      await flushMicrotasks();
      const first = root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement;
      // 第 1 次复核失败：保留当前 iframe，下一轮继续。
      await vi.advanceTimersByTimeAsync(WEB_COMPANION_RECHECK_MS);
      await flushMicrotasks();
      expect(root.querySelector('.wp-bg-fill iframe')).toBe(first);
      expect(fetchSpy.mock.calls.length).toBe(2);
      // 第 2 次复核返回同一 baseUrl：不重建 iframe。
      await vi.advanceTimersByTimeAsync(WEB_COMPANION_RECHECK_MS);
      await flushMicrotasks();
      expect(root.querySelector('.wp-bg-fill iframe')).toBe(first);
      expect(fetchSpy.mock.calls.length).toBe(3);
      expect(warnSpy).not.toHaveBeenCalled();
      const callsBeforeSwitch = fetchSpy.mock.calls.length;
      layer.showImage('/p.png', false);
      await vi.advanceTimersByTimeAsync(WEB_COMPANION_RECHECK_MS * 3);
      await flushMicrotasks();
      expect(fetchSpy.mock.calls.length).toBe(callsBeforeSwitch);
    } finally {
      warnSpy.mockRestore();
      fetchSpy.mockRestore();
      delete g.__DSH_TRANSPORT__;
      vi.useRealTimers();
    }
  });

  const badControlResponses: Array<[string, () => Response]> = [
    ['非 2xx', () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response],
    ['非法 JSON', () => ({ ok: true, json: async () => { throw new SyntaxError('bad json'); } }) as unknown as Response],
    ['错误版本', () => ({ ok: true, json: async () => ({ version: 2, baseUrl: COMPANION_BASE }) }) as unknown as Response],
    ['非法 baseUrl', () => ({
      ok: true, json: async () => ({ version: 1, baseUrl: `http://127.0.0.1:41234/w/${'c'.repeat(42)}` }),
    }) as unknown as Response],
  ];
  it.each(badControlResponses)('showWeb：控制响应%s时回退旧直连并只 warn 一次', async (_name, makeResponse) => {
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const g = globalThis as { __DSH_TRANSPORT__?: unknown };
    g.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl: 'http://127.0.0.1:19387' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(makeResponse());
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/9/index.html');
      await vi.waitFor(() => expect(root.querySelector('.wp-bg-fill iframe')).not.toBeNull());
      const frame = root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement;
      expect(frame.getAttribute('src')).toBe('http://127.0.0.1:19387/wallpapers/web/9/index.html');
      expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).toBe('/wallpapers/companion-origin');
      expect(warnSpy).toHaveBeenCalledTimes(1);
      layer.showNone();
    } finally {
      warnSpy.mockRestore();
      fetchSpy.mockRestore();
      delete g.__DSH_TRANSPORT__;
    }
  });

  it('showWeb：控制请求超过 1500ms 未返回时中止并回退旧直连', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const g = globalThis as { __DSH_TRANSPORT__?: unknown };
    g.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl: 'http://127.0.0.1:19387' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/9/index.html');
      await flushMicrotasks();
      expect(root.querySelector('.wp-bg-fill iframe')).toBeNull();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(WEB_ORIGIN_FETCH_TIMEOUT_MS);
      const frame = root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement;
      expect(frame).not.toBeNull();
      expect(frame.getAttribute('src')).toBe('http://127.0.0.1:19387/wallpapers/web/9/index.html');
      expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
      expect(warnSpy).toHaveBeenCalledTimes(1);
      layer.showNone();
    } finally {
      warnSpy.mockRestore();
      fetchSpy.mockRestore();
      delete g.__DSH_TRANSPORT__;
      vi.useRealTimers();
    }
  });

  it('showWeb：等待控制响应期间保留旧背景帧，成功后替换', async () => {
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const g = globalThis as { __DSH_TRANSPORT__?: unknown };
    g.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl: 'http://127.0.0.1:19387' };
    let release: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockReturnValue(pending);
    try {
      const layer = createBackgroundLayer(root);
      layer.showImage('/old.png', false);
      layer.showWeb('/wallpapers/web/9/index.html');
      await flushMicrotasks();
      expect(root.querySelector('.wp-bg-fill img')).not.toBeNull();
      expect(root.querySelector('.wp-bg-fill iframe')).toBeNull();
      release(companionResponse());
      await flushMicrotasks();
      expect(root.querySelector('.wp-bg-fill img')).toBeNull();
      const frame = root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement;
      expect(frame.getAttribute('src')).toBe(`${COMPANION_BASE}/9/index.html`);
      layer.showNone();
    } finally {
      fetchSpy.mockRestore();
      delete g.__DSH_TRANSPORT__;
    }
  });

  it('showWeb：等待伴生源响应时切到视频，迟到结果不复活 iframe', async () => {
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const g = globalThis as { __DSH_TRANSPORT__?: unknown };
    g.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl: 'http://127.0.0.1:19387' };
    let release: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockReturnValue(pending);
    try {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/9/index.html');
      layer.showVideo('/v.mp4');
      release(companionResponse());
      await flushMicrotasks();
      expect(root.querySelector('.wp-bg-fill iframe')).toBeNull();
      expect(root.querySelector('.wp-bg-fill video')).not.toBeNull();
      layer.showNone();
    } finally {
      fetchSpy.mockRestore();
      delete g.__DSH_TRANSPORT__;
    }
  });

  // 启动首帧的跨源子帧视口竞态（2026-09-30 真机 bug，用户报「启动桌面版时壁纸加载不出来，
  // 调整窗口大小才出现」）：未挂载的 iframe 一旦有 src 就立刻开始加载，而**跨源子帧（OOPIF）**
  // 冷启动时父帧尚未给它分配盒子尺寸 ⇒ 子帧读到 `window.innerWidth/Height = 0`。壁纸
  // `3789244610` 初始化时把视口快照成画布尺寸（自身无 resize 监听）⇒ 画布永远 0×0、画面空白，
  // 直到一次窗口 resize 触发重建 iframe（站点实例已存在、尺寸正确）才显示。
  // ⇒ 不变量：**先挂载 + 强制一次布局，之后才赋 src**。
  it('showWeb：iframe 先挂载并强制布局，之后才赋 src（否则跨源子帧视口为 0）', async () => {
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const g = globalThis as { __DSH_TRANSPORT__?: unknown };
    g.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl: 'http://127.0.0.1:19387' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(companionResponse());
    const seen: Array<{ connected: boolean; src: string | null }> = [];
    const rectSpy = vi.spyOn(HTMLIFrameElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLIFrameElement) {
      if (this.classList.contains('wp-scene-canvas')) {
        seen.push({ connected: this.isConnected, src: this.getAttribute('src') });
      }
      return { width: 1280, height: 820 } as DOMRect;
    });
    try {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/3789244610/index.html');
      await vi.waitFor(() => expect(root.querySelector('.wp-bg-fill iframe')).not.toBeNull());
      const frame = root.querySelector('.wp-bg-fill iframe') as HTMLIFrameElement;
      expect(seen.length).toBeGreaterThan(0);
      expect(seen[0].connected).toBe(true); // 强制布局发生在**挂载之后**
      expect(seen[0].src).toBeNull();       // 且发生在**赋 src 之前**
      expect(frame.getAttribute('src')).toBe(`${COMPANION_BASE}/3789244610/index.html`);
      expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      layer.showNone();
    } finally {
      rectSpy.mockRestore();
      fetchSpy.mockRestore();
      delete g.__DSH_TRANSPORT__;
    }
  });

  it('showWeb：探活未落地就切换壁纸时，旧 iframe 不再落地', async () => {
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    let release: (v: unknown) => void = () => {};
    const pending = new Promise((res) => { release = res; });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockReturnValue(pending as Promise<Response>);
    try {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/9/index.html');
      layer.showVideo('/v.mp4'); // 期间切换 → 递增 frameToken
      release({});
      await new Promise((r) => setTimeout(r, 0));
      expect(root.querySelector('.wp-bg-fill iframe')).toBeNull();
      expect(root.querySelector('.wp-bg-fill video')).not.toBeNull();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  // 省电（2026-09-21）：视频壁纸停/续播；web 壁纸在 iframe 内，插件无法控制。
  it('setPaused：视频壁纸暂停/恢复，且暂停态下换壁纸的新视频同样不播', () => {
    document.body.innerHTML = '';
    const root = document.createElement('div');
    document.body.appendChild(root);
    const pauseSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined as never);
    try {
      const layer = createBackgroundLayer(root);
      layer.showVideo('/a.mp4');
      expect(pauseSpy).not.toHaveBeenCalled();
      layer.setPaused(true);
      expect(pauseSpy).toHaveBeenCalledTimes(1);
      layer.setPaused(false);
      expect(playSpy).toHaveBeenCalledTimes(1);
      // 暂停态下切壁纸：新视频也不播（否则「暂停」会被换壁纸悄悄解除）
      layer.setPaused(true); // 第 2 次：暂停当前视频
      layer.showVideo('/b.mp4'); // 第 3 次：新视频仍处暂停态
      expect(pauseSpy).toHaveBeenCalledTimes(3);
      expect(root.querySelectorAll('.wp-bg-fill video')).toHaveLength(1);
    } finally {
      pauseSpy.mockRestore();
      playSpy.mockRestore();
    }
  });

  // web 壁纸自适应（2026-09-22 用户报告「调整浏览器大小时不跟着自适应」）：本库部分 web 壁纸
  // 的脚本在初始化时把画布尺寸**快照**成 window.innerWidth/Height（`3789244610` 即如此，
  // 全 bundle 无 resize 监听）。headless 实测：宿主 iframe 与子帧视口都正确跟随，瓶颈在壁纸内部；
  // 跨源 iframe 无法注入脚本 ⇒ 只能按新视口**重建 iframe** 让壁纸重新初始化（重建实测有效）。
  describe('web 壁纸 resize 自适应', () => {
    const setViewport = (w: number, h: number) => {
      Object.defineProperty(window, 'innerWidth', { value: w, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: h, configurable: true });
    };
    const resetViewport = () => {
      Reflect.deleteProperty(window, 'innerWidth');
      Reflect.deleteProperty(window, 'innerHeight');
    };
    const framesOf = (root: HTMLElement) => [...root.querySelectorAll('.wp-bg-fill iframe')] as HTMLIFrameElement[];
    const flush = flushMicrotasks;
    async function setupWeb(root: HTMLElement, fetchSpy: ReturnType<typeof vi.spyOn>) {
      const layer = createBackgroundLayer(root);
      layer.showWeb('/wallpapers/web/9/index.html');
      await flush(); // 探活是 promise 链，落地不需真实时间
      expect(framesOf(root)).toHaveLength(1);
      return { layer, frame: framesOf(root)[0] };
    }

    it('resize 后用新视口重建；新帧就绪前旧帧仍在画面里', async () => {
      vi.useFakeTimers();
      document.body.innerHTML = '';
      const root = document.createElement('div');
      document.body.appendChild(root);
      setViewport(1280, 720);
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({} as Response);
      try {
        const { frame: old } = await setupWeb(root, fetchSpy);
        setViewport(900, 520);
        window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(WEB_RESIZE_RELOAD_DELAY_MS);

        const pending = framesOf(root);
        expect(pending).toHaveLength(2); // 预载帧已挂、旧帧未撤（避免白屏）
        expect(pending[0]).toBe(old);
        expect(pending[1].style.visibility).toBe('hidden');
        expect(pending[1].getAttribute('src')).toBe(old.getAttribute('src')); // 复用探活结果
        expect(pending[1].getAttribute('scrolling')).toBe('no');

        pending[1].dispatchEvent(new Event('load'));
        expect(framesOf(root)).toHaveLength(1);
        expect(framesOf(root)[0]).toBe(pending[1]);
        expect(framesOf(root)[0].style.visibility).toBe('');
      } finally {
        fetchSpy.mockRestore(); resetViewport(); vi.useRealTimers();
      }
    });

    it('桌面壳：resize 重建复用已解析的伴生源规格（不再次请求控制路由）', async () => {
      vi.useFakeTimers();
      document.body.innerHTML = '';
      const root = document.createElement('div');
      document.body.appendChild(root);
      setViewport(1280, 720);
      const g = globalThis as { __DSH_TRANSPORT__?: unknown };
      g.__DSH_TRANSPORT__ = { streamBaseUrl: 'http://127.0.0.1:19387' };
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(companionResponse());
      try {
        const { frame: old } = await setupWeb(root, fetchSpy);
        expect(old.getAttribute('src')).toBe(`${COMPANION_BASE}/9/index.html`);
        setViewport(900, 520);
        window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(WEB_RESIZE_RELOAD_DELAY_MS);
        const pending = framesOf(root);
        expect(pending).toHaveLength(2); // 旧帧 + 预载帧
        expect(pending[1].getAttribute('src')).toBe(`${COMPANION_BASE}/9/index.html`);
        expect(pending[1].getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(fetchSpy).toHaveBeenCalledWith('/wallpapers/companion-origin', expect.anything());
      } finally {
        delete g.__DSH_TRANSPORT__;
        fetchSpy.mockRestore(); resetViewport(); vi.useRealTimers();
      }
    });

    it('尺寸未变（只有 resize 事件）不重建', async () => {
      vi.useFakeTimers();
      document.body.innerHTML = '';
      const root = document.createElement('div');
      document.body.appendChild(root);
      setViewport(1280, 720);
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({} as Response);
      try {
        await setupWeb(root, fetchSpy);
        window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(WEB_RESIZE_RELOAD_DELAY_MS * 3);
        expect(framesOf(root)).toHaveLength(1);
      } finally {
        fetchSpy.mockRestore(); resetViewport(); vi.useRealTimers();
      }
    });

    it('控制请求等待中 resize：commit 以落地时视口为基准，之后调回旧尺寸仍重建', async () => {
      vi.useFakeTimers();
      document.body.innerHTML = '';
      const root = document.createElement('div');
      document.body.appendChild(root);
      setViewport(1280, 720);
      const g = globalThis as { __DSH_TRANSPORT__?: unknown };
      g.__DSH_TRANSPORT__ = { streamBaseUrl: 'http://127.0.0.1:19387' };
      let release: (value: Response) => void = () => {};
      const pending = new Promise<Response>((resolve) => { release = resolve; });
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockReturnValue(pending);
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const layer = createBackgroundLayer(root);
        layer.showWeb('/wallpapers/web/9/index.html');
        await flush();
        expect(framesOf(root)).toHaveLength(0);

        // 等待控制请求期间窗口从 1280×720 变成 900×520；此时 webSpec 仍为 null。
        setViewport(900, 520);
        window.dispatchEvent(new Event('resize'));
        release(companionResponse());
        await flush();
        const first = framesOf(root);
        expect(first).toHaveLength(1);
        expect(first[0].getAttribute('src')).toBe(`${COMPANION_BASE}/9/index.html`);

        // 调回「采样时」的旧尺寸必须被识别为尺寸变化并重建，而不是误判「尺寸没变」。
        setViewport(1280, 720);
        window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(WEB_RESIZE_RELOAD_DELAY_MS);
        const pendingFrames = framesOf(root);
        expect(pendingFrames).toHaveLength(2);
        expect(pendingFrames[0]).toBe(first[0]);
        expect(pendingFrames[1].style.visibility).toBe('hidden');
        layer.showNone();
      } finally {
        warnSpy.mockRestore();
        delete g.__DSH_TRANSPORT__;
        fetchSpy.mockRestore(); resetViewport(); vi.useRealTimers();
      }
    });

    it('非 web 背景（图片/视频）不因 resize 重建', async () => {
      vi.useFakeTimers();
      document.body.innerHTML = '';
      const root = document.createElement('div');
      document.body.appendChild(root);
      setViewport(1280, 720);
      try {
        const layer = createBackgroundLayer(root);
        layer.showImage('/p.gif', false);
        setViewport(640, 360);
        window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(WEB_RESIZE_RELOAD_DELAY_MS * 3);
        expect(framesOf(root)).toHaveLength(0);
        expect(root.querySelector('.wp-bg-fill img')).not.toBeNull();
      } finally {
        resetViewport(); vi.useRealTimers();
      }
    });

    it('连续 resize 只重建一次（debounce 合并）', async () => {
      vi.useFakeTimers();
      document.body.innerHTML = '';
      const root = document.createElement('div');
      document.body.appendChild(root);
      setViewport(1280, 720);
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({} as Response);
      try {
        await setupWeb(root, fetchSpy);
        setViewport(1000, 600); window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(100);
        setViewport(1100, 700); window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(100);
        setViewport(1200, 800); window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(WEB_RESIZE_RELOAD_DELAY_MS);
        expect(framesOf(root)).toHaveLength(2); // 旧帧 + 唯一一个预载帧
      } finally {
        fetchSpy.mockRestore(); resetViewport(); vi.useRealTimers();
      }
    });

    it('预载期间切换壁纸：迟到的预载帧不落地', async () => {
      vi.useFakeTimers();
      document.body.innerHTML = '';
      const root = document.createElement('div');
      document.body.appendChild(root);
      setViewport(1280, 720);
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({} as Response);
      try {
        const { layer } = await setupWeb(root, fetchSpy);
        setViewport(900, 520);
        window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(WEB_RESIZE_RELOAD_DELAY_MS);
        const pending = framesOf(root)[1];
        layer.showImage('/p.gif', false);
        pending.dispatchEvent(new Event('load'));
        expect(framesOf(root)).toHaveLength(0);
        expect(root.querySelector('.wp-bg-fill img')).not.toBeNull();
      } finally {
        fetchSpy.mockRestore(); resetViewport(); vi.useRealTimers();
      }
    });

    it('预载超时：撤掉预载帧、保留旧帧（宁可尺寸不对也不留白）', async () => {
      vi.useFakeTimers();
      document.body.innerHTML = '';
      const root = document.createElement('div');
      document.body.appendChild(root);
      setViewport(1280, 720);
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({} as Response);
      try {
        const { frame: old } = await setupWeb(root, fetchSpy);
        setViewport(900, 520);
        window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(WEB_RESIZE_RELOAD_DELAY_MS);
        expect(framesOf(root)).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(WEB_RESIZE_RELOAD_TIMEOUT_MS);
        expect(framesOf(root)).toHaveLength(1);
        expect(framesOf(root)[0]).toBe(old);
      } finally {
        fetchSpy.mockRestore(); resetViewport(); vi.useRealTimers();
      }
    });

    it('showNone 后再 resize 不重建', async () => {
      vi.useFakeTimers();
      document.body.innerHTML = '';
      const root = document.createElement('div');
      document.body.appendChild(root);
      setViewport(1280, 720);
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({} as Response);
      try {
        const { layer } = await setupWeb(root, fetchSpy);
        layer.showNone();
        setViewport(900, 520);
        window.dispatchEvent(new Event('resize'));
        await vi.advanceTimersByTimeAsync(WEB_RESIZE_RELOAD_DELAY_MS * 3);
        expect(framesOf(root)).toHaveLength(0);
      } finally {
        fetchSpy.mockRestore(); resetViewport(); vi.useRealTimers();
      }
    });
  });

  // 文字可读性（2026-10-01，用户报告「某些壁纸文字看不清」）：设置面板可手动指定文字色，
  // 并可开文字描边（对立色阴影）——描边与背景无关，是亮暗差异大的壁纸上的兜底层。
  // 两者都写在 documentElement 的 CSS 变量上（styles.ts 的消费者就近读取，无需重写样式）。
  describe('setChatFg / setChatOutline（文字颜色与描边变量）', () => {
    const root = () => { document.body.innerHTML = ''; const el = document.createElement('div'); document.body.appendChild(el); return el; };
    const cleanup = () => {
      document.documentElement.style.removeProperty('--wp-chat-fg');
      document.documentElement.style.removeProperty('--wp-chat-outline');
    };

    it('setChatFg 写 --wp-chat-fg；空值移除变量（回主题默认）', () => {
      cleanup();
      const layer = createBackgroundLayer(root());
      layer.setChatFg('#ffffff');
      expect(document.documentElement.style.getPropertyValue('--wp-chat-fg')).toBe('#ffffff');
      layer.setChatFg('');
      expect(document.documentElement.style.getPropertyValue('--wp-chat-fg')).toBe('');
      cleanup();
    });

    it('setChatOutline 按文字色亮度写对立色阴影（亮字深边 / 暗字亮边）', () => {
      cleanup();
      const layer = createBackgroundLayer(root());
      layer.setChatOutline('#ffffff', 2);
      expect(document.documentElement.style.getPropertyValue('--wp-chat-outline')).toContain('rgba(0,0,0,');
      layer.setChatOutline('#000000', 2);
      expect(document.documentElement.style.getPropertyValue('--wp-chat-outline')).toContain('rgba(255,255,255,');
      cleanup();
    });

    it('0 档移除描边变量（默认无描边，既有观感不变）', () => {
      cleanup();
      const layer = createBackgroundLayer(root());
      layer.setChatOutline('#ffffff', 1);
      expect(document.documentElement.style.getPropertyValue('--wp-chat-outline')).not.toBe('');
      layer.setChatOutline('#ffffff', 0);
      expect(document.documentElement.style.getPropertyValue('--wp-chat-outline')).toBe('');
      cleanup();
    });

    it('无文字色 / 非法颜色时不留下任何描边值（不把任意串写进样式）', () => {
      cleanup();
      const layer = createBackgroundLayer(root());
      layer.setChatOutline('', 3);
      expect(document.documentElement.style.getPropertyValue('--wp-chat-outline')).toBe('');
      layer.setChatOutline('red;background:url(x)', 3);
      const v = document.documentElement.style.getPropertyValue('--wp-chat-outline');
      expect(v).toContain('rgba(255,255,255,');
      expect(v).not.toContain('url(');
      cleanup();
    });
  });

  // 对话区毛玻璃（2026-11-16）：只写 body 属性 + 两个强度变量；开启时文字回主题（不再按壁纸亮度反色）。
  describe('setChatGlass（文字列毛玻璃变量）', () => {
    const root = () => { document.body.innerHTML = ''; const el = document.createElement('div'); document.body.appendChild(el); return el; };
    const cleanup = () => {
      document.body.removeAttribute('data-we-glass');
      document.documentElement.style.removeProperty('--wp-glass-alpha');
      document.documentElement.style.removeProperty('--wp-glass-alpha-light');
      document.documentElement.style.removeProperty('--wp-glass-blur');
      document.documentElement.style.removeProperty('--wp-page-alpha');
      document.documentElement.style.removeProperty('--wp-page-glass-blur');
      document.documentElement.style.removeProperty('--wp-chat-fg');
      document.documentElement.style.removeProperty('--wp-chat-outline');
    };

    it('开启：挂 body[data-we-glass] 并写入强度映射（45% → alpha .479 / blur 14px）', () => {
      cleanup();
      const layer = createBackgroundLayer(root());
      layer.setChatGlass(true, 45);
      expect(document.body.hasAttribute('data-we-glass')).toBe(true);
      expect(Number(document.documentElement.style.getPropertyValue('--wp-glass-alpha'))).toBeCloseTo(0.479, 3);
      expect(Number(document.documentElement.style.getPropertyValue('--wp-glass-alpha-light'))).toBeCloseTo(0.766, 3);
      expect(document.documentElement.style.getPropertyValue('--wp-glass-blur')).toBe('14px');
      cleanup();
    });

    it('浅色专用有效底不透明度：30 档约 62%，100 档封顶 86%', () => {
      cleanup();
      const layer = createBackgroundLayer(root());
      layer.setChatGlass(true, 30);
      expect(Number(document.documentElement.style.getPropertyValue('--wp-glass-alpha'))).toBeCloseTo(0.386, 3);
      expect(Number(document.documentElement.style.getPropertyValue('--wp-glass-alpha-light'))).toBeCloseTo(0.618, 3);
      layer.setChatGlass(true, 100);
      expect(Number(document.documentElement.style.getPropertyValue('--wp-glass-alpha-light'))).toBeCloseTo(0.86, 3);
      cleanup();
    });

    it('关闭：撤掉属性与玻璃变量（样式回到零命中）', () => {
      cleanup();
      const layer = createBackgroundLayer(root());
      layer.setChatGlass(true, 45);
      layer.setChatGlass(false, 45);
      expect(document.body.hasAttribute('data-we-glass')).toBe(false);
      expect(document.documentElement.style.getPropertyValue('--wp-glass-alpha')).toBe('');
      expect(document.documentElement.style.getPropertyValue('--wp-glass-alpha-light')).toBe('');
      expect(document.documentElement.style.getPropertyValue('--wp-glass-blur')).toBe('');
      cleanup();
    });

    it('开启时 setChatFg / setChatOutline 不写反色变量，并清掉已有的值（玻璃上文字回主题）', () => {
      cleanup();
      const layer = createBackgroundLayer(root());
      document.documentElement.style.setProperty('--wp-chat-fg', '#000000');
      layer.setChatGlass(true, 45);
      expect(document.documentElement.style.getPropertyValue('--wp-chat-fg')).toBe('');
      layer.setChatFg('#ffffff');
      layer.setChatOutline('#ffffff', 2);
      expect(document.documentElement.style.getPropertyValue('--wp-chat-fg')).toBe('');
      expect(document.documentElement.style.getPropertyValue('--wp-chat-outline')).toBe('');
      cleanup();
    });

    it('关闭后 setChatFg 恢复写入（文字色重新按壁纸亮度下发）', () => {
      cleanup();
      const layer = createBackgroundLayer(root());
      layer.setChatGlass(true, 45);
      layer.setChatFg('#ffffff');
      expect(document.documentElement.style.getPropertyValue('--wp-chat-fg')).toBe('');
      layer.setChatGlass(false, 45);
      layer.setChatFg('#ffffff');
      expect(document.documentElement.style.getPropertyValue('--wp-chat-fg')).toBe('#ffffff');
      cleanup();
    });

    it('非法强度回退默认 45（不写入 NaN）', () => {
      cleanup();
      const layer = createBackgroundLayer(root());
      layer.setChatGlass(true, Number.NaN);
      expect(Number(document.documentElement.style.getPropertyValue('--wp-glass-alpha'))).toBeCloseTo(0.479, 3);
      expect(document.documentElement.style.getPropertyValue('--wp-glass-blur')).toBe('14px');
      cleanup();
    });

    it('面板页内容列（实验 B）：底色 45% / 模糊 8px 下限，关闭时一并撤掉', () => {
      cleanup();
      const layer = createBackgroundLayer(root());
      layer.setChatGlass(true, 17);
      expect(Number(document.documentElement.style.getPropertyValue('--wp-glass-alpha'))).toBeCloseTo(0.305, 3);
      expect(Number(document.documentElement.style.getPropertyValue('--wp-glass-alpha-light'))).toBeCloseTo(0.489, 3);
      expect(Number(document.documentElement.style.getPropertyValue('--wp-page-alpha'))).toBeCloseTo(0.45, 3);
      expect(document.documentElement.style.getPropertyValue('--wp-page-glass-blur')).toBe('8px');
      layer.setChatGlass(true, 90);
      expect(Number(document.documentElement.style.getPropertyValue('--wp-page-alpha'))).toBeCloseTo(0.758, 3);
      expect(document.documentElement.style.getPropertyValue('--wp-page-glass-blur')).toBe('29px');
      layer.setChatGlass(false, 90);
      expect(document.documentElement.style.getPropertyValue('--wp-glass-alpha-light')).toBe('');
      expect(document.documentElement.style.getPropertyValue('--wp-page-alpha')).toBe('');
      expect(document.documentElement.style.getPropertyValue('--wp-page-glass-blur')).toBe('');
      cleanup();
    });
  });

  // v0.8 显示效果：适配模式与 KenBurns 支持运行期切换（不重建媒体元素）。
  it('setFitMode 对当前图片/视频生效，stretch → object-fit:fill', () => {
    const layer = createBackgroundLayer(document.createElement('div'));
    layer.showImage('/a.jpg', false);
    layer.setFitMode('contain');
    expect((layer.root.querySelector('img') as HTMLImageElement).style.objectFit).toBe('contain');
    layer.setFitMode('stretch');
    expect((layer.root.querySelector('img') as HTMLImageElement).style.objectFit).toBe('fill');
  });

  it('setKenBurns 对当前图片即时增删 class', () => {
    const layer = createBackgroundLayer(document.createElement('div'));
    layer.showImage('/a.jpg', true);
    layer.setKenBurns(true);
    expect(layer.root.querySelector('img')?.classList.contains('wp-kenburns')).toBe(true);
    layer.setKenBurns(false);
    expect(layer.root.querySelector('img')?.classList.contains('wp-kenburns')).toBe(false);
  });

  // 回归（v0.8 review）：kenBurns=false 必须作为用户状态留在 layer，否则启动/回退路径的 showImage 会覆盖它。
  it('先 setKenBurns(false) 再 showImage 普通 jpg，仍不加 wp-kenburns', () => {
    const layer = createBackgroundLayer(document.createElement('div'));
    layer.setKenBurns(false); // 启动时 applySettingsToLayer 先于 select，此刻还没有图片
    layer.showImage('/a.jpg', true);
    expect(layer.root.querySelector('img')?.classList.contains('wp-kenburns')).toBe(false);
  });

  // GIF 预览以 showImage(..., false) 显示：面板开关不得把它重新打开（既有 per-wallpaper 语义）。
  it('setKenBurns(true) 不复活 GIF 预览的 Ken Burns', () => {
    const layer = createBackgroundLayer(document.createElement('div'));
    layer.showImage('/p.gif', false);
    layer.setKenBurns(true);
    expect(layer.root.querySelector('img')?.classList.contains('wp-kenburns')).toBe(false);
  });

  it('setKenBurns 对普通 jpg 仍可启停', () => {
    const layer = createBackgroundLayer(document.createElement('div'));
    layer.showImage('/a.jpg', true);
    layer.setKenBurns(false);
    expect(layer.root.querySelector('img')?.classList.contains('wp-kenburns')).toBe(false);
    layer.setKenBurns(true);
    expect(layer.root.querySelector('img')?.classList.contains('wp-kenburns')).toBe(true);
  });

  it('换壁纸后不继承上一张的 Ken Burns 许可', () => {
    const layer = createBackgroundLayer(document.createElement('div'));
    layer.showImage('/a.jpg', true);
    layer.showImage('/p.gif', false);
    layer.setKenBurns(true);
    expect(layer.root.querySelector('img')?.classList.contains('wp-kenburns')).toBe(false);
  });

  // v0.8 视频编码兜底：showVideo 三态（error = 编码不支持 / loadeddata = 可播 / 1.5s 超时）。
  it('视频 loadeddata → ok；error → unsupported', async () => {
    const layer = createBackgroundLayer(document.createElement('div'));
    const p1 = layer.showVideo('/ok.mp4');
    layer.root.querySelector('video')!.dispatchEvent(new Event('loadeddata'));
    await expect(p1).resolves.toBe('ok');

    const p2 = layer.showVideo('/bad.mp4');
    layer.root.querySelector('video')!.dispatchEvent(new Event('error'));
    await expect(p2).resolves.toBe('unsupported');
  });

  it('视频 1.5s 内无 loadeddata → timeout', async () => {
    vi.useFakeTimers();
    const layer = createBackgroundLayer(document.createElement('div'));
    const p = layer.showVideo('/slow.mp4');
    await vi.advanceTimersByTimeAsync(1600);
    await expect(p).resolves.toBe('timeout');
    vi.useRealTimers();
  });

  it('视频事件落地后清除超时定时器（不留悬挂 timer）', async () => {
    vi.useFakeTimers();
    const layer = createBackgroundLayer(document.createElement('div'));
    const p = layer.showVideo('/ok.mp4');
    layer.root.querySelector('video')!.dispatchEvent(new Event('loadeddata'));
    await expect(p).resolves.toBe('ok');
    // 视频健康采样是常驻 interval（不是悬挂的 1.5s 超时）：showNone 会 detach 后再数。
    layer.showNone();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  // 视频健康采样入口：随 <video> 生命周期 attach/detach，非视频壁纸时为 null。
  it('getVideoHealth 在视频壁纸期间非 null、切走/清空后回 null', async () => {
    const layer = createBackgroundLayer(document.createElement('div'));
    expect(layer.getVideoHealth()).toBeNull();
    const p = layer.showVideo('/ok.mp4');
    layer.root.querySelector('video')!.dispatchEvent(new Event('loadeddata'));
    await expect(p).resolves.toBe('ok');
    expect(layer.getVideoHealth()).not.toBeNull();
    layer.showImage('/a.jpg', false);
    expect(layer.getVideoHealth()).toBeNull();
  });

  // 视频壁纸声音（2026-11-04）：<video> 是否静音由 soundEnabled + 宿主/自动播放策略决定。
  // 桌面壳（dsh-app://）Electron 默认允许有声自动播放 ⇒ 直接出声；浏览器无手势先静音、首次手势解锁。
  describe('视频壁纸声音（soundEnabled / 自动播放策略）', () => {
    let playSpy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    });
    afterEach(() => { playSpy.mockRestore(); });

    const root = () => { document.body.innerHTML = ''; const el = document.createElement('div'); document.body.appendChild(el); return el; };
    const videoOf = (layer: ReturnType<typeof createBackgroundLayer>) => layer.root.querySelector('video') as HTMLVideoElement;

    it('桌面壳直接不静音；浏览器无手势先静音', () => {
      const desktop = createBackgroundLayer(root(), { desktopShell: true });
      desktop.showVideo('/v.mp4');
      expect(videoOf(desktop).muted).toBe(false);
      const browser = createBackgroundLayer(root(), { desktopShell: false });
      browser.showVideo('/v.mp4');
      expect(videoOf(browser).muted).toBe(true);
    });

    it('soundEnabled=false 时即使桌面壳也静音', () => {
      const layer = createBackgroundLayer(root(), { desktopShell: true, soundEnabled: false });
      layer.showVideo('/v.mp4');
      expect(videoOf(layer).muted).toBe(true);
    });

    it('hasAudio=false（探测到素材无音轨）不解除静音', () => {
      const layer = createBackgroundLayer(root(), { desktopShell: true });
      layer.showVideo('/v.mp4', { hasAudio: false });
      expect(videoOf(layer).muted).toBe(true);
    });

    it('silent=true（scene 降级内嵌视频）保持静音', () => {
      const layer = createBackgroundLayer(root(), { desktopShell: true });
      layer.showVideo('/fallback.mp4', { silent: true });
      expect(videoOf(layer).muted).toBe(true);
    });

    it('浏览器无手势：首次 pointerdown 解锁声音并续播', () => {
      const layer = createBackgroundLayer(root(), { desktopShell: false });
      layer.showVideo('/v.mp4');
      const video = videoOf(layer);
      expect(video.muted).toBe(true);
      window.dispatchEvent(new Event('pointerdown'));
      expect(video.muted).toBe(false);
      expect(playSpy).toHaveBeenCalled();
    });

    it('setSoundEnabled 运行期切换：关立即静音、开恢复（桌面壳）', () => {
      const layer = createBackgroundLayer(root(), { desktopShell: true });
      layer.showVideo('/v.mp4');
      layer.setSoundEnabled(false);
      expect(videoOf(layer).muted).toBe(true);
      layer.setSoundEnabled(true);
      expect(videoOf(layer).muted).toBe(false);
    });

    it('切走/清空后不再响应手势（监听已摘除）', () => {
      const layer = createBackgroundLayer(root(), { desktopShell: false });
      layer.showVideo('/v.mp4');
      const video = videoOf(layer);
      layer.showNone();
      window.dispatchEvent(new Event('pointerdown'));
      expect(video.muted).toBe(true);
    });

    it('音量：默认 1，setVolume 运行期改视频音量并 clamp 0-1', () => {
      const layer = createBackgroundLayer(root(), { desktopShell: true });
      layer.showVideo('/v.mp4');
      const video = videoOf(layer);
      expect(video.volume).toBe(1);
      layer.setVolume(0.4);
      expect(video.volume).toBe(0.4);
      layer.setVolume(2);
      expect(video.volume).toBe(1);
      layer.setVolume(-1);
      expect(video.volume).toBe(0);
    });

    it('创建时可注入初始音量：showVideo 直接应用', () => {
      const layer = createBackgroundLayer(root(), { desktopShell: true, volume: 0.5 });
      layer.showVideo('/v.mp4');
      expect(videoOf(layer).volume).toBe(0.5);
    });
  });

  // web 壁纸声音（2026-11-04）：宿主无法访问跨源 iframe 的 DOM ⇒ 通过 postMessage 让 host 注入的
  // shim 控制页内 <audio>/<video> 的 muted/volume（协议见 shared/web-audio-shim.ts）。
  describe('web 壁纸声音下发（__wpSound）', () => {
    it('showWeb 后下发当前开关/音量；shim 晚到会重发；运行期变更再下发', async () => {
      vi.useFakeTimers();
      document.body.innerHTML = '';
      const root = document.createElement('div');
      document.body.appendChild(root);
      const post = vi.fn();
      const fakeWin = { postMessage: post, addEventListener() {}, removeEventListener() {} } as any;
      const getter = vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(fakeWin);
      const g = globalThis as { __DSH_TRANSPORT__?: unknown };
      g.__DSH_TRANSPORT__ = { streamBaseUrl: 'http://127.0.0.1:19387' };
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(companionResponse());
      try {
        const layer = createBackgroundLayer(root, { soundEnabled: true, volume: 1, desktopShell: true });
        layer.showWeb('/wallpapers/web/9/index.html');
        await flushMicrotasks();
        // attach 时的首条消息可能早于 iframe 内 shim 安装而丢失 ⇒ 后续定时重发兜底。
        expect(post).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(600);
        expect(post.mock.calls.length).toBeGreaterThanOrEqual(3);
        expect(post).toHaveBeenLastCalledWith({ __wpSound: 1, enabled: true, volume: 1 }, '*');
        layer.setSoundEnabled(false);
        expect(post).toHaveBeenLastCalledWith({ __wpSound: 1, enabled: false, volume: 1 }, '*');
        layer.setVolume(0.4);
        expect(post).toHaveBeenLastCalledWith({ __wpSound: 1, enabled: false, volume: 0.4 }, '*');
        layer.showNone();
      } finally {
        getter.mockRestore();
        fetchSpy.mockRestore();
        delete g.__DSH_TRANSPORT__;
        vi.useRealTimers();
      }
    });
  });
});
