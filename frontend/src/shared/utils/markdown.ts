// 轻量 Markdown 渲染（案例正文专用，零依赖、XSS 安全：先转义再变换）
// 支持：## / ### 标题、**加粗**、- 无序列表、1. 有序列表、段落；其余按纯文本处理。

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function inline(text: string): string {
  return escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
}

export function renderMarkdown(md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const html: string[] = []
  let para: string[] = []
  let listType: 'ul' | 'ol' | null = null

  const flushPara = () => {
    if (para.length) {
      html.push(`<p>${para.map(inline).join('<br>')}</p>`)
      para = []
    }
  }
  const flushList = () => {
    if (listType) {
      html.push(`</${listType}>`)
      listType = null
    }
  }

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) {
      flushPara()
      flushList()
      continue
    }
    const h3 = line.match(/^###\s+(.*)$/)
    const h2 = line.match(/^##\s+(.*)$/)
    const ul = line.match(/^[-*]\s+(.*)$/)
    const ol = line.match(/^\d+[.、]\s+(.*)$/)
    if (h2) {
      flushPara()
      flushList()
      html.push(`<h2>${inline(h2[1])}</h2>`)
    } else if (h3) {
      flushPara()
      flushList()
      html.push(`<h3>${inline(h3[1])}</h3>`)
    } else if (ul) {
      flushPara()
      if (listType !== 'ul') {
        flushList()
        html.push('<ul>')
        listType = 'ul'
      }
      html.push(`<li>${inline(ul[1])}</li>`)
    } else if (ol) {
      flushPara()
      if (listType !== 'ol') {
        flushList()
        html.push('<ol>')
        listType = 'ol'
      }
      html.push(`<li>${inline(ol[1])}</li>`)
    } else {
      flushList()
      para.push(line)
    }
  }
  flushPara()
  flushList()
  return html.join('\n')
}
