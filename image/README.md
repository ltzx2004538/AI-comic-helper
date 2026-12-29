# 修图（画质增强）

本机修图：网页的 `/ai-image` 调用这里的程序。下面的路径都相对 `image/`。

git 只存代码、脚本和文档。模型、图片、日志、服装设定和 LoRA 列表只在本机，不进 git。新位置默认不进，要进的在根目录 `.gitignore` 里放行。

| 位置 | 内容 | git |
|---|---|---|
| `mvp/scripts/` | 正在用的程序：`local_job.py`（离线修图）、`manual_job.py`（手动修图）、`repair_job.py`（Claude 修图）和它们用的模块；`qc.py`、`costume_cut_heroine.py` 是手动工具 | 进 |
| `mvp/scripts/old/` | 旧试验脚本，网页不用，不保证能运行 | 进 |
| `mvp/models.yaml`、`mvp/local_prompt.txt` | 模型位置（相对路径）、默认提示词 | 进 |
| `mvp/loras.json` | LoRA 列表：`[{ "id", "name", "lora": "文件名:强度+文件名:强度" }]`，`repair_job.py` 需要 | 不进 |
| `costumes/<服装>/` | `costume.json` 是设定；`ref/` 是切好的参考图 | 不进 |
| `rules/` | 内容检查规则 | 进 |
| `docs/` | `PRD.md`（现行）、检查表；旧版 PRD 和隔离步骤只在本机 | 进 |
| `dataset/` | 素材原图；`cloth/` 是设定稿原图，`test/` 是最早的测试图 | 不进 |
| `temp/` | 用户随手放图的地方 | 不进 |
| `exam/` | 考题和答卷 | 不进 |
| `developer/` | 开发者模式的任务、结果和备份 | 不进 |
| `export/` | 网页导出的成品 | 不进 |
| `archive/` | 旧成品和移动清单 | 不进 |
| `mvp/models/`、`mvp/ComfyUI_windows_portable/`、`mvp/tools/`、`mvp/output/`、`mvp/downloads/` | 模型、程序、运行环境、LoRA | 不进 |

不要改名或挪动：`mvp`、`costumes`、`rules`、`developer`、`export`、`log`、`dataset/cloth`，程序按这些名字找文件。
