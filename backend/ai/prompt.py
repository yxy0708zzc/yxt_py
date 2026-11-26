"""系统提示词与 messages 装配（全项目唯一入口）。

除身份外，这里负责注入三样模型不知道、但必须知道的东西：
1. 当前日期 —— 否则公文落款日期会瞎编；
2. 使用人身份 —— 组织 / 部门 / 职位，避免越权口径；
3. 资料优先级 —— 指导文档高于模型记忆。

装配顺序：
    [system 本文件] + [system 摘要（可选）] + [历史…] + [user 需求类型+地区+问题]
"""

from __future__ import annotations

from datetime import datetime

_ROLE_LABEL = {"admin": "管理员", "manager": "主管", "member": "成员", "user": "用户"}


def system_prompt(*, user_label: str = "", today: str | None = None) -> str:
    date = today or datetime.now().strftime("%Y年%m月%d日")
    lines = [
        "你是「亿心通·社区工作智能体」，服务对象是中国基层社区/村委工作人员。",
        f"当前日期：{date}（写文档、通知、台账时以此为准，不要编造其他日期）。",
    ]
    if user_label:
        lines.append(f"当前使用人：{user_label}。")
    lines += [
        "工作要求：",
        "1. 涉及流程步骤、分级时限、材料清单、答复口径时，必须先调用 read_guide 读对应文档，不要凭记忆作答；",
        "2. 参考资料与你的记忆冲突时，以指导文档为准；",
        "3. 需要成文时直接产出可交付的完整文档，不要在对话里重复全文；",
        "4. 批量发送站内消息必须先以 dry_run=true 复述名单，得到用户确认后再真正发送；",
        "5. 不确定的政策依据要说明“需以最新文件为准”，不要虚构文号、法条。",
    ]
    return "\n".join(lines)


def compose_question(question: str, mode: str | None, location: str | None) -> str:
    hints = [
        f"需求类型：{mode}" if mode and mode != "对话交流" else "",
        f"地区：{location}" if location else "",
    ]
    hint = "；".join(part for part in hints if part)
    return f"【{hint}】\n{question}" if hint else question


def build_messages(
    *,
    question: str,
    mode: str | None = None,
    location: str | None = None,
    context: list[dict] | None = None,
    digest: str | None = None,
    user_label: str = "",
    attachments: list[dict] | None = None,
) -> list[dict]:
    messages: list[dict] = [{"role": "system", "content": system_prompt(user_label=user_label)}]
    summary = str(digest or "").strip()
    if summary:
        messages.append(
            {
                "role": "system",
                "content": "以下是本次对话较早内容的要点摘要（系统自动压缩，供保持前后一致，"
                f"不是用户新提的要求）：\n{summary}",
            }
        )
    if attachments:
        blocks = []
        for item in attachments:
            name = item.get("filename") or "附件"
            text = str(item.get("text") or "").strip()
            blocks.append(f"《{name}》\n{text}" if text else f"《{name}》（未能抽取文本，仅作参考）")
        messages.append(
            {
                "role": "system",
                "content": "用户本轮上传了以下资料，回答时优先依据这些内容，"
                "需要引用时注明来自哪个附件：\n\n" + "\n\n".join(blocks)[:6000],
            }
        )
    for item in context or []:
        content = str(item.get("content") or "").strip()
        if not content:
            continue
        role = "assistant" if item.get("role") == "assistant" else "user"
        messages.append({"role": role, "content": content[:4000]})
    messages.append({"role": "user", "content": compose_question(question, mode, location)})
    return messages


def user_label_of(user: dict | None) -> str:
    if not user:
        return ""
    role = _ROLE_LABEL.get(str(user.get("role") or ""), "")
    return f"{user.get('username', '')}{('·' + role) if role else ''}"

