/**
 * 一行 Markdown 正文里的本地链接目标提取：门禁 1 的断链检查与 audit 的入链统计共用一份。
 *
 * 拆出来是为了让 audit 不必复制粘贴一套链接解析——两份实现漂移会让「断链」与「入链」
 * 对同一篇笔记给出不同答案。
 *
 * 纯模块：无模块级副作用，调用方可安全 import。
 */
import { stripInlineCode } from './note-text.ts'

/** 跨行 HTML 注释的状态：`<!--` 与 `-->` 可以不在同一行，调用方按笔记逐行传同一个对象。 */
export interface HtmlCommentState {
  open: boolean
}

/** `##` 前缩进 ≥4 且自成一段的行是缩进代码块；列表续行前面不是空行，不会被误判。 */
export function isIndentedCodeBlock(line: string, prev: string | undefined): boolean {
  return /^ {4,}\S/.test(line) && (prev === undefined || prev.trim() === '')
}

/** 剥掉 HTML 注释（含跨行）：注释里的示例链接不是文档结构。 */
function stripHtmlComments(line: string, state: HtmlCommentState): string {
  let out = ''
  let i = 0
  while (i < line.length) {
    if (state.open) {
      const end = line.indexOf('-->', i)
      if (end === -1) return out
      state.open = false
      i = end + 3
      continue
    }
    const start = line.indexOf('<!--', i)
    if (start === -1) {
      out += line.slice(i)
      break
    }
    out += line.slice(i, start)
    const end = line.indexOf('-->', start + 4)
    if (end === -1) {
      state.open = true
      return out
    }
    i = end + 3
  }
  return out
}

/**
 * 解析行内链接 `](...)` 括号里的内容：去掉尖括号与可选标题，只留路径。
 *
 * `[x](a.md "标题")`、`[x](<a b.md> '标题')` 的目标都是 `a.md` / `a b.md`；
 * 无引号包裹的目标（`[x](my file.md)`）按原样保留——含空格路径由 %20 或尖括号写法兜底也会走到这里。
 */
function parseInlineTarget(raw: string): string {
  let target = raw.trim()
  if (target.startsWith('<')) {
    const end = target.indexOf('>')
    if (end !== -1) return target.slice(1, end).trim()
  }
  const titled = /^(.*?)\s+(?:"[^"]*"|'[^']*'|\([^)]*\))$/.exec(target)
  if (titled !== null) target = (titled[1] ?? '').trim()
  return target
}

/**
 * 提取一行的**本地**链接目标（行内链接 + 引用式定义，不含脚注定义）。
 *
 * - 行内代码 span 与 HTML 注释（含跨行）里的示例链接不算真链接（与代码围栏豁免同口径）
 * - 脚注定义 `[^1]: 说明文字` 不是链接定义，整段说明不是路径
 * - 任意 scheme（`mailto:` 等）与协议相对 URL（`//host/x`）不是仓库内路径，跳过
 * - 目标先 %XX 解码、再去锚点与查询串，才能与磁盘上的真实文件名对齐
 *
 * `state` 省缺时为一次性解析（单行）；要跨行追踪 HTML 注释的调用方传同一个状态对象。
 */
export function localLinkTargets(line: string, state: HtmlCommentState = { open: false }): string[] {
  const out: string[] = []
  const push = (raw: string): void => {
    let target = parseInlineTarget(raw)
    if (target === '' || target.startsWith('#')) return
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target) || target.startsWith('//')) return
    try {
      target = decodeURIComponent(target)
    } catch {
      // 非法 %XX：按原样去查，让它照常报断链，而不是静默放过
    }
    target = (target.split('#')[0] ?? '').split('?')[0] ?? ''
    if (target !== '') out.push(target)
  }
  const text = stripInlineCode(stripHtmlComments(line, state))
  // 行内链接必须容忍空格、标题与 `<...>`；引用式定义（`[ref]: path`）同样是真链接，脚注（`[^n]:`）不是
  for (const re of [/\]\(\s*(<[^>]*>|[^)]*?)\s*\)/g, /^\s*\[(?!\^)[^\]]+\]:\s*(\S+)/g]) {
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) push(m[1] ?? '')
  }
  return out
}
