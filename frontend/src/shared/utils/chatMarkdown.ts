import DOMPurify from "dompurify";
import { marked } from "marked";
import { appPath } from "./appPath";

// Recognize Chinese section headings as blocks without rewriting Markdown source (or code/link URLs).
marked.use({
  extensions: [
    {
      name: "chineseSectionHeading",
      level: "block",
      start: (source) => source.search(/(?:^|\n)[一二三四五六七八九十]{1,3}、/),
      tokenizer(source) {
        const match =
          /^([一二三四五六七八九十]{1,3}、[^\n。！？；;]{1,60})(?:\n|$)/.exec(
            source,
          );
        if (!match) return;
        return {
          type: "chineseSectionHeading",
          raw: match[0],
          text: match[1],
          tokens: this.lexer.inlineTokens(match[1]),
        };
      },
      renderer(token) {
        return `<h3>${this.parser.parseInline(token.tokens ?? [])}</h3>\n`;
      },
    },
    {
      // CommonMark rejects a closing ** after punctuation when text immediately follows it.
      // Only handle the Chinese-punctuation case; the normal tokenizer handles other emphasis.
      name: "chinesePunctuationStrong",
      level: "inline",
      start: (source) => source.indexOf("**"),
      tokenizer(source) {
        const match =
          /^\*\*([^*\n]+?[，。！？：；、])\*\*(?=[\p{Script=Han}])/u.exec(
            source,
          );
        if (!match) return;
        return {
          type: "chinesePunctuationStrong",
          raw: match[0],
          text: match[1],
          tokens: this.lexer.inlineTokens(match[1]),
        };
      },
      renderer(token) {
        return `<strong>${this.parser.parseInline(token.tokens ?? [])}</strong>`;
      },
    },
    {
      // 资料库引用：[[case:id]] / [[law:id]] / [[guide:id]]，渲染成站内链接
      name: "libraryCitation",
      level: "inline",
      start: (source) => source.indexOf("[["),
      tokenizer(source) {
        const match = /^\[\[(case|law|guide):([A-Za-z0-9_.:-]{1,64})\]\]/.exec(source);
        if (!match) return;
        return { type: "libraryCitation", raw: match[0], kind: match[1], id: match[2] };
      },
      renderer(token) {
        const tab = token.kind === "case" ? "cases" : token.kind === "law" ? "laws" : "guides";
        const label =
          token.kind === "case" ? "案例" : token.kind === "law" ? "法规" : "指导文档";
        const href = appPath(
          `/workspace/library?tab=${tab}&id=${encodeURIComponent(token.id)}`,
        );
        return `<a class="chat-cite" data-cite="${token.kind}:${token.id}" href="${href}">[${label}]</a>`;
      },
    },
  ],
});
marked.setOptions({ gfm: true, breaks: true });

function isSafeUrl(value: string, image = false) {
  const raw = value.trim();
  if (
    /^(?:file:|javascript:|vbscript:|data:(?!image\/(?:png|jpe?g|gif|webp);base64,))/i.test(
      raw,
    )
  )
    return false;
  if (/^\/\//.test(raw)) return false;
  try {
    const url = new URL(raw, window.location.origin);
    if (!["http:", "https:"].includes(url.protocol)) return false;
    if (
      image &&
      url.origin !== window.location.origin &&
      url.protocol !== "https:"
    )
      return false;
    return true;
  } catch {
    return false;
  }
}

function normalizeLocalImageNotice(source: string) {
  return source.replace(
    /!\[([^\]]*)\]\((?:file:\/\/)?(?:\/Users\/|[A-Za-z]:[\\/])[^)]*\)/g,
    (_match, alt) =>
      `> 图片“${alt || "本地图片"}”无法从当前设备路径读取，请通过附件上传图片后再试。`,
  );
}

export function renderChatMarkdown(source: string): string {
  // 流式阶段可能出现半个标记（如 `[[gui`），直接丢掉尾部未完成的片段
  const normalized = normalizeLocalImageNotice(source).replace(/\[\[[^\[\]]*$/, "");
  const html = marked.parse(normalized) as string;
  const clean = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ALLOWED_TAGS: [
      "p",
      "br",
      "strong",
      "em",
      "del",
      "h1",
      "h2",
      "h3",
      "h4",
      "ul",
      "ol",
      "li",
      "blockquote",
      "pre",
      "code",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "a",
      "img",
      "hr",
    ],
    ALLOWED_ATTR: [
      "class",
      "data-cite",
      "href",
      "title",
      "target",
      "rel",
      "src",
      "alt",
      "width",
      "height",
    ],
    FORBID_ATTR: ["style", "onerror", "onclick", "onload"],
    ALLOW_UNKNOWN_PROTOCOLS: false,
  });
  const template = document.createElement("template");
  template.innerHTML = clean;
  template.content.querySelectorAll<HTMLAnchorElement>("a").forEach((node) => {
    const href = node.getAttribute("href") || "";
    if (!isSafeUrl(href)) node.removeAttribute("href");
    else if (node.classList.contains("chat-cite")) {
      // 站内跳转：交给聊天视图的点击委托做 SPA 跳转，不新开标签页
      node.removeAttribute("target");
    } else {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    }
  });
  template.content.querySelectorAll<HTMLImageElement>("img").forEach((node) => {
    const src = node.getAttribute("src") || "";
    if (!isSafeUrl(src, true) || !node.hasAttribute("src")) node.remove();
    else {
      node.setAttribute("loading", "lazy");
      node.setAttribute("decoding", "async");
    }
  });
  return template.innerHTML;
}
