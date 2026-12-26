# BetterDrill 项目结构

BetterDrill 使用 TypeScript、Vite 与 Electron。浏览器和桌面共用练习界面，桌面主进程提供模型接口与系统密钥保护。

## 模块职责

| 模块 | 职责 |
| --- | --- |
| `src/domain.ts` | 题目、作答、计分与计时模型 |
| `src/parser.ts`、`src/recognition.ts` | 文本识别、上下文推断与增量更新 |
| `src/scoring.ts`、`src/allocation.ts` | 答案比较、分值分配、作答状态与成绩 |
| `src/timing.ts` | 开始时间、倒计时与用时计算 |
| `src/storage.ts` | 文档缓存、迁移与显示偏好 |
| `src/views.ts`、`src/score-view.ts`、`src/settings-view.ts` | 页面展示与控件 |
| `src/motion.ts` | 档位滑块、面板过渡与详细设置展开 |
| `src/product.ts` | 软件名称与版本 |
| `src/ai.ts`、`src/ai-types.ts` | 模型任务、参考答案与冲突策略 |
| `src/main.ts` | 用户事件与运行状态协调 |
| `electron/main.cjs`、`electron/preload.cjs` | 桌面窗口与限定 IPC |
| `electron/ai-service.cjs` | 模型请求、流式响应、输出校验与队列 |
| `electron/ai-settings.cjs` | 模型配置与系统密钥保护 |
| `shared/providers.json` | 服务商预设与官方入口 |

## 数据流

文本变更经过识别模块，生成题目与失败记录。界面读取结构化题目，作答和评分由领域模型与判分模块处理。末尾追加可复用前部解析结果，删除、替换和中间插入触发全量识别。

计分规则由分配模块计算各题满分，判分模块计算所得比例。展示层沿用两者的结果。简答支持规范化文字匹配、手动评分及以参考答案为基准的语义检查。

计时使用开始、截止和完成时间戳，视图每秒更新显示。考试状态限制学习工具，提交后进入成绩与复习。

## 本机存储

最近三份题目保存原文、结构、计分和模式设置。显示偏好单独保存。作答与计时属于当前运行状态。历史缓存键和数据目录用于兼容已有用户数据。

模型 API Key 通过系统密钥保护保存。接口调用由桌面主进程完成，网页界面提供本地练习。

## 名称与版本

`package.json` 顶层的 `productName` 定义 `BetterDrill`，`version` 定义版本。桌面窗口、帮助页和打包文件名读取对应字段。顶层字段随桌面包保留，供打包后的应用读取。`index.html` 提供网页加载前的标题，启动后由前端名称模块同步。

## 构建

运行 `npm ci` 安装依赖，`npm run build` 完成类型检查与网页生产构建。`npm run desktop` 启动桌面，`npm run package` 生成 Windows 便携 EXE。

判分与模式细则见 [计分规则](计分规则.md)，接口配置见 [AI 接入与判分](AI接入与判分.md)。
