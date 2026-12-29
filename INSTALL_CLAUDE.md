# 给 Claude Code 的安装操作文件

用户说"按 INSTALL_CLAUDE.md 安装"时，照本文件执行。人工安装看 `README.md`。用中文回复用户。

## 规则

- 先检查，再动手。每一步先看是否已经装好，装好的跳过，不重装、不覆盖。
- **不要读取或打印 `.env` 里的 API key，也不要让用户把 key 发到对话里。** 由用户自己填进 `.env`。
- 下载任何东西之前，先告诉用户文件名、来源和大小，得到同意再下载。只用下面列出的来源。
- 不改动系统里已有的 Python、CUDA、显卡驱动和执行策略。缺 Node.js 或 Python 时告诉用户去官网装。
- 不覆盖已有的 `.env`、`dialogue.json`、`styles.json`、`image/costumes/`、`image/mvp/loras.json`。
- 不读取 `AI_IMAGE_PRIVATE_DIR` 指向的文件夹。
- 某一步失败就停下来，把原始报错告诉用户，不要跳过后说装好了。
- Windows PowerShell 里用 `npm.cmd` / `npx.cmd`。

## 第 0 步：问清楚装哪些

问用户一次：

- **只装台词管理**：需要 Node.js，一个 LLM 服务。几分钟。
- **台词管理 + 画质增强**：另外需要 Windows、NVIDIA 显卡（在 16 GB 显存上用过，更小的没试过）和约 70 GB 空闲空间。

## 第 1 步：检查环境

```bash
node --version        # 需要 20.12 或更高
git --version
```

装画质增强时再查：

```bash
nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader
python --version      # 用来建一个独立环境
```

同时查项目所在磁盘的空闲空间。文件夹不要放在 OneDrive 之类的同步盘里。

## 第 2 步：台词管理

在项目根目录：

```bash
npm install
```

`.env` 不存在时才复制：

```bash
[ -f .env ] || cp .env.example .env
```

请用户自己打开 `.env` 填 `LLM_GEMINI_API_KEY`（或换成别的服务，示例都在文件里），填好后告诉你。没有 LLM 也能继续，只是 AI 功能不可用。

验证（两条都要通过，测试不调用真实模型，不花额度）：

```bash
npx vite build
npm test
```

## 第 3 步：画质增强（可选）

以下路径都在 `image/mvp/` 里，都不进 Git。

### 3.1 ComfyUI

目标：存在 `image/mvp/ComfyUI_windows_portable/python_embeded/python.exe`。

- 来源：https://github.com/Comfy-Org/ComfyUI/releases/tag/v0.50.0 的 `ComfyUI_windows_portable_nvidia.7z`。本项目在 0.50.0 上使用。
- 解压到 `image/mvp/`。不需要任何自定义节点，程序启动时会禁用它们。
- 不用手动启动 ComfyUI，修图程序会自己启动和关闭它。

### 3.2 修图程序的 Python 环境

```bash
cd image/mvp
python -m venv tools/psdenv
tools/psdenv/Scripts/python.exe -m pip install numpy opencv-python-headless pillow
tools/psdenv/Scripts/python.exe -c "import cv2, numpy, PIL; print('ok')"
```

### 3.3 模型

都放在 `image/mvp/models/` 下对应的子文件夹。来源都是 Hugging Face 的 `Comfy-Org`。下载前请用户先看各模型页面的许可（MiniMax H3-Image 的社区许可有使用限制，包括地区）。

| 文件 | 子文件夹 | 仓库 | 约 | 用途 |
|---|---|---|---|---|
| `minimax_h3_image_pruned_int8_convrot.safetensors` | `diffusion_models` | `Comfy-Org/MiniMax-H3-Image` | 21 GB | 手动修图 |
| `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` | `text_encoders` | `Comfy-Org/MiniMax-H3-Image` | 16 GB | 手动修图 |
| `minimax_h3_image_vae_fp16.safetensors` | `vae` | `Comfy-Org/MiniMax-H3-Image` | 1.2 GB | 手动修图 |
| `sam3.1_multiplex_fp16.safetensors` | `checkpoints` | `Comfy-Org/sam3.1` | 1.7 GB | 找人物、脸和部件 |
| `qwen3vl_8b_int8_convrot.safetensors` | `text_encoders` | `Comfy-Org/Qwen3-VL` | 9.4 GB | 离线模式检查内容 |
| `mediapipe_face_fp32.safetensors` | `detection` | `Comfy-Org/mediapipe` | 很小 | 脸部定位 |

服装特化修复、材质提升、重点修复这三个功能的代码还在用 Qwen-Image 2.1。用户要用它们时才另外下载，来源 `Comfy-Org/Qwen-Image-2.1`：`qwen_image_2.1_int8_convrot.safetensors`（放 `diffusion_models`）、`qwen_image_2.1_vae_bf16.safetensors`（放 `vae`）。没有这两个文件时，这三个功能会报修图引擎出错，告诉用户这是正常的。

下载后核对文件大小和模型页面一致，不一致就是没下完。

### 3.4 写进 `.env`

把下面几行加到 `.env` 末尾（用追加，不要显示文件里已有的内容），路径换成实际的完整路径：

```ini
AI_IMAGE_DIR=D:\AI-comic-helper\image\mvp
# 可选，离线模式用；必须在本项目外面
AI_IMAGE_PRIVATE_DIR=D:\AI-comic-private
```

非离线模式要用 Claude Code 看图：运行 `claude auth status`，没登录就请用户自己登录。

### 3.5 服装设定（可选）

`image/costumes/` 是用户数据，新装的项目里没有，"服装特化修复"的服装列表会是空的。用户想做一套时用 `costume-pack` skill。

## 第 4 步：启动并确认

```bash
npm start
```

在后台运行，然后确认：

- `http://localhost:3000/` 返回 200。
- `http://localhost:3000/api/llms` 列出了用户配置的模型。
- 装了画质增强：`http://localhost:3000/api/ai-image/status` 返回 `{"claude":"ok"}`。返回 503 说明 `AI_IMAGE_DIR` 没生效，改完 `.env` 要重启。

请用户在网页的"测试连接"页点一次测试（会用掉一次额度，所以由用户点）。

## 第 5 步：汇报

告诉用户：装了什么、跳过了什么、哪些检查通过、哪些没测（没有真的修过图就写"没有实际修图测试"）、网址，以及下次用 `npm start` 启动。

## 出错时

先看 `README.md` 的"调试"一节。端口被占用时，先查清是哪个程序，问过用户再关。
