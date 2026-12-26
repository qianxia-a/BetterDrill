# AI 接入与判分

桌面版支持兼容 Chat Completions 的模型接口。设置页提供服务商预设、密钥申请入口、官方接口文档、模型列表及连接检查。

## 服务商配置

| 服务商 | 默认 API 地址 | 模型填写 |
| --- | --- | --- |
| OpenAI | https://api.openai.com/v1 | 选择账号可用模型 |
| Google Gemini | https://generativelanguage.googleapis.com/v1beta/openai | Gemini 模型 ID |
| DeepSeek | https://api.deepseek.com/v1 | 如 deepseek-chat |
| 通义千问 / 阿里云百炼 | https://dashscope.aliyuncs.com/compatible-mode/v1 | 如 qwen-plus，密钥地域与地址一致 |
| 智谱 GLM | https://open.bigmodel.cn/api/paas/v4 | 平台提供的模型 ID |
| 月之暗面 Kimi | https://api.moonshot.cn/v1 | Kimi 开放平台模型 ID |
| 硅基流动 | https://api.siliconflow.cn/v1 | 包含机构前缀的完整模型 ID |
| 火山方舟 / 豆包 | https://ark.cn-beijing.volces.com/api/v3 | 模型 ID 或推理接入点 ID |
| 自定义 / 本机服务 | 按服务提供方填写 | 按服务提供方填写 |

选择服务商会填入地址，API 地址仍可修改。密钥应使用对应服务商的 API Key。切换服务商后填写该服务商的密钥。点击“获取模型”后，原模型框展开列表，点击选项填入同一控件；支持手动填写与输入筛选。服务商支持范围、账号权限和计费以对应平台为准。

基础地址末尾由程序补充 `/chat/completions`，也可填写该接口的完整地址。远程地址采用 HTTPS，本机服务支持回环地址的 HTTP。

密钥框按已保存密钥的长度显示密码圆点，右侧“显示 / 隐藏”切换可见状态。保存操作沿用尚未编辑的密钥。密钥通过 Windows 系统加密保存；系统加密暂不可用时保留在本次运行内存中。

## 连接检查

“检查连接”发送简短请求，验证当前地址、密钥和模型。成功显示“连接通过”；失败显示“连接失败”，下方展示服务返回的错误原文。原文中的当前密钥会被遮盖。

程序使用流式请求，兼容要求流式输出的接口，同时支持事件流和常规 JSON 回复。OpenAI 推理模型采用对应的 `max_completion_tokens` 参数。

连接成功表明接口能够返回内容；题目请求还会核查答案结构与内容。供应商要求的输出长度、调用额度和模型权限仍参与实际请求结果。

## 检查方法

检查方法按题型逐行呈现，通过分段选项分别选择单选、多选、判断、填空和简答的检查方法，默认采用“对照原答案”。

“对照原答案”沿用程序中的答案比较。选择、判断核对标准答案；填空核对可接受答案；简答完整文字规范化相等时给满分，其余使用手动评分。

“混合”把原答案作为事实基准，使用 AI 核对作答的含义和完整性。填空按空给出结果，简答按整题给出结果。允许同义表达、语序和字数变化；关键内容遗漏、含义矛盾、否定或数字变化参与判定。选择、判断与多选计分继续遵循选项规则。混合检查沿用原答案，答案冲突设置用于独立的 AI 解题结果。

检查反馈判定，答案与解析保持隐藏。编辑作答后，清除该题的语义检查结果。AI 判断具有误差，正式用途需结合题目与模型核对。

答题期间保存的检查方法和答案策略用于下一轮练习，当前作答沿用本轮规则。

## AI 解析

API 地址、密钥和模型齐备后启用“AI 解析”。每题入口位于检查操作栏。详细度在作答页顶部统一选择，也可在设置页调整默认值。

仅答案提供结论；简析提供结论与核心依据；详解面向入门者说明概念、符号、步骤和例子。有答案时默认使用原答案与本地检查，缺答案且有作答时由 AI 补齐。空答在本地计零分。考试期间上述学习工具暂停使用，交卷后开放。

展开答案或 AI 解析后锁定本题作答。提交后的解析用于学习，已确认成绩沿用本轮结果。答案冲突可选择原文优先、AI 优先或每次询问。

题目请求失败显示“答案获取失败”。资料不足或回复格式有误时显示“未能思考到正确答案”；网络和配置问题显示“请检查网络或 API 设置”。连接检查采用独立的连接状态文案。

## 数据与用量

按当前题目的结构字段发送题干、选项、参考答案和相关作答。文档标题、文件路径、题库全文和历史聊天排除在请求之外。模型输出以纯文本展示。

同题、作答、模型和档位相同时可复用成功结果。缓存按接口与凭据隔离。连接检查使用新请求。单次练习允许 2 个模型任务并行，每次网络请求超时为 45 秒。重新练习和修改配置会使旧回复失效。

网页交付提供本地练习，模型接口由桌面主进程接入。

## 官方资料

[OpenAI Chat Completions](https://platform.openai.com/docs/api-reference/chat)、[OpenAI Python 请求参数](https://github.com/openai/openai-python/blob/main/src/openai/types/chat/completion_create_params.py)、[Gemini 兼容接口](https://ai.google.dev/gemini-api/docs/openai)、[DeepSeek](https://api-docs.deepseek.com/)、[阿里云百炼](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope)、[智谱](https://docs.bigmodel.cn/cn/guide/develop/openai/introduction)、[Kimi](https://platform.moonshot.cn/docs/guide/start-using-kimi-api)、[硅基流动](https://docs.siliconflow.cn/cn/api-reference/chat-completions/chat-completions)、[火山方舟](https://www.volcengine.com/docs/82379/1330310)。
