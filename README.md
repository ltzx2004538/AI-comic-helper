# AI-comic-helper

[功能](#功能) · [安装](#安装) · [配置](#配置) · [运行](#运行) · [调试](#调试) · [测试](#测试) · [让 Claude Code 帮你安装](INSTALL_CLAUDE.md)

在本机运行的漫画制作助手，由两部分组成：**台词管理**（Dialogue Board，写和润色人物对白）和**画质增强**（`image/`，用本机显卡修图）。

台词管理按"作品 → 场景 → 台词"管理，角色由你自己定义。每句台词同时保存中文和英文，可以调用大模型（LLM）润色、翻译，或者讨论剧情、续写台词。

## 功能

- **作品**：首页是作品列表。一个作品管理自己的所有场景和所有人物；人物只需要在作品里添加一次，之后每个场景直接勾选登场人物。
- **场景和台词**：按场景管理台词，每句台词有固定编号（`L001`、`L002`……），显示为"中文名：中文台词"和"英文名: 英文台词"两行。另有"背景介绍"和"旁白"两种特殊说话人。
  - 鼠标移到某一行时，行尾出现五个图标：编辑、润色、翻译、复制（把中英文连同说话人名复制到剪贴板）、删除。
  - **翻译**：只有中文或只有英文的句子才有这个图标，补上缺的那种语言，不改写原句，提示词很短，省 token。对译文不满意就用润色。翻译默认用 `.env` 里 `LLM_TRANSLATE_MODEL` 指定的便宜模型。
  - **批量翻译**：点场景标题行右边的"批量翻译"，用每句最左边的开关选中要翻译的台词，再点底部的"批量翻译"，写上风格（可选，例如"简短，美漫"），一次请求翻译全部；译文可以修改后一起保存。
  - 拖动 ID 前面的手柄可以调整台词顺序（也可以选中手柄后按 ↑ ↓ 键）。
  - **回收站**：删掉的台词先进本场景的回收站。点场景标题行的垃圾桶图标打开，每句都能"恢复"到原来的位置；勾选（可全选）后点"彻底删除"才会永久删掉。
  - 作品页拖动场景卡片上的手柄可以调整场景顺序（也可以选中手柄后按方向键）。
  - 一个场景太长时，点作品页场景卡片上的**复制**图标，新场景带上原剧本参考和登场人物，不带台词，接着写。
- **人物**：在作品页"管理人物"里添加；新建或编辑场景时勾选登场人物，也可以在场景页"管理登场人物"里从作品加入、新建或移出。人物资料在作品里只有一份，改一次所有场景都生效。每个人物有英文名，以及三个可选属性：
  - **中文名**：显示在中文台词前，也让 LLM 统一用这个译名；
  - **性格**：性格特点和说话方式，润色和剧情讨论时发给 LLM；
  - **台词参考**：粘贴这个人物以前的台词，或填台词页面链接，作为模仿说话方式的参考。
  - 点**从台词参考生成性格**，LLM 会把台词参考（例如 3 万字的 quotes 页面）总结成约 300 字的性格档案。之后润色和剧情讨论只发送这份档案，不再每次发送整个台词参考，能省下大量 token。
- **原剧本参考**：新建场景时，或者点场景名旁边的齿轮按钮，可以粘贴这一段的原台词，也可以只填剧本网页链接。润色和剧情讨论时会自动带上。
- **AI 润色**：按 3 种可自定义的风格各生成一个版本（中英双语），选一个再改，确认后保存。风格在 `/styles` 页面设置。
- **剧情讨论**：场景页右下角的浮窗聊天，和 AI 讨论人物动机、冲突和后续发展。AI 能看到本场景的台词、人物设定和原剧本参考。AI 建议的台词显示成卡片，点"加入台词"就加到场景末尾；说"L109 后面加一句"这类话时，卡片标出"插入到 L109 之后"，点"插入"就放到那个位置；也可以让它生成路人、杂鱼这类人物（如"帮我生成四个劫匪"），人物卡片点"加入人物"就加进本场景和作品的人物列表；让它修改已有人物的中文名或性格时，卡片带上那个人物，点"替换人物"直接更新；对话按场景保存在浏览器里。回复失败时只显示错误代码（如 error code 503，模型繁忙），点下面的重试图标就能重新发送。
- **AI 日志**：每次润色和剧情讨论（包括失败的）分别记录到 `logs/refine.jsonl` 和 `logs/chat.jsonl`，方便分析结果为什么不对或为什么失败。各保留最近 100 条。
- **测试连接**：顶部"测试连接"页逐个或一次性测试 `.env` 里的每个模型能不能用，失败时说明原因（额度用完、服务繁忙、key 无效、模型名不对、超时、连不上）。连不上 LLM 时先来这里看。
- **画质增强**（`/ai-image`，顶部按钮进入）：先选功能：服装特化修复（整套照设定稿修，或只修用绿漆涂掉的部件）、服装材质提升、重点修复（只修圈出来的地方）、手动修图（提示词自己写，最多 10 张图，自选比例和尺寸）→ 填表 → 提交，结果出现在右侧，可以导出，或点铅笔写意见再修一次。画图都在本机。**离线模式**的开关只决定谁来看图和检查：关掉时用 Claude（需要已登录的 Claude Code，图片会发给 Claude），打开时用本地模型，不联网，图片只放在 `.env` 的 `AI_IMAGE_PRIVATE_DIR`。需要另外准备本地修图文件夹（`.env` 的 `AI_IMAGE_DIR`）。
- **界面语言**：可以切换中文和英文。

润色使用的规则来自 `.claude/skills/dialogue-refiner/SKILL.md`。这份 skill 同时也给 Claude Code 使用，所以网页和对话里的润色规则是一致的。想写别的角色或别的风格，改这份 skill 就行，不用改代码。

## 环境要求

台词管理：

- [Node.js](https://nodejs.org/) **20.12 或更高版本**：后端用到了内置的 `process.loadEnvFile` 和 `fetch`。开发时的自动重启用的是 `node --watch`。
- 至少一个 **OpenAI 兼容接口**的 LLM 服务，例如 Google AI Studio 的 Gemini（有免费额度）、Groq、OpenRouter，或者本地运行的 Ollama / LM Studio。没有配置 LLM 时，网页的其他功能照常可用，只是不能使用 AI 功能。

画质增强（可选，不装不影响台词管理）：

- Windows，NVIDIA 显卡。目前只在 16 GB 显存（RTX 4080）上用过。
- 约 70 GB 空闲空间（模型约 49 GB，另加 ComfyUI）。
- Python 3，用来建独立环境。
- 非离线模式需要装好并登录 [Claude Code](https://claude.com/claude-code)，由它看图；离线模式不需要。

## 安装

**用 Claude Code 安装**：克隆后在项目文件夹里打开 Claude Code，说"按 INSTALL_CLAUDE.md 安装"。它会先检查环境，下载前会问你，API key 由你自己填。

**自己安装：**

### 1. 台词管理

```bash
git clone https://github.com/ltzx2004538/AI-comic-helper.git
cd AI-comic-helper
npm install
```

> Windows PowerShell 如果禁止运行 `.ps1` 脚本，把下文所有的 `npm` 换成 `npm.cmd`、`npx` 换成 `npx.cmd`。

### 2. 画质增强（可选）

1. 下载 [ComfyUI v0.50.0](https://github.com/Comfy-Org/ComfyUI/releases/tag/v0.50.0) 的 `ComfyUI_windows_portable_nvidia.7z`，解压到 `image/mvp/`。不用装自定义节点，也不用手动启动它。
2. 建 Python 环境：

   ```bash
   cd image/mvp
   python -m venv tools/psdenv
   tools/psdenv/Scripts/python.exe -m pip install numpy opencv-python-headless pillow
   ```

3. 下载模型，放进 `image/mvp/models/` 的对应子文件夹。文件清单、来源和用途见 [INSTALL_CLAUDE.md 的 3.3](INSTALL_CLAUDE.md#33-模型)。下载前先看各模型的许可。
4. 在 `.env` 里填 `AI_IMAGE_DIR`（`image/mvp` 的完整路径）。要用离线模式再填 `AI_IMAGE_PRIVATE_DIR`，必须在本项目外面。

> 现状：**手动修图**用 MiniMax H3-Image。服装特化修复、材质提升、重点修复的代码还在用 Qwen-Image 2.1，没有下载这个模型时不能用，计划换成 MiniMax。

## 配置

复制配置模板，然后填写你要用的 LLM 服务：

```bash
cp .env.example .env
```

以 Gemini 为例（在 https://aistudio.google.com/apikey 申请 API Key）：

```ini
LLM_PROVIDERS=gemini
LLM_GEMINI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_GEMINI_API_KEY=你的 API Key
LLM_GEMINI_MODELS=gemini-3.5-flash,gemini-3.5-flash-lite
# 长上下文模型可以把整部剧本全文发过去，由模型自己找到当前场景
LLM_GEMINI_REFERENCE_MAX_CHARS=300000
```

| 变量 | 说明 |
| --- | --- |
| `LLM_PROVIDERS` | 启用的服务名，用逗号分隔，例如 `gemini,ollama`。第一个服务的第一个模型是默认模型 |
| `LLM_<NAME>_BASE_URL` | 该服务的 OpenAI 兼容接口地址 |
| `LLM_<NAME>_API_KEY` | API Key，本地模型可以不填 |
| `LLM_<NAME>_MODELS` | 模型名，用逗号分隔，每个都会出现在网页的模型下拉菜单里 |
| `LLM_<NAME>_REFERENCE_MAX_CHARS` | 可选，用这个服务时每份参考资料最多发送的字数 |
| `REFERENCE_MAX_CHARS` | 每份参考资料默认最多发送的字数（默认 20000），本地小模型可以调小 |
| `LLM_TIMEOUT_MS` | 请求超时时间（默认 120000 毫秒） |
| `PORT` | 后端端口（默认 3000） |

Groq、OpenRouter、Ollama、LM Studio 的填写示例都在 `.env.example` 里。`.env` 不会被提交到 Git。修改 `.env` 后需要重启服务。

## 运行

**日常使用**：先构建前端，再启动服务。

```bash
npm start
```

然后打开 http://localhost:3000 。

**开发**：前后端改代码后都会自动生效，需要开两个终端：

```bash
npm run server:watch   # 后端：改了 server.js / server/*.js 自动重启
npm run dev            # 前端：Vite 热更新
```

然后打开 http://localhost:5173 。

服务只监听 `127.0.0.1`，只能在本机访问。

## 调试

### 启动不了

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| PowerShell 报"无法加载文件 …\npm.ps1，因为在此系统上禁止运行脚本" | PowerShell 里的 `npm` 实际运行的是 `npm.ps1`，被执行策略拦下，还没读到 `package.json` | 改用 `npm.cmd start`；或在 cmd / Git Bash 里运行；或执行一次 `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| 报 `EADDRINUSE` | 3000 端口已被占用，常见是开发用的 `npm run server:watch` 还开着 | 关掉占用端口的进程，或在 `.env` 里改 `PORT` |

### AI 没有结果

1. 先打开"测试连接"页（`/llms`），它会说明是额度用完、key 无效、模型名不对还是连不上。
2. 看日志，每行一条 JSON，最新的在最后：
   - `logs/refine.jsonl`：润色。`modelOutput` 是模型的原始回复，`error` 是失败原因，`rejectedOutput` 是格式不对被重试的那次。
   - `logs/chat.jsonl`：剧情讨论。
3. 改了 `.env` 要重启服务才生效。

### 修图失败

| 看哪里 | 内容 |
| --- | --- |
| 结果卡片 | 失败原因（Claude 没回应、修图引擎出错、超时……） |
| `image/log/log/ai-image.jsonl` | 每个任务走到哪一步，只留 24 小时 |
| `image/developer/log/` | 离线模式打开"开发者模式"后的任务记录；`engine.log` 是 ComfyUI 自己的输出，缺模型、显存不够都在这里 |

常见原因：模型文件没放对文件夹或没下完；显存被游戏占用；`AI_IMAGE_DIR` 没填或不是完整路径；离线模式的 `AI_IMAGE_PRIVATE_DIR` 放在了项目里面。

### 单独调试一部分

- 后端：`node --inspect server.js`，在 Chrome 打开 `chrome://inspect` 下断点。
- 换端口另开一份：PowerShell 里 `$env:PORT=3001; node server.js`。它和 3000 那份读写同一个 `dialogue.json`。
- 只跑一个测试文件：`node --test test/api/refine.test.js`。
- 修图程序的参数：`image/mvp/tools/psdenv/Scripts/python.exe image/mvp/scripts/manual_job.py --help`。

## 测试

```bash
npm test
```

- `test/api/`：启动真实的后端，用临时的模拟数据测试所有接口（作品、场景、台词、排序、人物、风格、润色、翻译、剧情讨论、生成性格、参考链接、旧数据迁移）。
- `test/client/`：测试前端的请求函数、工具函数和中英文案。
- 需要 AI 的功能用一个假的 LLM（`test/helpers/mockLlm.js`）返回模拟回复，不会调用真实模型，也不需要 API key。测试不会改动你的 `dialogue.json`、`styles.json` 和 `.env`。

## 数据文件

| 文件 | 内容 |
| --- | --- |
| `dialogue.json` | 作品、人物、场景和台词。第一次运行时自动创建，不提交到 Git。旧版文件（人物存在各个场景里）第一次读取时会自动合并成一个作品，原文件备份为 `dialogue.json.before-works.bak` |
| `styles.json` | 润色的 3 种默认风格，在 `/styles` 页面保存后生成，不提交到 Git；没有时用内置的三种 |
| `logs/refine.jsonl`、`logs/chat.jsonl` | 最近 100 次 AI 润色 / 剧情讨论的记录，不提交到 Git |

**Git 里只有代码、文档和脚本。** 图片、模型、测试数据和用户数据（包括服装设定 `image/costumes/`、LoRA 列表 `image/mvp/loras.json`）只留在本机。`image/` 默认全部忽略，要进 Git 的位置在 `.gitignore` 里逐个放行。

## 项目结构

```
server.js          后端入口（Node 原生 http）：/api 接口、托管 dist/、读写 dialogue.json
server/            LLM 客户端、提示词、润色、翻译、剧情讨论、参考资料抓取、AI 日志
client/            前端（React + Vite）：page/ 页面、component/ 组件、service/ 请求与工具、translation/ 中英文案
image/             修图：mvp/scripts/ 程序、rules/ 内容检查规则、docs/ 文档（说明见 image/README.md）
INSTALL_CLAUDE.md  给 Claude Code 的安装操作文件
prd/               产品需求文档
plans/             开发计划
test/              测试：api/ 后端接口、client/ 前端、helpers/ 启动服务和假 LLM
.claude/skills/    dialogue-refiner（润色规则）、dialogue-board-conventions（代码规范）、costume-pack（制作服装设定）
```

修改代码前请先阅读 `.claude/skills/dialogue-board-conventions/SKILL.md` 里的代码规范；详细的功能说明见 `prd/dialogue-board-prd.md`。
