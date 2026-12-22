import { describe, expect, it } from 'vitest';
import {
  resolveBackground,
  alternateLoopbackOrigin,
  webFrameSpec,
  planWebFrameOrigin,
  readTransportOrigin,
  parseCompanionOrigin,
  companionWebFrameSpec,
  WEB_ORIGIN_FETCH_TIMEOUT_MS,
} from '../src/client/background-layer.js';

const base = { previewUrl: '/p.png', hasPreviewGif: false, hasScene: false } as any;

describe('resolveBackground', () => {
  it('scene with hasScene prefers scene plan', () => {
    const plan = resolveBackground({ ...base, id: '1', type: 'scene', hasScene: true });
    expect(plan.kind).toBe('scene');
  });
  it('video uses video plan with file url', () => {
    const plan = resolveBackground({ ...base, id: '2', type: 'video', file: 'scene.mp4', hasPreviewGif: true });
    expect(plan).toEqual({ kind: 'video', url: '/wallpapers/media/2/file' });
  });
  it('image plan for scene without pkg and for unknown', () => {
    expect(resolveBackground({ ...base, id: '3', type: 'scene', hasScene: false }).kind).toBe('image');
    expect(resolveBackground({ ...base, id: '4', type: 'unknown' }).kind).toBe('image');
  });
  it('unknown with hasScene prefers scene plan (project.json 无 type 但含 scene.pkg)', () => {
    const plan = resolveBackground({ ...base, id: '8', type: 'unknown', hasScene: true });
    expect(plan).toEqual({ kind: 'scene', wallpaperId: '8', sceneEntry: 'scene.json' });
  });
  it('scene 入口名随 plan 下发（自定义入口 / 缺省 scene.json）', () => {
    expect(resolveBackground({ ...base, id: 's1', type: 'scene', hasScene: true, sceneEntry: 'gifscene.json' }))
      .toEqual({ kind: 'scene', wallpaperId: 's1', sceneEntry: 'gifscene.json' });
    expect(resolveBackground({ ...base, id: 's2', type: 'scene', hasScene: true }))
      .toEqual({ kind: 'scene', wallpaperId: 's2', sceneEntry: 'scene.json' });
  });
  it('web type uses web plan with iframe url', () => {
    const plan = resolveBackground({ ...base, id: '9', type: 'web' });
    expect(plan).toEqual({ kind: 'web', url: '/wallpapers/web/9/index.html' });
  });
  it('web 入口跟随 project.json.file（非 index.html 的入口否则恒 404）', () => {
    // 实测样本 3818900270 荷塘观鱼 2.2完整版：file=wallpaper.html，写死 index.html 时 iframe 404 空白
    expect(resolveBackground({ ...base, id: '10', type: 'web', file: 'wallpaper.html' }))
      .toEqual({ kind: 'web', url: '/wallpapers/web/10/wallpaper.html' });
    expect(resolveBackground({ ...base, id: '11', type: 'web', file: 'sub/page.html' }))
      .toEqual({ kind: 'web', url: '/wallpapers/web/11/sub/page.html' });
    expect(resolveBackground({ ...base, id: '12', type: 'web', file: 'sub\\page.html' }))
      .toEqual({ kind: 'web', url: '/wallpapers/web/12/sub/page.html' });
  });
  it('web 入口非法 / 越界 / 空值回退 index.html（不得拼出宿主其它路由）', () => {
    for (const file of ['', '   ', '..', '../x.html', '..\\x.html', '/etc/passwd', 'C:\\x.html', 'a b.html', 'a?b.html']) {
      expect(resolveBackground({ ...base, id: '13', type: 'web', file }))
        .toEqual({ kind: 'web', url: '/wallpapers/web/13/index.html' });
    }
  });
  it('gif preview sets kenBurns false, jpg sets true', () => {
    const gif = resolveBackground({ ...base, id: '5', type: 'unknown', hasPreviewGif: true, previewUrl: '/wallpapers/media/5/preview' });
    expect(gif).toEqual({ kind: 'image', url: '/wallpapers/media/5/preview', kenBurns: false });
    const jpg = resolveBackground({ ...base, id: '6', type: 'unknown', hasPreviewGif: false, previewUrl: '/wallpapers/media/6/preview' });
    expect(jpg).toEqual({ kind: 'image', url: '/wallpapers/media/6/preview', kenBurns: true });
  });
  it('none plan when no preview url', () => {
    expect(resolveBackground({ ...base, id: '7', type: 'unknown', previewUrl: '' }).kind).toBe('none');
  });
  it('自定义图片用原图铺满（不退回 preview 缩略图）', () => {
    const plan = resolveBackground({
      ...base, id: 'local-aaa', type: 'image', source: 'custom',
      fileUrl: '/wallpapers/local/local-aaa/file', previewUrl: '/wallpapers/local/local-aaa/file',
    } as any);
    expect(plan).toEqual({ kind: 'image', url: '/wallpapers/local/local-aaa/file', kenBurns: false });
  });

  it('自定义图片优先原图（preview 与之不同时仍用 fileUrl）', () => {
    const plan = resolveBackground({
      ...base, id: 'local-ccc', type: 'image', source: 'custom',
      fileUrl: '/wallpapers/local/local-ccc/file', previewUrl: '/wallpapers/local/local-ccc/preview',
    } as any);
    expect(plan).toEqual({ kind: 'image', url: '/wallpapers/local/local-ccc/file', kenBurns: false });
  });

  it('自定义视频用 fileUrl（不再按 id 拼 /media）', () => {
    const plan = resolveBackground({
      ...base, id: 'local-bbb', type: 'video', file: 'clip.mp4', source: 'custom',
      fileUrl: '/wallpapers/local/local-bbb/file', previewUrl: '',
    } as any);
    expect(plan).toEqual({ kind: 'video', url: '/wallpapers/local/local-bbb/file' });
  });

  it('workshop 视频（无 fileUrl）仍拼 /media/<id>/file —— 零回归', () => {
    const plan = resolveBackground({ ...base, id: '2', type: 'video', file: 'scene.mp4' } as any);
    expect(plan).toEqual({ kind: 'video', url: '/wallpapers/media/2/file' });
  });

  it('workshop 的 image 类型（无 fileUrl）仍走 previewUrl —— 零回归', () => {
    const plan = resolveBackground({ ...base, id: '3', type: 'image', previewUrl: '/p3.png' } as any);
    expect(plan).toEqual({ kind: 'image', url: '/p3.png', kenBurns: true });
  });
});

describe('alternateLoopbackOrigin', () => {
  it('回环主机名互换（含 IPv6 写法），非回环返回 null', () => {
    expect(alternateLoopbackOrigin({ protocol: 'http:', hostname: 'localhost', port: '3080' })).toBe('http://127.0.0.1:3080');
    expect(alternateLoopbackOrigin({ protocol: 'http:', hostname: '127.0.0.1', port: '3080' })).toBe('http://localhost:3080');
    expect(alternateLoopbackOrigin({ protocol: 'http:', hostname: '[::1]', port: '3080' })).toBe('http://localhost:3080');
    expect(alternateLoopbackOrigin({ protocol: 'http:', hostname: '192.168.1.5', port: '3080' })).toBeNull();
    expect(alternateLoopbackOrigin({ protocol: 'https:', hostname: 'example.com', port: '' })).toBeNull();
  });
});

describe('webFrameSpec', () => {
  const loc = { protocol: 'http:', hostname: '127.0.0.1', port: '3080' };
  it('另一主机名可达：跨源承载壁纸，保留 allow-same-origin（否则 WebGL 贴图被判定跨源）', () => {
    expect(webFrameSpec('/wallpapers/web/9/index.html', loc, 'http://localhost:3080')).toEqual({
      url: 'http://localhost:3080/wallpapers/web/9/index.html',
      sandbox: 'allow-scripts allow-same-origin',
    });
  });
  it('另一主机名不可达：退回同源 + 纯 allow-scripts（隔离优先）', () => {
    expect(webFrameSpec('/wallpapers/web/9/index.html', loc, null)).toEqual({
      url: 'http://127.0.0.1:3080/wallpapers/web/9/index.html',
      sandbox: 'allow-scripts',
    });
  });
});

describe('companion origin parsing', () => {
  const origin = `http://127.0.0.1:41234/w/${'a'.repeat(43)}`;
  it('接受 v1 的回环伴生源地址并原样返回', () => {
    expect(parseCompanionOrigin({ version: 1, baseUrl: origin })).toBe(origin);
  });
  it('拒绝错误版本、非 http/127.0.0.1、缺端口、凭据、query/hash 或短 capability', () => {
    for (const bad of [
      null, {}, { version: 2, baseUrl: origin },
      { version: 1, baseUrl: origin.replace('http:', 'https:') },
      { version: 1, baseUrl: origin.replace('127.0.0.1', 'localhost') },
      { version: 1, baseUrl: origin.replace('127.0.0.1', '127.0.0.2') },
      { version: 1, baseUrl: 'http://127.0.0.1/w/' + 'a'.repeat(43) },
      { version: 1, baseUrl: origin.replace('127.0.0.1', 'u:p@127.0.0.1') },
      { version: 1, baseUrl: origin.replace('127.0.0.1', 'u@127.0.0.1') },
      { version: 1, baseUrl: origin + '?' },
      { version: 1, baseUrl: origin + '?x=1' },
      { version: 1, baseUrl: origin + '#' },
      { version: 1, baseUrl: origin + '#x' },
      { version: 1, baseUrl: `http://127.0.0.1:41234/w/${'a'.repeat(42)}` },
      { version: 1, baseUrl: `http://127.0.0.1:41234/w/${'a'.repeat(44)}` },
      { version: 1, baseUrl: `http://127.0.0.1:41234/w/${'a'.repeat(42)}!` },
      { version: 1, baseUrl: origin + '/extra' },
      { version: 1, baseUrl: origin + '/' },
      { version: 1, baseUrl: origin.replace('/w/', '/wallpapers/') },
      { version: 1, baseUrl: 42 },
      { version: '1', baseUrl: origin },
      'not-an-object',
    ]) expect(parseCompanionOrigin(bad)).toBeNull();
  });
  it('把同源相对 web URL 映射为绝对伴生源规格，保留 allow-same-origin', () => {
    expect(companionWebFrameSpec(origin, '/wallpapers/web/9/index.html')).toEqual({
      url: `${origin}/9/index.html`, sandbox: 'allow-scripts allow-same-origin',
    });
    expect(companionWebFrameSpec(`${origin}/`, '/wallpapers/web/9/index.html')).toEqual({
      url: `${origin}/9/index.html`, sandbox: 'allow-scripts allow-same-origin',
    });
    expect(companionWebFrameSpec(origin, '/wallpapers/web/9/sub/page.html')).toEqual({
      url: `${origin}/9/sub/page.html`, sandbox: 'allow-scripts allow-same-origin',
    });
    expect(companionWebFrameSpec(origin, 'https://evil.test/index.html')).toBeNull();
    expect(companionWebFrameSpec(origin, '/wallpapers/companion-origin')).toBeNull();
    expect(companionWebFrameSpec(origin, '/wallpapers/web/')).toBeNull();
  });
  it('控制请求超时固定为 1500ms', () => {
    expect(WEB_ORIGIN_FETCH_TIMEOUT_MS).toBe(1500);
  });
});

// 桌面壳（DeepSeek Harness 桌面版）用自定义协议 dsh-app://app 承载 GUI：页面本身没有可互换的
// 回环主机名，若不另找 origin 就会落到 opaque origin 沙箱 ⇒ 依赖 WebGL 贴图的 web 壁纸整片空白
// （AGENT.md §5.30/§7，用户报告 3789244610 Night City Rain）。桌面壳通过官方接缝
// `globalThis.__DSH_TRANSPORT__.streamBaseUrl` 提供其拥有 Host 的 HTTP origin。
describe('readTransportOrigin', () => {
  it('读取 streamBaseUrl 并规范化成 origin', () => {
    expect(readTransportOrigin({ __DSH_TRANSPORT__: { streamBaseUrl: 'http://127.0.0.1:19387' } }))
      .toBe('http://127.0.0.1:19387');
    expect(readTransportOrigin({ __DSH_TRANSPORT__: { streamBaseUrl: 'http://127.0.0.1:19387/?token=x' } }))
      .toBe('http://127.0.0.1:19387');
  });
  it('缺失、非字符串、非 http(s) 一律返回 null', () => {
    expect(readTransportOrigin({})).toBeNull();
    expect(readTransportOrigin({ __DSH_TRANSPORT__: {} })).toBeNull();
    expect(readTransportOrigin({ __DSH_TRANSPORT__: { streamBaseUrl: 42 } })).toBeNull();
    expect(readTransportOrigin({ __DSH_TRANSPORT__: { streamBaseUrl: 'file:///tmp/x' } })).toBeNull();
    expect(readTransportOrigin({ __DSH_TRANSPORT__: { streamBaseUrl: 'not a url' } })).toBeNull();
  });
});

describe('planWebFrameOrigin', () => {
  const desktop = { protocol: 'dsh-app:', hostname: 'app', port: '' };
  it('桌面壳页面用宿主 HTTP origin 承载（否则 WebGL 贴图必被判定跨源）', () => {
    expect(planWebFrameOrigin(desktop, 'http://127.0.0.1:19387'))
      .toEqual({ kind: 'transport', origin: 'http://127.0.0.1:19387' });
  });
  it('宿主 origin 与页面同源时不采用（iframe 必须与宿主页跨源）', () => {
    expect(planWebFrameOrigin({ protocol: 'http:', hostname: '127.0.0.1', port: '19387' }, 'http://127.0.0.1:19387'))
      .toEqual({ kind: 'probe', alternate: 'http://localhost:19387' });
  });
  it('web 版（回环页、无 transport）维持另一回环主机名探活，路径不变', () => {
    expect(planWebFrameOrigin({ protocol: 'http:', hostname: 'localhost', port: '3080' }, null))
      .toEqual({ kind: 'probe', alternate: 'http://127.0.0.1:3080' });
  });
  it('非回环页且无 transport：退回 opaque origin 兜底（局域网/隧道访问的既有降级）', () => {
    expect(planWebFrameOrigin({ protocol: 'http:', hostname: '192.168.1.5', port: '3080' }, null))
      .toEqual({ kind: 'fallback' });
  });
});



describe('resolveBackground：preset 壁纸（v0.9）', () => {
  it('preset 且 hasScene（依赖目录有 scene.pkg）→ scene 计划（渲染键 = preset 自身 id，host 解析依赖资源）', () => {
    const plan = resolveBackground({ ...base, id: '200', type: 'preset', hasScene: true, presetOf: '100' });
    expect(plan).toEqual({ kind: 'scene', wallpaperId: '200', sceneEntry: 'scene.json' });
  });
  it('preset 但依赖缺失（hasScene=false）→ preview 图', () => {
    expect(resolveBackground({ ...base, id: '201', type: 'preset', hasScene: false }).kind).toBe('image');
  });
});
