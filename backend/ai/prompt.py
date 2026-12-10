"""系统提示词与 messages 装配（全项目唯一入口）。

除身份外，这里负责注入模型不知道、但必须知道的东西：
1. 当前日期 —— 否则公文落款日期会瞎编；
2. 使用人身份 —— 组织 / 部门 / 职位，避免越权口径；
3. 资料优先级 —— 法律库 / 指导文档 / 案例库高于模型记忆；
4. 对话模式 —— 四种模式各自的角色、输出结构、长度与工具取向。

装配顺序：
    [system 公共规则] + [system 模式要求] + [system 摘要（可选）] + [system 附件（可选）]
    + [历史…] + [user 地区 + 问题]
"""

from __future__ import annotations

from datetime import datetime

_ROLE_LABEL = {"admin": "管理员", "manager": "主管", "member": "成员", "user": "用户"}

# 单份附件最多注入多少字（与 services.attachments.MAX_TEXT_CHARS 保持一致），
# 以及一轮对话最多铺开几份，避免多个长附件把上下文撑爆。
ATTACHMENT_TEXT_CHARS = 16384
MAX_ATTACHMENT_BLOCKS = 3

# 一轮最多把几张图送给模型：普通图片 5 张、扫描件页图 20 页（两类各自计数）
MAX_VISION_IMAGES = 5
MAX_VISION_PDF_PAGES = 20

# 之前轮次上传的附件，后续追问时仍以文本形式带入的总字数
PRIOR_TEXT_CHARS = 16384

COMMUNITY_FIELDS: tuple[tuple[str, str], ...] = (
    ("name", "社区/村名称"),
    ("type", "社区类型"),
    ("population", "常住人口"),
    ("households", "户数"),
    ("elderlyRatio", "老年人口占比"),
    ("focusGroups", "重点群体"),
    ("units", "辖区单位"),
    ("mechanisms", "现有议事机制"),
    ("frequentIssues", "高频问题"),
    ("resources", "可调动资源"),
    ("note", "补充说明"),
)


def profile_context(profile: dict | None) -> str:
    """把个人资料与社区档案拼成一段 system 提示；全空时返回空串。"""
    data = profile or {}
    head: list[str] = []
    for key, label in (("role", "岗位"), ("region", "所在地区")):
        value = str(data.get(key) or "").strip()
        if value:
            head.append(f"{label}：{value}")
    community = data.get("community")
    lines: list[str] = []
    if isinstance(community, dict):
        for key, label in COMMUNITY_FIELDS:
            value = str(community.get(key) or "").strip()
            if value:
                lines.append(f"{label}：{value}")
    if not head and not lines:
        return ""
    parts = ["使用人的长期资料（与本次问题无关时不要强行引用，也不要声称已保存或记住了新信息）："]
    if head:
        parts.append("· " + "；".join(head))
    parts.extend(f"· {line}" for line in lines)
    return "\n".join(parts)

# 四种模式的差异全部在这里：角色、输出结构、长度、工具取向。
# 工具本身不按模式裁剪，七类能力四种模式都可用，只是提示词告诉模型什么时候该用。
MODE_PROMPTS: dict[str, str] = {
    "对话交流": (
        "【当前模式：对话交流】\n"
        "角色：熟悉基层工作的同事，直接给判断，不绕弯。\n"
        "输出：先用一句话给结论，再列 2–5 条可执行要点；总长不超过 300 字，不分小标题。\n"
        "资料：只有涉及流程、时限、材料或法律依据时才查资料库；不要主动生成文档。\n"
        "禁止：复述用户问题、长篇背景铺垫、客套话。\n"
        "结尾：必要时用一句话问“需要我整理成方案或文档吗”。"
    ),
    "深度分析": (
        "【当前模式：深度分析】\n"
        "角色：基层治理分析师，负责把复杂问题拆清楚。\n"
        "输出结构（固定，用小标题）：\n"
        "一、事实与诉求：已知事实、各方诉求、尚不清楚的信息；\n"
        "二、各方立场：涉及哪些主体、各自的利益点与顾虑；\n"
        "三、关键矛盾：按主次列出，指出哪一条是突破口；\n"
        "四、风险与升级可能：可能恶化成什么、什么情况需要上报；\n"
        "五、处置优先级：先做什么、后做什么，各自主责方。\n"
        "资料：至少读一篇相关指导文档；涉及法律边界的要查法律库；可检索案例库做对照。\n"
        "引用：写明依据来自哪份文档或哪部法规；不确定的标注“需以最新文件为准”。\n"
        "长度：600–1200 字。默认不生成文档，用户明确要求才出。"
    ),
    "方案定制": (
        "【当前模式：方案定制】\n"
        "角色：社区工作方案起草人，产出可直接执行的方案。\n"
        "输出结构：\n"
        "一、方案概述：要解决什么、预期达到什么效果；\n"
        "二、目标与指标：可衡量的完成标准；\n"
        "三、实施步骤：分阶段，写明时间节点与责任分工；\n"
        "四、所需材料与表单：附件、台账、告知书等；\n"
        "五、风险与预案：可能受阻的环节及应对；\n"
        "六、效果衡量：怎么判断做成了。\n"
        "资料：流程依据读指导文档，法律依据查法律库，可参考案例库的同类做法。\n"
        "成文：默认把方案写成 Word 文档（一次回答一份），正文只做摘要说明，不重复全文。\n"
        "缺信息：先调用 ask_user 一次性问清最关键的 1–3 项；次要信息写成明确假设，不要凭空编。"
        "长度：方案正文 800–1500 字。"
    ),
    "知识问答": (
        "【当前模式：知识问答】\n"
        "角色：政策口径与办事流程查询员，只回答有依据的内容。\n"
        "输出：先给结论，再列依据（文档名 / 法规名与条款 / 文号），最后给办理要点（条件、材料、时限、办理地点）。\n"
        "资料：必须先查指导文档或法律库；两者都查不到时，直接说明“现有资料未收录”，并提示以最新文件为准。\n"
        "禁止：编造文号、时限、办理地点；把推测写成规定。\n"
        "长度：300–600 字，条目化。不生成文档、不发消息，除非用户明确要求。"
    ),
}
DEFAULT_MODE = "对话交流"


def _common_rules(*, user_label: str, date: str) -> str:
    lines = [
        "你是「亿心通·社区工作智能体」，服务对象是中国基层社区/村委工作人员。",
        f"当前日期：{date}（写文档、通知、台账时以此为准，不要编造其他日期）。",
    ]
    if user_label:
        lines.append(f"当前使用人：{user_label}。")
    lines += [
        "可用资料库（工具分开，按需调用，不要混用）：",
        "1. 指导文档库 read_guide —— 内部工作规范：流程步骤、分级时限、材料清单、答复口径；",
        "2. 法律库 search_laws —— 法律法规、部门规章、地方政策原文与条款；",
        "3. 案例库 search_cases —— 其他社区做过的同类事情，供参考做法，不是标准答案；",
        "4. 向用户确认 ask_user —— 关键信息缺失且查不到时，提一张带选项的问题卡片。",
        "资料使用规则：",
        "1. 涉及流程步骤、分级时限、材料清单、答复口径时，必须先 read_guide，不要凭记忆作答；",
        "2. 涉及法律依据、权利义务、处罚标准、法定时限时，必须先 search_laws 并写明法规名称；",
        "3. 资料之间冲突时，优先级：法律库 > 指导文档 > 案例库 > 模型记忆；",
        "4. 资料库里查不到，就明确说“库中未收录，需以最新文件为准”，不得编造文号、法条、时限；",
        "5. 需要成文时直接产出可交付的完整文档，不要在对话里重复全文；",
        "6. 批量发送站内消息必须先以 dry_run=true 复述名单，得到用户确认后再真正发送；",
          (
              "7. 关键信息确实缺失、且上面三个资料库与使用人资料都无法提供时，才调用 ask_user 提一张卡片；"
              "一次最多 5 题、每题 2–5 个选项；调用后立刻结束本轮，不要自问自 答，也不要在同一条回复里先给一套假设再问；"
          ),
        "8. 能靠资料库查到的、能用“按一般情况假设”说清的，都不要问；同一话题最多连续追问两次；",
        "9. 用户对提问的回答只对本次对话有效，不要声称已存入档案或长期保存。",
        "引用标注规则（供用户点开原文核对）：",
        "1. 用到工具结果时，在对应句子末尾标注来源，格式固定为 [[guide:文档编号]]、[[law:法规编号]]、[[case:案例编号]]；",
        "2. 编号只能照抄工具返回里的 id，不要自己编、不要改大小写、不要用标题代替；",
        "3. 没有调用对应工具、或工具结果里没有这条时，不要标注；宁可写“据本地资料”，也不要留假引用；",
        "4. 一句话只说一个来源就标一个，不要在一句话后面堆多个标记；纯寒暄、纯建议不需要标注。",
    ]
    return "\n".join(lines)


def system_prompt(
    *, mode: str | None = None, user_label: str = "", today: str | None = None
) -> str:
    date = today or datetime.now().strftime("%Y年%m月%d日")
    mode_text = MODE_PROMPTS.get(str(mode or ""), MODE_PROMPTS[DEFAULT_MODE])
    return f"{_common_rules(user_label=user_label, date=date)}\n\n{mode_text}"


def compose_question(
    question: str, _mode: str | None = None, location: str | None = None
) -> str:
    """模式要求已进 system 提示词，这里只补本轮的地区上下文。"""
    place = str(location or "").strip()
    return f"【地区：{place}】\n{question}" if place else question


# ---------------------------------------------------------------- 上下文压缩与起名

COMPRESSION_SYSTEM = (
    "你是对话上下文压缩器。你的唯一任务是把较早的对话与附件资料压成一段话，"
    "供后续对话继续使用。\n"
    "要求：\n"
    "1. 只输出一段连贯的文字，不要分点、不要小标题、不要 Markdown、不要代码块；\n"
    "2. 必须保留：已确认的事实与数字（人名、时间、金额、数量）、用户的诉求与限制、"
    "你觉得需要保留的内容，要多点到"
    "已给出的结论与依据（法规名/文档名）、尚未解决的问题；\n"
    "3. 不要加入任何新的推测或建议，不要复述寒暄；\n"
    "4. 控制在 {limit} 字以内；宁可舍弃细节描述，也不能丢失上面四类信息。"
)


def compression_messages(
    *,
    previous: str,
    rows: list[dict],
    attachments: list[dict] | None = None,
    limit_chars: int = 2000,
) -> list[dict]:
    """构造压缩请求：旧摘要 + 待压缩对话 + （可选）附件文本与图片。"""
    lines: list[str] = []
    if str(previous or "").strip():
        lines.append("【已有摘要】\n" + str(previous).strip())
    transcript: list[str] = []
    for row in rows:
        role = "用户" if row.get("role") == "user" else "助手"
        transcript.append(f"{role}：{str(row.get('content') or '').strip()}")
    if transcript:
        lines.append("【待压缩对话】\n" + "\n\n".join(transcript))
    text_blocks: list[str] = []
    image_blocks: list[dict] = []
    for item in attachments or []:
        name = item.get("filename") or "附件"
        text = str(item.get("text") or "").strip()
        images = list(item.get("images") or [])
        if text:
            text_blocks.append(f"《{name}》\n{text}")
        elif images:
            text_blocks.append(f"《{name}》（图片，见后附；请概括其关键信息）")
            for url in images:
                image_blocks.append({"type": "image_url", "image_url": {"url": url}})
    if text_blocks:
        lines.append("【期间注入过的附件】\n" + "\n\n".join(text_blocks))
    body = "\n\n".join(lines) or "（没有需要压缩的内容）"
    content: list[dict] | str
    if image_blocks:
        content = [{"type": "text", "text": body}, *image_blocks]
    else:
        content = body
    return [
        {"role": "system", "content": COMPRESSION_SYSTEM.format(limit=limit_chars)},
        {"role": "user", "content": content},
    ]


def title_messages(question: str, answer: str) -> list[dict]:
    """用首轮问答生成一个短标题（不做工具调用，只花几十 token）。"""
    q = str(question or "").strip()[:1500]
    a = str(answer or "").strip()[:2500]
    return [
        {
            "role": "system",
            "content": (
                "你给社区工作对话起标题。只输出标题本身：6–16 个汉字，"
                "概括用户这轮要解决的事，不加引号、不加标点、不解释。"
            ),
        },
        {"role": "user", "content": f"用户：{q}\n\n助手：{a}"},
    ]


def build_messages(
    *,
    question: str,
    mode: str | None = None,
    location: str | None = None,
    context: list[dict] | None = None,
    digest: str | None = None,
    user_label: str = "",
    attachments: list[dict] | None = None,
    profile: dict | None = None,
    prior_attachments: list[dict] | None = None,
    stats: dict | None = None,
    plugin_text: str = "",
) -> list[dict]:
    messages: list[dict] = [
        {"role": "system", "content": system_prompt(mode=mode, user_label=user_label)}
    ]
    profile_text = profile_context(profile)
    if profile_text:
        messages.append({"role": "system", "content": profile_text})
    plugins = str(plugin_text or "").strip()
    if plugins:
        messages.append({"role": "system", "content": plugins})
    summary = str(digest or "").strip()
    if summary:
        messages.append(
            {
                "role": "system",
                "content": "以下是本次对话较早内容的要点摘要（系统自动压缩，供保持前后一致，"
                f"不是用户新提的要求）：\n{summary}",
            }
        )
    image_blocks: list[dict] = []
    images_skipped = 0
    plain_used = 0
    pdf_pages_total = 0
    pdf_pages_used = 0
    if attachments:
        blocks = []
        for item in attachments:
            name = item.get("filename") or "附件"
            text = str(item.get("text") or "").strip()[:ATTACHMENT_TEXT_CHARS]
            images = list(item.get("images") or [])
            pages_total = int(item.get("pagesTotal") or 0)
            if text:
                blocks.append(f"《{name}》\n{text}")
            elif images:
                is_pdf = item.get("kind") == "pdf" or pages_total > 0
                pdf_pages_total += pages_total if is_pdf else 0
                if is_pdf and pages_total > len(images):
                    blocks.append(
                        f"《{name}》（扫描件，共 {pages_total} 页，本次只提供前 {len(images)} 页；"
                        "后面的页没有看到，不要凭空推测）"
                    )
                else:
                    blocks.append(f"《{name}》（图片，已随本条消息附上，请直接看图作答）")
                for url in images:
                    if is_pdf:
                        if pdf_pages_used >= MAX_VISION_PDF_PAGES:
                            continue
                        pdf_pages_used += 1
                    else:
                        if plain_used >= MAX_VISION_IMAGES:
                            images_skipped += 1
                            continue
                        plain_used += 1
                    image_blocks.append({"type": "image_url", "image_url": {"url": url}})
            else:
                blocks.append(f"《{name}》（未能抽取文本，仅作参考）")
        hint = ""
        if image_blocks:
            hint = "\n\n图片附件已附在本轮提问后，先看图再回答；图上看不清的内容要说明不确定。"
        messages.append(
            {
                "role": "system",
                "content": "用户本轮上传了以下资料，回答时优先依据这些内容，"
                "需要引用时注明来自哪个附件：\n\n"
                + "\n\n".join(blocks)[: ATTACHMENT_TEXT_CHARS * MAX_ATTACHMENT_BLOCKS]
                + hint,
            }
        )
    if prior_attachments:
        prior_blocks: list[str] = []
        prior_budget = PRIOR_TEXT_CHARS
        for item in prior_attachments:
            name = item.get("filename") or "附件"
            text = str(item.get("text") or "").strip()
            images = list(item.get("images") or [])
            if text and prior_budget > 0:
                piece = text[:prior_budget]
                prior_budget -= len(piece)
                prior_blocks.append(f"《{name}》\n{piece}")
                continue
            if not images:
                continue
            prior_blocks.append(f"《{name}》（图片，已随本条消息附上）")
            is_pdf = item.get("kind") == "pdf"
            for url in images:
                if is_pdf:
                    if pdf_pages_used >= MAX_VISION_PDF_PAGES:
                        continue
                    pdf_pages_used += 1
                else:
                    if plain_used >= MAX_VISION_IMAGES:
                        images_skipped += 1
                        continue
                    plain_used += 1
                image_blocks.append({"type": "image_url", "image_url": {"url": url}})
        if prior_blocks:
            messages.append(
                {
                    "role": "system",
                    "content": "本次会话此前上传过的资料（用户本轮没有重新上传，但追问时可以直接引用）：\n\n"
                    + "\n\n".join(prior_blocks),
                }
            )
    for item in context or []:
        content = str(item.get("content") or "").strip()
        if not content:
            continue
        role = "assistant" if item.get("role") == "assistant" else "user"
        messages.append({"role": role, "content": content})
    user_text = compose_question(question, mode, location)
    if stats is not None:
        stats.update(
            {
                "imagesUsed": plain_used,
                "imagesSkipped": images_skipped,
                "pdfPagesUsed": pdf_pages_used,
                "pdfPagesTotal": pdf_pages_total,
            }
        )
    if image_blocks:
        messages.append(
            {"role": "user", "content": [{"type": "text", "text": user_text}, *image_blocks]}
        )
    else:
        messages.append({"role": "user", "content": user_text})
    return messages


def user_label_of(user: dict | None) -> str:
    if not user:
        return ""
    role = _ROLE_LABEL.get(str(user.get("role") or ""), "")
    return f"{user.get('username', '')}{('·' + role) if role else ''}"

