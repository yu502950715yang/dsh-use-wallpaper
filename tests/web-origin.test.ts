import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWebOriginServer, parseWebRange, type WebOriginServer } from '../src/host/web-origin.js';

type RawResponse = { status: number; headers: Record<string, any>; body: Buffer };

let root = '';
let server: WebOriginServer;
let base = '';
let cap = '';
let urlPath = '';

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'wp-web-origin-'));
  mkdirSync(join(root, 'w1', 'assets'), { recursive: true });
  writeFileSync(join(root, 'w1', 'project.json'), JSON.stringify({ title: 't', type: 'web', file: 'index.html' }));
  writeFileSync(join(root, 'w1', 'index.html'), '<!doctype html><html><head><title>t</title></head><body>ok</body></html>');
  writeFileSync(join(root, 'w1', 'assets', 'clip.webm'), '0123456789');
  writeFileSync(join(root, 'w1', 'x.txt'), 'x');
  writeFileSync(join(root, 'secret.txt'), 'secret');
  mkdirSync(join(root, 'scene'), { recursive: true });
  writeFileSync(join(root, 'scene', 'project.json'), JSON.stringify({ type: 'scene' }));
  writeFileSync(join(root, 'scene', 'index.html'), 'not-web');
  server = createWebOriginServer({ getWallpaperDir: () => root });
  const d = await server.ensureStarted();
  base = d.baseUrl;
  urlPath = new URL(base).pathname;
  cap = urlPath.split('/')[2]!;
});

afterEach(async () => {
  await server.dispose();
  rmSync(root, { recursive: true, force: true });
});

function raw(pathname: string, method = 'GET', headers: Record<string, string> = {}, baseUrl = base): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: Number(new URL(baseUrl).port), path: pathname, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.from(c)));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

function expectCommonHeaders(res: RawResponse): void {
  expect(res.headers['cache-control']).toBe('no-store');
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.headers['referrer-policy']).toBe('no-referrer');
  expect(res.headers['access-control-allow-origin']).toBeUndefined();
}

function addEntry(id: string, project: string, html = '<!doctype html><html><head><title>t</title></head><body>ok</body></html>'): void {
  mkdirSync(join(root, id), { recursive: true });
  writeFileSync(join(root, id, 'project.json'), project);
  writeFileSync(join(root, id, 'index.html'), html);
}

describe('parseWebRange', () => {
  it('缺省、多段、非法单位、倒序与越界数字按忽略处理', () => {
    expect(parseWebRange(undefined, 10)).toEqual({ kind: 'none' });
    const ignored: Array<string | string[]> = [
      ['bytes=0-1', 'bytes=2-3'],
      'bytes=0-1,3-4',
      'bytes=abc',
      'bytes=-',
      'items=0-1',
      'bytes=5-2',
      'bytes=-0',
      'bytes=999999999999999999999-',
    ];
    for (const value of ignored) expect(parseWebRange(value, 10)).toEqual({ kind: 'ignore' });
  });

  it('单段范围取闭区间，后缀范围与超长终点按文件大小收敛', () => {
    expect(parseWebRange('bytes=2-5', 10)).toEqual({ kind: 'range', start: 2, end: 5 });
    expect(parseWebRange(' bytes=2-5 ', 10)).toEqual({ kind: 'range', start: 2, end: 5 });
    expect(parseWebRange('bytes=5-', 10)).toEqual({ kind: 'range', start: 5, end: 9 });
    expect(parseWebRange('bytes=-3', 10)).toEqual({ kind: 'range', start: 7, end: 9 });
    expect(parseWebRange('bytes=-20', 10)).toEqual({ kind: 'range', start: 0, end: 9 });
    expect(parseWebRange('bytes=0-99', 10)).toEqual({ kind: 'range', start: 0, end: 9 });
    expect(parseWebRange('bytes=9-999', 10)).toEqual({ kind: 'range', start: 9, end: 9 });
  });

  it('起点越界或空文件返回不可满足', () => {
    expect(parseWebRange('bytes=10-', 10)).toEqual({ kind: 'unsatisfiable' });
    expect(parseWebRange('bytes=20-30', 10)).toEqual({ kind: 'unsatisfiable' });
    expect(parseWebRange('bytes=0-0', 0)).toEqual({ kind: 'unsatisfiable' });
    expect(parseWebRange('bytes=-1', 0)).toEqual({ kind: 'unsatisfiable' });
    expect(parseWebRange('bytes=x', 0)).toEqual({ kind: 'ignore' });
  });
});

describe('web-origin server', () => {
  it('版本 1、仅回环地址、重复与并发启动得到同一 base', async () => {
    const d1 = await server.ensureStarted();
    expect(d1).toEqual({ version: 1, baseUrl: base });
    const repeated = await Promise.all(Array.from({ length: 8 }, () => server.ensureStarted()));
    for (const d of repeated) expect(d).toBe(d1);
    expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/w\/[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(cap, 'base64url')).toHaveLength(32);
    const u = new URL(base);
    expect(u.hostname).toBe('127.0.0.1');
    expect(Number(u.port)).toBeGreaterThan(0);
    expect(u.search).toBe('');
    expect(u.hash).toBe('');
  });

  it('冷启动并发复用同一承诺，每个实例使用独立 capability', async () => {
    const a = createWebOriginServer({ getWallpaperDir: () => root });
    const b = createWebOriginServer({ getWallpaperDir: () => root });
    try {
      const [first, ...rest] = await Promise.all(Array.from({ length: 12 }, () => a.ensureStarted()));
      expect(first?.version).toBe(1);
      for (const d of rest) expect(d).toBe(first);
      const bd = await b.ensureStarted();
      const aCap = new URL(first.baseUrl).pathname.split('/')[2];
      expect(aCap).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(aCap).not.toBe(cap);
      expect(bd.baseUrl).not.toBe(first.baseUrl);
      expect(new URL(bd.baseUrl).pathname.split('/')[2]).not.toBe(aCap);
    } finally {
      await a.dispose();
      await b.dispose();
    }
  });

  it('经 capability 读取 HTML 与静态资源；HTML 注入两项 shim 并带安全头', async () => {
    const html = await raw(`${urlPath}/w1/index.html`);
    expect(html.status).toBe(200);
    expect(html.headers['content-type']).toContain('text/html');
    expect(html.body.toString('utf8')).toContain('__wpPointer');
    expect(html.body.toString('utf8')).toContain('__wpSound');
    expect(html.headers['content-length']).toBe(String(html.body.length));
    expectCommonHeaders(html);

    const js = await raw(`${urlPath}/w1/assets/clip.webm`);
    expect(js.status).toBe(200);
    expect(js.headers['content-type']).toBe('video/webm');
    expect(js.headers['content-length']).toBe('10');
    expect(js.headers['accept-ranges']).toBe('bytes');
    expect(js.body.toString()).toBe('0123456789');
    expectCommonHeaders(js);

    const headHtml = await raw(`${urlPath}/w1/index.html`, 'HEAD');
    expect(headHtml.status).toBe(200);
    expect(headHtml.body.length).toBe(0);
    expect(headHtml.headers['content-type']).toContain('text/html');
    expect(headHtml.headers['content-length']).toBe(String(html.body.length));
    expectCommonHeaders(headHtml);

    const headClip = await raw(`${urlPath}/w1/assets/clip.webm`, 'HEAD');
    expect(headClip.status).toBe(200);
    expect(headClip.body.length).toBe(0);
    expect(headClip.headers['content-type']).toBe('video/webm');
    expect(headClip.headers['content-length']).toBe('10');
    expect(headClip.headers['accept-ranges']).toBe('bytes');
    expectCommonHeaders(headClip);
  });

  it('默认入口可用、查询串不参与路径、未知 MIME 回退八位字节流、不列目录', async () => {
    writeFileSync(join(root, 'w1', 'blob.custom'), 'blob');
    for (const p of [`${urlPath}/w1`, `${urlPath}/w1/`]) {
      const res = await raw(p);
      expect(res.status).toBe(200);
      expect(res.body.toString('utf8')).toContain('__wpPointer');
      expectCommonHeaders(res);
    }
    const query = await raw(`${urlPath}/w1/index.html?file=secret.txt`);
    expect(query.status).toBe(200);
    expect(query.body.toString('utf8')).not.toContain('secret');
    expect(query.body.toString('utf8')).toContain('__wpSound');
    const queryStatic = await raw(`${urlPath}/w1/assets/clip.webm?path=../../secret.txt`);
    expect(queryStatic.status).toBe(200);
    expect(queryStatic.body.toString()).toBe('0123456789');
    const weird = await raw(`${urlPath}/w1/blob.custom`);
    expect(weird.status).toBe(200);
    expect(weird.headers['content-type']).toBe('application/octet-stream');
    expect(weird.body.toString()).toBe('blob');
    expectCommonHeaders(weird);
    expect((await raw(`${urlPath}/w1/assets/`)).status).toBe(404);
  });

  it('只接受 GET/HEAD；错误 token / missing token / 非 web 条目 / 越界统一拒', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH']) {
      const res = await raw(`${urlPath}/w1/index.html`, method);
      expect(res.status).toBe(405);
      expect(res.headers.allow).toBe('GET, HEAD');
      expectCommonHeaders(res);
    }
    const wrong = (cap[0] === 'A' ? 'B' : 'A') + cap.slice(1);
    for (const p of [
      `/w/${wrong}/w1/index.html`,
      `/w/${'A'.repeat(43)}/w1/index.html`,
      '/w/',
      `/w/${cap}`,
      `/w/${cap}/`,
      `${urlPath}/scene/index.html`,
      `${urlPath}/no-such/index.html`,
      `${urlPath}/w1/%2e%2e%2fsecret.txt`,
      `${urlPath}/w1/assets%5c..%5c..%5csecret.txt`,
      `${urlPath}/w1/%00`,
      `${urlPath}/w1/%ZZ`,
      '/wallpapers/list',
      '/',
    ]) {
      const res = await raw(p);
      expect(res.status, p).toBe(404);
      expect(res.body.toString('utf8')).not.toContain(cap);
      expectCommonHeaders(res);
    }
    for (const host of ['evil.test', `localhost:${new URL(base).port}`, '127.0.0.1:1']) {
      if (host === `127.0.0.1:${new URL(base).port}`) continue;
      const res = await raw(`${urlPath}/w1/index.html`, 'GET', { host });
      expect(res.status, host).toBe(403);
      expect(res.body.toString('utf8')).not.toContain(cap);
      expectCommonHeaders(res);
    }
  });

  it('仅 trim + 小写后等于 web 的条目可读；损坏元数据拒绝', async () => {
    addEntry('mixed', JSON.stringify({ type: ' Web ' }), '<html><head></head><body>mixed</body></html>');
    addEntry('upper', JSON.stringify({ type: 'WEB' }), '<html><head></head><body>upper</body></html>');
    addEntry('other', JSON.stringify({ type: 'web scene' }));
    addEntry('number', JSON.stringify({ type: 7 }));
    addEntry('nulltype', JSON.stringify({ type: null }));
    addEntry('array', '[]');
    addEntry('null', 'null');
    addEntry('broken', '{');
    for (const id of ['mixed', 'upper']) {
      const res = await raw(`${urlPath}/${id}/index.html`);
      expect(res.status, id).toBe(200);
      expect(res.body.toString('utf8')).toContain(id);
    }
    for (const id of ['other', 'number', 'nulltype', 'array', 'null', 'broken']) {
      expect((await raw(`${urlPath}/${id}/index.html`)).status, id).toBe(404);
    }
  });

  it('单段 Range 返回 206/精确字节，越界 416，多段按整文件 200，HTML 不支持 Range', async () => {
    const clip = `${urlPath}/w1/assets/clip.webm`;
    const part = await raw(clip, 'GET', { range: 'bytes=2-5' });
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 2-5/10');
    expect(part.headers['content-length']).toBe('4');
    expect(part.headers['accept-ranges']).toBe('bytes');
    expect(part.body.toString()).toBe('2345');
    expectCommonHeaders(part);

    const open = await raw(clip, 'GET', { range: 'bytes=7-' });
    expect(open.status).toBe(206);
    expect(open.headers['content-range']).toBe('bytes 7-9/10');
    expect(open.headers['content-length']).toBe('3');
    expect(open.body.toString()).toBe('789');

    const suffix = await raw(clip, 'GET', { range: 'bytes=-3' });
    expect(suffix.status).toBe(206);
    expect(suffix.headers['content-range']).toBe('bytes 7-9/10');
    expect(suffix.body.toString()).toBe('789');

    const clamped = await raw(clip, 'GET', { range: 'bytes=8-99' });
    expect(clamped.status).toBe(206);
    expect(clamped.headers['content-range']).toBe('bytes 8-9/10');
    expect(clamped.body.toString()).toBe('89');

    const unsat = await raw(clip, 'GET', { range: 'bytes=20-' });
    expect(unsat.status).toBe(416);
    expect(unsat.headers['content-range']).toBe('bytes */10');
    expect(unsat.body.length).toBe(0);
    expectCommonHeaders(unsat);
    expect((await raw(clip, 'GET', { range: 'bytes=10-20' })).status).toBe(416);

    for (const range of ['bytes=0-1,3-4', 'bytes=abc', 'bytes=5-2', 'items=0-1']) {
      const res = await raw(clip, 'GET', { range });
      expect(res.status, range).toBe(200);
      expect(res.headers['content-range'], range).toBeUndefined();
      expect(res.headers['content-length'], range).toBe('10');
      expect(res.body.toString(), range).toBe('0123456789');
      expectCommonHeaders(res);
    }

    const html = await raw(`${urlPath}/w1/index.html`, 'GET', { range: 'bytes=0-3' });
    expect(html.status).toBe(200);
    expect(html.headers['content-range']).toBeUndefined();
    expect(html.body.toString('utf8')).toContain('<!doctype html>');
    expect(html.body.toString('utf8')).toContain('__wpPointer');
    expectCommonHeaders(html);
  });

  it('空文件整文件 200，任意单段 Range 返回 416', async () => {
    writeFileSync(join(root, 'w1', 'empty.bin'), '');
    const empty = await raw(`${urlPath}/w1/empty.bin`);
    expect(empty.status).toBe(200);
    expect(empty.headers['content-length']).toBe('0');
    expect(empty.headers['accept-ranges']).toBe('bytes');
    expect(empty.body.length).toBe(0);
    expectCommonHeaders(empty);
    const range = await raw(`${urlPath}/w1/empty.bin`, 'GET', { range: 'bytes=0-' });
    expect(range.status).toBe(416);
    expect(range.headers['content-range']).toBe('bytes */0');
    expect(range.body.length).toBe(0);
    expectCommonHeaders(range);
  });

  it('超过 maxBytes 返回 413；dispose 后不再可访问且可重复 dispose', async () => {
    const tiny = createWebOriginServer({ getWallpaperDir: () => root, maxBytes: 5 });
    const d = await tiny.ensureStarted();
    try {
      const p = new URL(d.baseUrl).pathname;
      for (const entry of [`${p}/w1/index.html`, `${p}/w1/assets/clip.webm`]) {
        const res = await raw(entry, 'GET', {}, d.baseUrl);
        expect(res.status, entry).toBe(413);
        expectCommonHeaders(res);
      }
    } finally {
      await tiny.dispose();
      await tiny.dispose();
    }
    await expect(raw(`${new URL(d.baseUrl).pathname}/w1/index.html`, 'GET', {}, d.baseUrl)).rejects.toThrow();
    await server.dispose();
    await expect(raw(`${urlPath}/w1/index.html`)).rejects.toThrow();
    await server.dispose();
    await expect(server.ensureStarted()).rejects.toThrow();
  });

  it('启动中 dispose 会收尾，且之后不能重启', async () => {
    const s = createWebOriginServer({ getWallpaperDir: () => root });
    const pending = s.ensureStarted();
    await s.dispose();
    await expect(pending).rejects.toThrow();
    await s.dispose();
    await expect(s.ensureStarted()).rejects.toThrow();
  });

  it('每次请求实时读取配置目录、project.json 与文件内容', async () => {
    const other = mkdtempSync(join(tmpdir(), 'wp-web-origin-other-'));
    let active = ` ${root} `;
    const live = createWebOriginServer({ getWallpaperDir: () => active });
    try {
      const d = await live.ensureStarted();
      const p = new URL(d.baseUrl).pathname;
      expect((await raw(`${p}/w1/assets/clip.webm`, 'GET', {}, d.baseUrl)).body.toString()).toBe('0123456789');

      writeFileSync(join(root, 'w1', 'assets', 'clip.webm'), 'abcdefghij');
      const changed = await raw(`${p}/w1/assets/clip.webm`, 'GET', {}, d.baseUrl);
      expect(changed.status).toBe(200);
      expect(changed.headers['content-length']).toBe('10');
      expect(changed.body.toString()).toBe('abcdefghij');

      writeFileSync(join(root, 'w1', 'project.json'), JSON.stringify({ type: 'scene' }));
      expect((await raw(`${p}/w1/index.html`, 'GET', {}, d.baseUrl)).status).toBe(404);
      writeFileSync(join(root, 'w1', 'project.json'), JSON.stringify({ type: 'web' }));
      expect((await raw(`${p}/w1/index.html`, 'GET', {}, d.baseUrl)).status).toBe(200);

      mkdirSync(join(other, 'w2'), { recursive: true });
      writeFileSync(join(other, 'w2', 'project.json'), JSON.stringify({ type: 'web' }));
      writeFileSync(join(other, 'w2', 'index.html'), '<html><head></head><body>other</body></html>');
      active = other;
      expect((await raw(`${p}/w1/index.html`, 'GET', {}, d.baseUrl)).status).toBe(404);
      const switched = await raw(`${p}/w2/index.html`, 'GET', {}, d.baseUrl);
      expect(switched.status).toBe(200);
      expect(switched.body.toString()).toContain('other');

      active = '   ';
      expect((await raw(`${p}/w2/index.html`, 'GET', {}, d.baseUrl)).status).toBe(404);
    } finally {
      await live.dispose();
      rmSync(other, { recursive: true, force: true });
    }
  });

  it('软链接素材与 project.json 均不得逃出壁纸目录', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'wp-web-origin-outside-'));
    try {
      writeFileSync(join(outside, 'secret.txt'), 'outside-secret');
      writeFileSync(join(outside, 'project.json'), JSON.stringify({ type: 'web' }));
      writeFileSync(join(outside, 'index.html'), '<html><head></head><body>outside</body></html>');
      let linked = false;
      try {
        symlinkSync(outside, join(root, 'w1', 'linked'), 'junction');
        linked = true;
      } catch {
        // 无权限创建链接的环境跳过此条
      }
      if (linked) {
        const res = await raw(`${urlPath}/w1/linked/secret.txt`);
        expect(res.status).toBe(404);
        expect(res.body.toString('utf8')).not.toContain('outside-secret');
      }
      mkdirSync(join(root, 'linked-meta'));
      writeFileSync(join(root, 'linked-meta', 'index.html'), '<html><head></head><body>inside</body></html>');
      let metaLinked = false;
      try {
        symlinkSync(join(outside, 'project.json'), join(root, 'linked-meta', 'project.json'), 'file');
        metaLinked = true;
      } catch {
        // 无权限创建文件符号链接的环境跳过此条
      }
      if (metaLinked) expect((await raw(`${urlPath}/linked-meta/index.html`)).status).toBe(404);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
