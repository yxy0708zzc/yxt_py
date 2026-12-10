// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderChatMarkdown } from "./chatMarkdown";

function rendered(source: string) {
  const container = document.createElement("div");
  container.innerHTML = renderChatMarkdown(source);
  return container;
}

describe("chat Markdown", () => {
  it("renders Chinese-adjacent bold, including punctuation before the closing markers", () => {
    const result = rendered(
      "中文**粗体**中文，这是**重点**，请注意。你好**粗体中文。**继续阅读，文字**加粗：**内容",
    );
    expect(
      [...result.querySelectorAll("strong")].map((node) => node.textContent),
    ).toEqual(["粗体", "重点", "粗体中文。", "加粗："]);
    expect(result.textContent?.trim()).toBe(
      "中文粗体中文，这是重点，请注意。你好粗体中文。继续阅读，文字加粗：内容",
    );
  });

  it("styles standalone numbered Chinese section titles without swallowing neighboring paragraphs", () => {
    const result = rendered(
      "前言\n一、核心结论总结\n具体内容\n\n二、后续建议\n正文",
    );
    expect(
      [...result.querySelectorAll("h3")].map((node) => node.textContent),
    ).toEqual(["一、核心结论总结", "二、后续建议"]);
    expect(result.querySelector("h3 + p")?.textContent).toBe("具体内容");
    expect(
      rendered("这是正文中的一、核心结论总结，并非标题").querySelector("h3"),
    ).toBeNull();
  });

  it("leaves fenced/indented code and inline code untouched", () => {
    const result = rendered(
      "```text\n一、核心结论总结\n你好**粗体中文。**继续\n```\n\n    一、保留缩进代码\n\n`你好**粗体中文。**继续`",
    );
    expect(result.querySelectorAll("h3, strong")).toHaveLength(0);
    expect(result.querySelector("pre code")?.textContent).toContain(
      "你好**粗体中文。**继续",
    );
    expect(result.querySelectorAll("code")[1]?.textContent?.trim()).toBe(
      "一、保留缩进代码",
    );
    expect(result.querySelectorAll("code")[2]?.textContent).toBe(
      "你好**粗体中文。**继续",
    );
  });

  it("preserves link URLs with Markdown punctuation and safely sets external link attributes", () => {
    const result = rendered(
      "[示例](https://example.com/a**b**?q=中文) 与 [含加粗](https://example.com/文字**加粗：**内容)",
    );
    const links = result.querySelectorAll("a");
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute("href")).toBe(
      "https://example.com/a**b**?q=%E4%B8%AD%E6%96%87",
    );
    expect(links[1].getAttribute("href")).toContain(
      "/%E6%96%87%E5%AD%97**%E5%8A%A0%E7%B2%97%EF%BC%9A**%E5%86%85%E5%AE%B9",
    );
    expect(links[0].getAttribute("rel")).toBe("noopener noreferrer");
    expect(links[0].getAttribute("target")).toBe("_blank");
  });

  it("sanitizes malicious HTML, markup in headings, and dangerous URLs", () => {
    const result = rendered(
      "一、<img src=x onerror=alert(1)>核心结论总结\n\n**<svg onload=alert(1)>注意。**继续\n\n<script>alert(1)</script>\n\n[危险](javascript:alert(1)) [伪协议](//evil.example) ![坏图](javascript:alert(1))",
    );
    expect(result.querySelector("script, svg, [onerror], [onload]")).toBeNull();
    expect(result.querySelectorAll("img")).toHaveLength(1);
    expect(result.querySelector("img")?.getAttribute("src")).toBe("x");
    expect(result.querySelectorAll("a[href]")).toHaveLength(0);
    expect(result.innerHTML).not.toContain("onerror");
    expect(result.innerHTML).not.toContain("onload");
  });

  it("renders library citations as in-app links without opening a new tab", () => {
    const result = rendered(
      "按《规范》执行[[guide:jiufen-tiaojie]]，参见[[case:abc-123]]。",
    );
    const links = [...result.querySelectorAll("a.chat-cite")];
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute("data-cite")).toBe("guide:jiufen-tiaojie");
    expect(links[0].getAttribute("href")).toContain(
      "/workspace/library?tab=guides&id=jiufen-tiaojie",
    );
    expect(links[1].getAttribute("href")).toContain(
      "/workspace/library?tab=cases&id=abc-123",
    );
    // 站内跳转：不加 target/_blank
    expect(links[0].getAttribute("target")).toBeNull();
    expect(result.textContent).toContain("指导文档");
  });

  it("drops a half-typed citation during streaming", () => {
    expect(rendered("先读一下[[gui").textContent?.trim()).toBe("先读一下");
    expect(rendered("先读一下[[guide:jiufen").textContent?.trim()).toBe("先读一下");
  });
});
