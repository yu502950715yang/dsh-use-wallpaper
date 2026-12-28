import { afterEach, describe, expect, it } from 'vitest';
import { installPluginPageClip, PLUGIN_PAGE_CLIP_VAR } from '../../src/client/plugin-page-clip.js';

const cleanups: Array<() => void> = [];

function nextTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function setScrollTop(el: HTMLElement, value: number): void {
  Object.defineProperty(el, 'scrollTop', { value, writable: true, configurable: true });
}

function mount(className = 'hash_myWorkspace'): { body: HTMLElement; bar: HTMLElement; content: HTMLElement } {
  document.body.innerHTML = '';
  const body = document.createElement('div');
  body.setAttribute('data-plugin-body', '');
  const bar = document.createElement('div');
  bar.setAttribute('data-plugin-bar', '');
  const content = document.createElement('div');
  content.className = className;
  body.append(bar, content);
  document.body.appendChild(body);
  return { body, bar, content };
}

function install(): () => void {
  const dispose = installPluginPageClip(document);
  cleanups.push(dispose);
  return dispose;
}

function clipOf(el: HTMLElement): string {
  return el.style.getPropertyValue(PLUGIN_PAGE_CLIP_VAR);
}

afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose();
  document.body.innerHTML = '';
});

describe('installPluginPageClip (DOM)', () => {
  it('滚动 pageBody 时把 scrollTop 写进插件页内容裁剪变量，滚回顶部归零', () => {
    const { body, content } = mount();
    install();
    body.scrollTop = 320;
    body.dispatchEvent(new Event('scroll'));
    expect(clipOf(content)).toBe('320px');
    body.scrollTop = 0;
    body.dispatchEvent(new Event('scroll'));
    expect(clipOf(content)).toBe('0px');
  });

  it.each(['hash_myWorkspace', 'hash_tabPanel', 'hash_tabPage'])('同步 %s 内容', (className) => {
    const { body, content } = mount(className);
    install();
    body.scrollTop = 111;
    body.dispatchEvent(new Event('scroll'));
    expect(clipOf(content)).toBe('111px');
  });

  it('安装时同步已存在且已滚动的页面（HMR / 重新启用）', () => {
    const { body, content } = mount();
    setScrollTop(body, 180);
    install();
    expect(clipOf(content)).toBe('180px');
  });

  it('忽略非插件滚动容器的 scroll 事件', () => {
    const { body, content } = mount();
    install();
    const other = document.createElement('div');
    document.body.appendChild(other);
    other.scrollTop = 60;
    other.dispatchEvent(new Event('scroll'));
    body.scrollTop = 90;
    document.dispatchEvent(new Event('scroll'));
    expect(clipOf(content)).toBe('0px');
  });

  it('内容后插入（切换 tab / 路由重挂）时按当前 scrollTop 立即对齐', async () => {
    document.body.innerHTML = '';
    const body = document.createElement('div');
    body.setAttribute('data-plugin-body', '');
    document.body.appendChild(body);
    install();
    setScrollTop(body, 240);
    const content = document.createElement('div');
    content.className = 'hash_tabPanel';
    body.appendChild(content);
    await nextTick();
    expect(clipOf(content)).toBe('240px');
  });

  it('整块页面后插入（含 pageBody + 内容）时一并同步', async () => {
    install();
    const panel = document.createElement('section');
    const body = document.createElement('div');
    body.setAttribute('data-plugin-body', '');
    const content = document.createElement('div');
    content.className = 'hash_tabPage';
    body.appendChild(content);
    panel.appendChild(body);
    setScrollTop(body, 130);
    document.body.appendChild(panel);
    await nextTick();
    expect(clipOf(content)).toBe('130px');
  });

  it('清理后不再随滚动或新增节点同步，且不清掉已有裁剪变量', async () => {
    const { body, content } = mount();
    const dispose = install();
    body.scrollTop = 50;
    body.dispatchEvent(new Event('scroll'));
    dispose();
    expect(clipOf(content)).toBe('50px');
    body.scrollTop = 120;
    body.dispatchEvent(new Event('scroll'));
    expect(clipOf(content)).toBe('50px');
    const later = document.createElement('div');
    later.className = 'hash_tabPanel';
    body.appendChild(later);
    await nextTick();
    expect(clipOf(later)).toBe('');
  });

  it('只处理 pageBody 的直接子内容', () => {
    const { body, content } = mount();
    const nested = document.createElement('div');
    nested.className = 'hash_tabPanel';
    content.appendChild(nested);
    install();
    body.scrollTop = 100;
    body.dispatchEvent(new Event('scroll'));
    expect(clipOf(content)).toBe('100px');
    expect(clipOf(nested)).toBe('');
  });
});
