"""提示词与资料库工具的行为约束。

保护两件事：
1. 四种模式真的有区别（提示词没有写串、未知模式有兜底）；
2. 三个资料库各用各的工具，不混成一个检索入口。
"""

from __future__ import annotations

from backend.ai.prompt import compose_question, system_prompt

# 每种模式独有的特征词，用来确认提示词没有被写串
SIGNATURES = {
    "对话交流": "不超过 300 字",
    "深度分析": "关键矛盾",
    "方案定制": "实施步骤",
    "知识问答": "办理要点",
}


def test_each_mode_has_its_own_section() -> None:
    for mode, keyword in SIGNATURES.items():
        text = system_prompt(mode=mode)
        assert keyword in text, f"{mode} 缺少自己的要求"
        for other, other_keyword in SIGNATURES.items():
            if other == mode:
                continue
            assert other_keyword not in text, f"{mode} 混入了 {other} 的要求"


def test_unknown_mode_falls_back_to_default() -> None:
    assert system_prompt(mode="不存在的模式") == system_prompt(mode="对话交流")
    assert system_prompt(mode=None) == system_prompt(mode="对话交流")


def test_common_rules_mention_three_libraries() -> None:
    text = system_prompt(mode="对话交流")
    for tool in ("read_guide", "search_laws", "search_cases"):
        assert tool in text, f"公共规则没有提到 {tool}"


def test_libraries_have_separate_tools() -> None:
    from backend.ai.tools import CHAT_TOOLS

    names = [item["function"]["name"] for item in CHAT_TOOLS]
    for name in ("read_guide", "search_cases", "search_laws"):
        assert name in names, f"工具列表缺少 {name}"
    assert "read_law" not in names, "法律库不应再拆成检索+全文两个工具"


def test_compose_question_drops_mode_label() -> None:
    text = compose_question("邻居空调外机噪音怎么办", "深度分析", "海淀区")
    assert "需求类型" not in text
    assert "海淀区" in text
    assert "邻居空调外机噪音怎么办" in text


def test_compose_question_without_location_is_plain() -> None:
    assert compose_question("怎么申请低保", "知识问答", None) == "怎么申请低保"
