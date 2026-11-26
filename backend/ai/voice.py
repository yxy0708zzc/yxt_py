"""语音能力：TTS 与 ASR，走通用 OpenAI 兼容协议（不绑定任何厂商）。

只依赖三个配置：base_url + api_key + model。
可用服务举例（都兼容同一套路径，换 base_url 即可）：
    OpenAI      https://api.openai.com/v1
    通义千问     https://dashscope.aliyuncs.com/compatible-mode/v1
    Moonshot    https://api.moonshot.cn/v1
    本地 vLLM   http://127.0.0.1:8000/v1

接口约定：
    POST {base_url}/audio/speech          文本 -> 音频流（stream=true 时逐片返回）
    POST {base_url}/audio/transcriptions  音频片段 -> 文本

降级策略：
- 配置为空或服务不可用时，接口返回 501，前端自动退回"无语音"，不影响对话主流程。
"""
