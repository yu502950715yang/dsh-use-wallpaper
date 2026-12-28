// 真实 Chromium 计算样式验证：DSH 0.4.0-rc.1 插件页改版后的壁纸可读性补底（2026-12-27）。
//
// 自起 http server + headless Edge（不依赖 DSH token），用 **DSH 真实样式**（从 app.asar 现场提取的
// 主题 token CSS + PluginManagerPage / MyPluginsWorkspace / UnifiedPluginDetail 的 CSS module）与
// **插件真实 CSS**（esbuild 打包 src/client/styles.ts 导出的 WALLPAPER_CSS）渲染新版插件页的真实 DOM 层级：
//   ?plugin=1&theme=dark|light   有壁纸的「我的」工作区：统一表面挂在滚动容器；顶栏保持吸顶透明、滚动内容靠 clip-path 裁掉（无模糊/无叠色）；隐藏居中毛玻璃带
//   ?plugin=1&theme=dark|light&workspace=0  贡献 tab（插件市场 / 发现）列表：与「我的」同一套统一表面 / 透明吸顶 / 裁剪 / 无毛玻璃带
//   ?plugin=1&theme=light&workspace=0&subpage=1  贡献 tab 详情（tabPage，宿主此时不渲染顶栏）：统一表面 / 无毛玻璃带
//   ?plugin=0&theme=light        无壁纸对照：工作区仍透明（插件不改变原生页面）
// 用法：node e2e/verify/verify-plugin-workspace.mjs [--port=9825] [--cdp-port=9242] [--asar=<path>]
// 退出码：0 = 全部判据通过；1 = 有判据失败或脚本异常（可作 CI 门禁）。
import { createServer } from 'node:http';
import { writeFileSync, mkdirSync, openSync, readSync, closeSync, existsSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import { REPO, OUT_DIR, httpPort, cdpPort, resolveEdgePath, TIMEOUT_MS, argOf } from '../config.mjs';

const OUT = join(OUT_DIR, 'plugin-workspace');
mkdirSync(OUT, { recursive: true });
const PROFILE = join(OUT, `.edge-pw-${process.pid}`);
const PORT = httpPort(9825);
const CDP_PORT = cdpPort(9242);
const ASAR = argOf('asar', process.env.DSH_ASAR ?? 'E:/DeepseekHarness/resources/app.asar');
if (!existsSync(ASAR)) throw new Error(`找不到 DSH 的 app.asar：${ASAR}（可用 --asar=<path> 或 DSH_ASAR 指定）`);

const DSH = 'dsh/node_modules/@deepseek-ai';

// ── 极简 asar 读取（只取需要的几个文件） ──
const fd = openSync(ASAR, 'r');
const head = Buffer.alloc(16);
readSync(fd, head, 0, 16, 0);
const base = 8 + head.readUInt32LE(4);
const hb = Buffer.alloc(head.readUInt32LE(12));
readSync(fd, hb, 0, hb.length, 16);
const asarHeader = JSON.parse(hb.toString('utf8').replace(/\0+$/, ''));

function entryOf(path) {
  let cur = asarHeader;
  for (const seg of path.split('/')) {
    if (!cur.files?.[seg]) throw new Error(`asar 内缺文件：${path}`);
    cur = cur.files[seg];
  }
  return cur;
}
function textOf(path) {
  const e = entryOf(path);
  const buf = Buffer.alloc(e.size);
  readSync(fd, buf, 0, e.size, base + Number(e.offset));
  return buf.toString('utf8');
}

// 0.4.0 起前端产物的 CSS 统一放在 `meta:()=>({ stylesheets: { "src/...css": { text: context => `...` } } })`。
function stylesheetsOf(js) {
  const out = {};
  const marker = 'stylesheets:{';
  const mi = js.indexOf(marker);
  if (mi < 0) return out;
  const re = /"([^"]+\.css)":\{text:context=>`/g;
  re.lastIndex = mi + marker.length;
  let m;
  while ((m = re.exec(js)) !== null) {
    let i = re.lastIndex;
    let raw = '';
    while (i < js.length) {
      const ch = js[i];
      if (ch === '\\') { raw += js.slice(i, i + 2); i += 2; continue; }
      if (ch === '`') break;
      raw += ch; i++;
    }
    out[m[1]] = raw;
    re.lastIndex = i + 1;
  }
  return out;
}

// DSH 主题 token CSS（design-platform.css 等全部 stylesheet，含 body 深/浅主题变量）
const themeJs = textOf(`${DSH}/dsh-client-ui-theme/lib/client.js`);
const themeSheets = stylesheetsOf(themeJs);
const themeCss = Object.values(themeSheets).join('\n');
if (!themeCss) throw new Error('主题 client.js 里没有提取到任何 stylesheet（DSH 打包格式变了？）');

// 插件管理页（0.4.0-rc.1 新版）：CSS module 文本与类名映射都在 client.js 的 meta/stylesheets 里
const pmJs = textOf(`${DSH}/dsh-client-ui-plugin-manager/lib/client.js`);
const pmSheets = stylesheetsOf(pmJs);
const moduleCss = (file) => {
  const css = pmSheets[`src/client/${file}.module.css`];
  if (!css) throw new Error(`插件管理页产物里找不到 ${file}.module.css（DSH 版本变了？）`);
  return css;
};
const pageCss = moduleCss('PluginManagerPage');
const workspaceCss = moduleCss('MyPluginsWorkspace');
const unifiedCss = moduleCss('UnifiedPluginDetail');

const classesOf = (name) => {
  const at = pmJs.indexOf(`var ${name}=`);
  const end = pmJs.indexOf('}', at);
  const body = pmJs.slice(at, end);
  const map = {};
  for (const m of body.matchAll(/"([\w-]+)":`([^`]+)`/g)) map[m[1]] = m[2];
  return map;
};
const pm = classesOf('PluginManagerPage_module_css_default');
const mw = classesOf('MyPluginsWorkspace_module_css_default');
const ud = classesOf('UnifiedPluginDetail_module_css_default');

// 插件真实 CSS：esbuild 打包 styles.ts 后 import，直接拿导出常量（不用正则抓模板串）
const built = await esbuild.build({
  entryPoints: [join(REPO, 'src/client/styles.ts')],
  bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
});
const stylesTmp = join(OUT, 'styles.bundle.mjs');
writeFileSync(stylesTmp, built.outputFiles[0].text);
const { WALLPAPER_CSS } = await import(pathToFileURL(stylesTmp).href);

// 真实滚动同步模块：打包成 IIFE，页面加载后像客户端一样安装。
const clipBuilt = await esbuild.build({
  entryPoints: [join(REPO, 'src/client/plugin-page-clip.ts')],
  bundle: true, format: 'iife', globalName: '__wpPluginPageClip', platform: 'browser', write: false, logLevel: 'silent',
});
const pluginPageClipJs = clipBuilt.outputFiles[0].text;

// ── 页面：新版插件页 DOM 层级（类名/属性取自 0.4.0-rc.1 源码，哈希类名从产物实时读取） ──
const page = ({ plugin, theme, compact = false, workspace = true, subpage = false, glass }) => {
  const glassOn = glass ?? plugin;
  const body = [
    theme === 'dark' ? 'data-ds-dark-theme' : '',
    plugin ? 'data-we-wallpaper' : '',
    glassOn ? 'data-we-glass' : '',
  ].filter(Boolean).join(' ');
  const workspaceMarkup = `
    <div class="${mw.workspace} ${pm.myWorkspace}" ${compact ? 'data-compact' : ''}>
      <div class="${mw.navigationShell}" ${compact ? 'data-mobile' : ''}>
        <nav class="${mw.navigation}" ${compact ? 'data-mobile' : ''}>
          <div class="${mw.searchHeader}"><div class="${mw.searchField}"><input class="${mw.searchInput}" placeholder="搜索插件名称"></div></div>
          <div class="${mw.scrollList}" data-plugin-scroll-list>
            <section class="${mw.group}" data-mine-group="installed">
              <div class="${mw.groupHeader}"><h2 class="${mw.heading}">已安装</h2></div>
              <div class="${mw.entries}">
                <div class="${mw.entryRow}" data-plugin-package="dsh-cost-meter">
                  <button class="${mw.entry}" aria-current="page"><span class="${mw.entryTitle}"><span class="${mw.label}">费用计量</span></span></button>
                </div>
              </div>
            </section>
          </div>
        </nav>
      </div>
      <div class="${mw.detailPane}">
        ${compact ? `<div class="${mw.mobileBar}"><button class="${mw.back}">返回插件列表</button></div>` : ''}
        <div class="${mw.content}">
          <div class="${ud.detail}" data-plugin-detail="dsh-cost-meter">
            <div class="${ud.hero}">
              <div class="${ud.identity}">
                <div class="${ud.headingRow}"><h3>费用计量 (dsh-cost-meter)</h3></div>
                <p class="${ud.description}">按会话统计 token 与成本</p>
              </div>
            </div>
            <div class="${ud.sectionNavigation}"><div class="${ud.tabs}">设置 / 概述</div></div>
            <div class="${ud.columns}">
              <div class="${ud.main}">
                <section class="${ud.section}">设置内容</section>
                <section class="${pm.detailSection}" data-plugin-rows>
                  <div class="${pm.sectionHead}"><h4 class="${pm.sectionTitle}">包含的组件</h4></div>
                  <ul class="${pm.rows}">
                    <li class="${pm.row}" data-plugin-row="cost-meter">费用计量</li>
                    <li class="${pm.row}" data-plugin-row="cost-meter-view">费用统计视图</li>
                  </ul>
                </section>
              </div>
              <aside class="${ud.rail}"><section data-plugin-versions>版本信息</section></aside>
            </div>
          </div>
          <div aria-hidden="true" style="height:1800px"></div>
        </div>
      </div>
    </div>`;
  const contributedMarkup = subpage
    ? `<div class="${pm.tabPage}">
        <div class="${pm.detailTop}"><button class="${pm.crumb}">← 插件市场</button></div>
        <div aria-hidden="true" style="height:1800px">插件市场详情</div>
      </div>`
    : `<div class="${pm.tabPanel}"><div aria-hidden="true" style="height:1800px">插件市场内容</div></div>`;
  const showBar = !(workspace === false && subpage);
  return `<!doctype html><html><head><meta charset="utf-8">
<style>${themeCss}</style>
<style>${pageCss}</style>
<style>${workspaceCss}</style>
<style>${unifiedCss}</style>
${plugin ? `<style>${WALLPAPER_CSS}</style>` : ''}
<style>html,body{margin:0;height:100%}#root,.mainPanel{height:100%}</style>
</head>
<body ${body}>
<div id="root">
<main class="mainPanel" data-global-panel>
<section class="${pm.page}" data-plugin-panel>
  <div class="${pm.pageBody}" data-plugin-body>
    ${showBar ? `<div class="${pm.pageBar} ${pm.pageBarWorkspace} ${pm.pageBarWithTabs}" data-plugin-bar>
      <header class="${pm.pageHead}">
        <h1 class="${pm.pageTitle}" data-plugin-header-part="title">插件</h1>
        <div class="${pm.pageTabs}" data-plugin-header-part="tabs">我的 / 插件市场 / 发现</div>
      </header>
    </div>` : ''}
    ${workspace ? workspaceMarkup : contributedMarkup}
  </div>
</section>
</main>
</div>
<script>${pluginPageClipJs}</script>
<script>window.__wpPluginPageClip.installPluginPageClip(document)</script>
</body></html>`;
};

const server = createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const plugin = u.searchParams.get('plugin') === '1';
  const theme = u.searchParams.get('theme') === 'dark' ? 'dark' : 'light';
  const compact = u.searchParams.get('compact') === '1';
  const workspace = u.searchParams.get('workspace') !== '0';
  const subpage = u.searchParams.get('subpage') === '1';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(page({ plugin, theme, compact, workspace, subpage }));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let edge, ws, msgId = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++msgId;
  pending.set(id, { resolve: res, reject: rej });
  ws.send(JSON.stringify({ id, method, params }));
});

const PROBE = `(() => {
  const q = (sel) => document.querySelector(sel);
  const prop = (sel, p) => q(sel) ? getComputedStyle(q(sel))[p] : '(missing)';
  const pseudo = (sel, p) => q(sel) ? getComputedStyle(q(sel), '::before')[p] : '(missing)';
  const ws = '[data-plugin-panel] [data-plugin-body] > [class*="myWorkspace"]';
  const tabPanel = '[data-plugin-panel] [data-plugin-body] > [class*="tabPanel"]';
  const tabPage = '[data-plugin-panel] [data-plugin-body] > [class*="tabPage"]';
  const content = q('[data-plugin-panel] [data-plugin-body] > :is([class*="myWorkspace"], [class*="tabPanel"], [class*="tabPage"])');
  const bar = '[data-plugin-panel] [data-plugin-body] > [data-plugin-bar][class*="pageBarWorkspace"]';
  const main = '[class*="mainPanel"][data-global-panel]';
  const body = q('[data-plugin-panel] [data-plugin-body]');
  return JSON.stringify({
    bodyClass: document.body.getAttributeNames().join(','),
    hasWorkspace: !!q(ws),
    hasTabPanel: !!q(tabPanel),
    hasTabPage: !!q(tabPage),
    hasBar: !!q(bar),
    hasContent: !!content,
    scrollTop: body ? body.scrollTop : null,
    surfaceBg: prop('[data-plugin-panel] [data-plugin-body]', 'backgroundColor'),
    surfaceRadius: prop('[data-plugin-panel] [data-plugin-body]', 'borderRadius'),
    contentClip: content ? getComputedStyle(content).clipPath : '(missing)',
    barBg: prop(bar, 'backgroundColor'),
    barPosition: prop(bar, 'position'),
    barTop: q(bar) ? Math.round(q(bar).getBoundingClientRect().top) : null,
    barContainerType: prop(bar, 'containerType'),
    barContainerName: prop(bar, 'containerName'),
    barOverlayBg: pseudo(bar, 'backgroundColor'),
    barOverlayFilter: pseudo(bar, 'backdropFilter'),
    glassBandDisplay: pseudo(main, 'display'),
    searchHeaderBg: prop('[class*="navigationShell"] [class*="searchHeader"]', 'backgroundColor'),
    mobileBarBg: prop('[data-plugin-panel] [class*="mobileBar"]', 'backgroundColor'),
    entryColor: prop('[data-plugin-package] [class*="entry"]', 'color'),
    titleBg: prop('[data-plugin-bar][class*="pageBarWorkspace"] [class*="pageTitle"]', 'backgroundColor'),
    rowBg: prop('[data-plugin-rows] li[data-plugin-row]', 'backgroundColor'),
    rowPaddingTop: prop('[data-plugin-rows] li[data-plugin-row]', 'paddingTop'),
    rowPaddingLeft: prop('[data-plugin-rows] li[data-plugin-row]', 'paddingLeft'),
    rowRadius: prop('[data-plugin-rows] li[data-plugin-row]', 'borderRadius'),
    rowsHeadBg: prop('[data-plugin-rows] [class*="sectionHead"]', 'backgroundColor'),
  });
})()`;

async function measure(query) {
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/?${query}` });
  await sleep(500);
  const read = async () => {
    const r = await send('Runtime.evaluate', { expression: PROBE, returnByValue: true });
    if (r.exceptionDetails) throw new Error('probe failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return JSON.parse(r.result.value);
  };
  const rest = await read();
  if (rest.hasContent) {
    await send('Runtime.evaluate', { expression: `document.querySelector('[data-plugin-panel] [data-plugin-body]').scrollTop = 320` });
    await sleep(350);
    const scrolled = await read();
    rest.scrolledScrollTop = scrolled.scrollTop;
    rest.scrolledBarBg = scrolled.barBg;
    rest.scrolledOverlayBg = scrolled.barOverlayBg;
    rest.scrolledBarTop = scrolled.barTop;
    rest.scrolledBarPosition = scrolled.barPosition;
    rest.scrolledOverlayFilter = scrolled.barOverlayFilter;
    rest.scrolledContentClip = scrolled.contentClip;
  }
  return rest;
}

try {
  await new Promise((r) => server.listen(PORT, r));
  console.log(`harness server: http://127.0.0.1:${PORT}/`);

  edge = spawn(resolveEdgePath(), [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${PROFILE}`,
    '--no-first-run', '--no-default-browser-check', '--mute-audio', '--window-size=1280,800',
    '--enable-unsafe-swiftshader', '--disable-gpu-sandbox', 'about:blank',
  ], { stdio: 'ignore' });

  const t0 = Date.now();
  while (Date.now() - t0 < TIMEOUT_MS) {
    try { const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`); if (r.ok) break; } catch {}
    await sleep(400);
  }
  const target = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()).find((t) => t.type === 'page');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP WebSocket 连接失败')); });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const p = pending.get(m.id); if (p) { pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } }
  };
  await send('Page.enable'); await send('Runtime.enable');

  const dark = await measure('plugin=1&theme=dark');
  const light = await measure('plugin=1&theme=light');
  const compact = await measure('plugin=1&theme=light&compact=1');
  const native = await measure('plugin=0&theme=light');
  const tabPanelLight = await measure('plugin=1&theme=light&workspace=0');
  const tabPanelDark = await measure('plugin=1&theme=dark&workspace=0');
  const tabDetail = await measure('plugin=1&theme=light&workspace=0&subpage=1');
  console.log('\n--- dark (plugin=1) ---', JSON.stringify(dark));
  console.log('\n--- light (plugin=1) ---', JSON.stringify(light));
  console.log('\n--- compact light (plugin=1) ---', JSON.stringify(compact));
  console.log('\n--- native light (plugin=0) ---', JSON.stringify(native));
  console.log('\n--- tabPanel light (plugin=1, 贡献 tab) ---', JSON.stringify(tabPanelLight));
  console.log('\n--- tabPanel dark (plugin=1, 贡献 tab) ---', JSON.stringify(tabPanelDark));
  console.log('\n--- tabDetail light (plugin=1, tabPage) ---', JSON.stringify(tabDetail));

  const checks = [
    ['深色 + 壁纸：统一表面挂在 pageBody 上，深色半透明底 rgba(16, 18, 24, 0.62)',
      dark.surfaceBg === 'rgba(16, 18, 24, 0.62)'],
    ['深色 + 壁纸：顶栏自身透明、保留原生吸顶，底由统一表面提供；静止无模糊覆盖层',
      dark.barBg === 'rgba(0, 0, 0, 0)' && dark.barOverlayBg === 'rgba(0, 0, 0, 0)' && dark.barOverlayFilter === 'none'
      && dark.barPosition === 'sticky' && dark.barTop === 0
      && dark.barContainerType === 'inline-size' && dark.barContainerName.includes('plugin-page-bar')
      && dark.contentClip.startsWith('inset(0')],
    ['深色 + 壁纸：向下滚动后顶栏仍吸顶（top=0），透明无覆盖层、无模糊；工作区内容被裁到顶栏下方',
      dark.scrolledScrollTop > 0 && Math.abs(dark.scrolledBarTop) <= 1 && dark.scrolledBarPosition === 'sticky'
      && dark.scrolledBarBg === 'rgba(0, 0, 0, 0)' && dark.scrolledOverlayBg === 'rgba(0, 0, 0, 0)'
      && dark.scrolledOverlayFilter === 'none'
      && typeof dark.scrolledContentClip === 'string' && dark.scrolledContentClip.includes('320px')],
    ['浅色 + 壁纸：统一表面挂在 pageBody 上，浅色半透明底 rgba(255, 255, 255, 0.72)',
      light.surfaceBg === 'rgba(255, 255, 255, 0.72)'],
    ['浅色 + 壁纸：顶栏自身透明、保留原生吸顶；静止无模糊覆盖层',
      light.barBg === 'rgba(0, 0, 0, 0)' && light.barOverlayBg === 'rgba(0, 0, 0, 0)' && light.barOverlayFilter === 'none'
      && light.barPosition === 'sticky' && light.barTop === 0
      && light.barContainerType === 'inline-size' && light.contentClip.startsWith('inset(0')],
    ['浅色 + 壁纸：向下滚动后顶栏仍吸顶（top=0），透明无覆盖层、无模糊；工作区内容被裁到顶栏下方',
      light.scrolledScrollTop > 0 && Math.abs(light.scrolledBarTop) <= 1 && light.scrolledBarPosition === 'sticky'
      && light.scrolledBarBg === 'rgba(0, 0, 0, 0)' && light.scrolledOverlayBg === 'rgba(0, 0, 0, 0)'
      && light.scrolledOverlayFilter === 'none'
      && typeof light.scrolledContentClip === 'string' && light.scrolledContentClip.includes('320px')],
    ['统一表面覆盖顶栏与工作区（顶部无圆角，底部 14px）',
      dark.surfaceRadius === '0px 0px 14px 14px' && light.surfaceRadius === '0px 0px 14px 14px'],
    ['「我的」工作区页隐藏全局面板居中毛玻璃带（深/浅主题）',
      dark.glassBandDisplay === 'none' && light.glassBandDisplay === 'none'],
    ['浅色贡献 tab（插件市场 / 发现）+ 壁纸：共用 pageBody 统一表面与透明吸顶顶栏，不再有 92% 兜底与居中毛玻璃带',
      tabPanelLight.hasTabPanel === true && tabPanelLight.hasWorkspace === false
      && tabPanelLight.surfaceBg === 'rgba(255, 255, 255, 0.72)' && tabPanelLight.surfaceRadius === '0px 0px 14px 14px'
      && tabPanelLight.barBg === 'rgba(0, 0, 0, 0)' && tabPanelLight.barOverlayBg === 'rgba(0, 0, 0, 0)'
      && tabPanelLight.barOverlayFilter === 'none' && tabPanelLight.barPosition === 'sticky' && tabPanelLight.barTop === 0
      && tabPanelLight.glassBandDisplay === 'none'
      && tabPanelLight.scrolledScrollTop > 0 && Math.abs(tabPanelLight.scrolledBarTop) <= 1
      && tabPanelLight.scrolledBarPosition === 'sticky' && tabPanelLight.scrolledBarBg === 'rgba(0, 0, 0, 0)'
      && tabPanelLight.scrolledOverlayFilter === 'none'
      && typeof tabPanelLight.scrolledContentClip === 'string' && tabPanelLight.scrolledContentClip.includes('320px')],
    ['深色贡献 tab + 壁纸：统一深色半透明底与透明吸顶顶栏，不再发黑、无毛玻璃带',
      tabPanelDark.hasTabPanel === true && tabPanelDark.surfaceBg === 'rgba(16, 18, 24, 0.62)'
      && tabPanelDark.barBg === 'rgba(0, 0, 0, 0)' && tabPanelDark.barPosition === 'sticky'
      && tabPanelDark.barOverlayFilter === 'none' && tabPanelDark.glassBandDisplay === 'none'
      && tabPanelDark.scrolledScrollTop > 0 && Math.abs(tabPanelDark.scrolledBarTop) <= 1
      && tabPanelDark.scrolledBarBg === 'rgba(0, 0, 0, 0)' && tabPanelDark.scrolledOverlayFilter === 'none'
      && typeof tabPanelDark.scrolledContentClip === 'string' && tabPanelDark.scrolledContentClip.includes('320px')],
    ['贡献 tab 详情（tabPage，无顶栏）+ 壁纸：同样统一表面、隐藏居中毛玻璃带，滚动内容被裁',
      tabDetail.hasTabPage === true && tabDetail.hasTabPanel === false && tabDetail.hasBar === false
      && tabDetail.surfaceBg === 'rgba(255, 255, 255, 0.72)' && tabDetail.surfaceRadius === '0px 0px 14px 14px'
      && tabDetail.glassBandDisplay === 'none' && tabDetail.scrolledScrollTop > 0
      && typeof tabDetail.scrolledContentClip === 'string' && tabDetail.scrolledContentClip.includes('320px')],
    ['紧凑布局 + 壁纸：sticky 搜索头用卡片底（不读被置透明的 --dsw-alias-bg-base）',
      compact.searchHeaderBg === 'rgba(255, 255, 255, 0.72)'],
    ['紧凑布局 + 壁纸：返回条 mobileBar 用卡片底',
      compact.mobileBarBg === 'rgba(255, 255, 255, 0.72)'],
    ['壁纸 + 大卡底：单 tab 页标题不再套旧 chip 底（深色）',
      dark.titleBg === 'rgba(0, 0, 0, 0)' && light.titleBg === 'rgba(0, 0, 0, 0)'],
    ['壁纸 + 大卡底：「包含的组件」标题与行卡复位回原生透明/原生间距',
      dark.rowsHeadBg === 'rgba(0, 0, 0, 0)' && light.rowsHeadBg === 'rgba(0, 0, 0, 0)'
      && dark.rowBg === 'rgba(0, 0, 0, 0)' && light.rowBg === 'rgba(0, 0, 0, 0)'
      && dark.rowPaddingTop === '12px' && dark.rowPaddingLeft === '2px'
      && light.rowPaddingTop === '12px' && light.rowPaddingLeft === '2px'
      && dark.rowRadius === '0px' && light.rowRadius === '0px'],
    ['无壁纸对照：统一表面不生效（插件不改变无壁纸时的页面底色）',
      native.surfaceBg === 'rgba(0, 0, 0, 0)'],
    ['无壁纸对照：body 无 data-we-wallpaper，顶栏不被壁纸规则改成半透明 0.92',
      !native.bodyClass.includes('data-we-wallpaper') && native.barBg !== 'rgba(255, 255, 255, 0.92)'
      && native.barPosition === 'sticky' && native.contentClip === 'none'],
    ['壁纸模式 body 属性正确（深色带 data-ds-dark-theme + data-we-wallpaper）',
      dark.bodyClass.includes('data-ds-dark-theme') && dark.bodyClass.includes('data-we-wallpaper')
      && dark.bodyClass.includes('data-we-glass') && light.bodyClass.includes('data-we-glass')
      && light.bodyClass.includes('data-we-wallpaper') && !light.bodyClass.includes('data-ds-dark-theme')],
  ];

  console.log('\n===== 判定 =====');
  let ok = true;
  for (const [name, pass] of checks) { console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}`); if (!pass) ok = false; }
  console.log(`\n结论：${ok ? '全部通过' : '存在失败项'}`);
  if (!ok) process.exitCode = 1;
} catch (e) {
  console.error('ERROR:', e.message);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  // Windows 上只 kill 父进程会留下 GPU/crashpad 子进程占住 profile；按进程树结束。
  if (edge?.pid) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
      // 启动器退出后子进程可能已脱离进程树，再按本 run 独有的 profile 路径兜底清理。
      const killOwned = "$t=$env:WE_E2E_PROFILE; Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'msedge.exe' -and $_.CommandLine -like ('*' + $t + '*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
      spawnSync('powershell.exe', ['-NoProfile', '-Command', killOwned], { stdio: 'ignore', env: { ...process.env, WE_E2E_PROFILE: PROFILE } });
    } else {
      try { edge.kill(); } catch {}
    }
  }
  server.close();
  closeSync(fd);
  if (process.platform === 'win32') {
    try { rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
}
