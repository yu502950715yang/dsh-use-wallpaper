import { afterEach, describe, expect, it } from 'vitest';
import { installWorkspaceClip, WORKSPACE_CLIP_VAR } from '../../src/client/workspace-clip.js';

const cleanups: Array<() => void> = [];

function nextTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function setScrollTop(el: HTMLElement, value: number): void {
  Object.defineProperty(el, 'scrollTop', { value, writable: true, configurable: true });
}

function mount(): { body: HTMLElement; bar: HTMLElement; workspace: HTMLElement } {
  document.body.innerHTML = '';
  const body = document.createElement('div');
  body.setAttribute('data-plugin-body', '');
  const bar = document.createElement('div');
  bar.setAttribute('data-plugin-bar', '');
  const workspace = document.createElement('div');
  workspace.className = 'hash_myWorkspace';
  body.append(bar, workspace);
  document.body.appendChild(body);
  return { body, bar, workspace };
}

function install(): () => void {
  const dispose = installWorkspaceClip(document);
  cleanups.push(dispose);
  return dispose;
}

function clipOf(el: HTMLElement): string {
  return el.style.getPropertyValue(WORKSPACE_CLIP_VAR);
}

afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose();
  document.body.innerHTML = '';
});

describe('installWorkspaceClip (DOM)', () => {
  it('滚动 pageBody 时把 scrollTop 写进工作区裁剪变量，滚回顶部归零', () => {
    const { body, workspace } = mount();
    install();
    body.scrollTop = 320;
    body.dispatchEvent(new Event('scroll'));
    expect(clipOf(workspace)).toBe('320px');
    body.scrollTop = 0;
    body.dispatchEvent(new Event('scroll'));
    expect(clipOf(workspace)).toBe('0px');
  });

  it('安装时同步已存在且已滚动的页面（HMR / 重新启用）', () => {
    const { body, workspace } = mount();
    setScrollTop(body, 180);
    install();
    expect(clipOf(workspace)).toBe('180px');
  });

  it('忽略非插件滚动容器的 scroll 事件', () => {
    const { body, workspace } = mount();
    install();
    const other = document.createElement('div');
    document.body.appendChild(other);
    other.scrollTop = 60;
    other.dispatchEvent(new Event('scroll'));
    body.scrollTop = 90;
    document.dispatchEvent(new Event('scroll'));
    expect(clipOf(workspace)).toBe('0px');
  });

  it('工作区后插入（切换 tab / 路由重挂）时按当前 scrollTop 立即对齐', async () => {
    document.body.innerHTML = '';
    const body = document.createElement('div');
    body.setAttribute('data-plugin-body', '');
    document.body.appendChild(body);
    install();
    setScrollTop(body, 240);
    const workspace = document.createElement('div');
    workspace.className = 'hash_myWorkspace';
    body.appendChild(workspace);
    await nextTick();
    expect(clipOf(workspace)).toBe('240px');
  });

  it('整块页面后插入（含 pageBody + 工作区）时一并同步', async () => {
    install();
    const panel = document.createElement('section');
    const body = document.createElement('div');
    body.setAttribute('data-plugin-body', '');
    const workspace = document.createElement('div');
    workspace.className = 'hash_myWorkspace';
    body.appendChild(workspace);
    panel.appendChild(body);
    setScrollTop(body, 130);
    document.body.appendChild(panel);
    await nextTick();
    expect(clipOf(workspace)).toBe('130px');
  });

  it('清理后不再随滚动或新增节点同步，且不清掉已有裁剪变量', async () => {
    const { body, workspace } = mount();
    const dispose = install();
    body.scrollTop = 50;
    body.dispatchEvent(new Event('scroll'));
    dispose();
    expect(clipOf(workspace)).toBe('50px');
    body.scrollTop = 120;
    body.dispatchEvent(new Event('scroll'));
    expect(clipOf(workspace)).toBe('50px');
    const later = document.createElement('div');
    later.className = 'hash_myWorkspace';
    body.appendChild(later);
    await nextTick();
    expect(clipOf(later)).toBe('');
  });

  it('只处理 pageBody 的直接子工作区', () => {
    const { body, workspace } = mount();
    const nested = document.createElement('div');
    nested.className = 'hash_myWorkspace';
    workspace.appendChild(nested);
    install();
    body.scrollTop = 100;
    body.dispatchEvent(new Event('scroll'));
    expect(clipOf(workspace)).toBe('100px');
    expect(clipOf(nested)).toBe('');
  });
});
