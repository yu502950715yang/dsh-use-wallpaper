import { mediaPreviewUrl } from '../shared/routes.js';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { probeMp4HasAudio } from './mp4-audio-probe.js';
import { resolveWallpaperSceneSource } from './scene-source.js';
import { readFileLimited, MAX_METADATA_BYTES } from './file-limits.js';
// project.json 的 file 只应是壁纸目录内的文件名（与 /wallpapers/media 路由同口径），越界不探测。
function isSafeFileName(file) {
    return !file.includes('..') && !file.includes('/') && !file.includes('\\');
}
export function kindFromProjectJson(pj) {
    // WE 写的 type 大小写不定（实测 "Web"/"Scene"）；不归一化会掉进 unknown，
    // 非 scene 的（如 web）就无法走各自分支、只剩 preview 图兜底。
    const t = String(pj.type ?? '').trim().toLowerCase();
    if (t === 'scene' || t === 'video' || t === 'web' || t === 'image')
        return t;
    // WE 预设壁纸：只有 dependency + preset + preview，没有 type/file —— 按依赖壁纸渲染（v0.9）。
    if (typeof pj.dependency === 'string' && pj.dependency.trim())
        return 'preset';
    return 'unknown';
}
export async function scanWallpapers(dir) {
    const out = [];
    let ids;
    try {
        ids = readdirSync(dir, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => d.name);
    }
    catch {
        return out;
    }
    for (const id of ids) {
        const pjPath = join(dir, id, 'project.json');
        const raw = readFileLimited(pjPath, MAX_METADATA_BYTES);
        if (!raw)
            continue;
        let pj;
        try {
            // 顶层非对象 JSON（null/数组/标量）视为损坏，跳过该目录（I5）
            const parsed = JSON.parse(raw.toString('utf8'));
            if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
                continue;
            pj = parsed;
        }
        catch {
            continue;
        }
        const type = kindFromProjectJson(pj);
        const presetOf = type === 'preset' ? String(pj.dependency).trim() : undefined;
        // scene 包与入口：自身目录优先，preset 取依赖目录；两者都按 project.json.file 解析
        // （WE 模板可能是 gifscene.pkg/gifscene.json，见 scene-source.ts）。
        const scene = resolveWallpaperSceneSource(dir, id, pj);
        const preview = existsSync(join(dir, id, 'preview.gif')) ? 'gif' : existsSync(join(dir, id, 'preview.jpg')) ? 'jpg' : null;
        const info = {
            id,
            title: String(pj.title ?? id),
            type,
            presetOf,
            file: typeof pj.file === 'string' ? pj.file : undefined,
            hasPreviewGif: preview === 'gif',
            hasScene: scene.hasPkg,
            previewUrl: preview ? mediaPreviewUrl(id) : '',
        };
        if (scene.hasPkg)
            info.sceneEntry = scene.entry;
        // 视频音轨探测：非 null 才写（undefined = 未知，客户端按旧行为处理）。
        if (type === 'video' && info.file && isSafeFileName(info.file)) {
            const hasAudio = probeMp4HasAudio(join(dir, id, info.file));
            if (hasAudio !== null)
                info.hasAudio = hasAudio;
        }
        out.push(info);
    }
    return out;
}
