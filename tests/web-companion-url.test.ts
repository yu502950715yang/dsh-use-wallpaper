import { describe, expect, it } from 'vitest';
import { companionWebAssetUrl, WALLPAPER_ROUTES } from '../src/shared/routes.js';

const base = `http://127.0.0.1:41234/w/${'a'.repeat(43)}`;

describe('companion web url', () => {
  it('只映射 /wallpapers/web/ 相对地址到伴生源的 id/entry 路径', () => {
    expect(WALLPAPER_ROUTES.companionOrigin).toBe('/wallpapers/companion-origin');
    expect(companionWebAssetUrl(base, '/wallpapers/web/3857278001/index.html'))
      .toBe(`${base}/3857278001/index.html`);
    expect(companionWebAssetUrl(`${base}/`, '/wallpapers/web/3857278001/assets/falls.webm'))
      .toBe(`${base}/3857278001/assets/falls.webm`);
    expect(companionWebAssetUrl(base, '/other/path.js')).toBeNull();
    expect(companionWebAssetUrl(base, '/wallpapers/web/')).toBeNull();
    expect(companionWebAssetUrl(base, 'https://evil.test/wallpapers/web/9/index.html')).toBeNull();
  });
});
