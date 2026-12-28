// 同步壁纸模式插件页内容的裁剪位置（「我的」工作区、贡献 tab 的列表/详情页）：
// 保留原生 pageBody 滚动与吸顶顶栏，用 clip-path 裁掉滚到顶栏下方的内容。
export const PLUGIN_PAGE_CLIP_VAR = '--wp-plugin-page-clip-top';
const PLUGIN_BODY = '[data-plugin-body]';
const CONTENT = '[class*="myWorkspace"], [class*="tabPanel"], [class*="tabPage"]';
/** 把 pageBody 当前 scrollTop 写进直接子内容的裁剪变量；无匹配内容时不做任何事。 */
function syncBody(body) {
    if (!body.matches(PLUGIN_BODY))
        return;
    const top = `${Math.max(0, body.scrollTop)}px`;
    for (let child = body.firstElementChild; child; child = child.nextElementSibling) {
        if (child.matches(CONTENT))
            child.style.setProperty(PLUGIN_PAGE_CLIP_VAR, top);
    }
}
/**
 * 安装滚动同步与 DOM 变更同步（HMR、切换 tab 后内容重新挂载也能立即对齐）。
 * 返回清理函数：只移除本实例的监听，不清变量（可能已被新 HMR 实例写入）。
 */
export function installPluginPageClip(doc = document) {
    const onScroll = (event) => {
        const target = event.target;
        if (!target || typeof target.matches !== 'function' || !target.matches(PLUGIN_BODY))
            return;
        syncBody(target);
    };
    doc.addEventListener('scroll', onScroll, true);
    // 安装时页面可能已滚动（HMR / 重新启用插件），先对齐一次。
    for (const body of Array.from(doc.querySelectorAll(PLUGIN_BODY)))
        syncBody(body);
    const syncAdded = (node) => {
        if (node.nodeType !== 1)
            return;
        const el = node;
        if (el.matches(PLUGIN_BODY)) {
            syncBody(el);
            return;
        }
        if (el.matches(CONTENT)) {
            const parent = el.parentElement;
            if (parent?.matches(PLUGIN_BODY))
                syncBody(parent);
            return;
        }
        if (el.childElementCount === 0)
            return;
        for (const body of Array.from(el.querySelectorAll(PLUGIN_BODY)))
            syncBody(body);
    };
    let observer = null;
    if (typeof MutationObserver === 'function' && doc.documentElement) {
        observer = new MutationObserver((records) => {
            for (const record of records) {
                for (const node of Array.from(record.addedNodes))
                    syncAdded(node);
            }
        });
        observer.observe(doc.documentElement, { childList: true, subtree: true });
    }
    return () => {
        doc.removeEventListener('scroll', onScroll, true);
        observer?.disconnect();
    };
}
