---
name: costume-pack
description: Make, change or test a prepared costume (特化服装 JSON) for the offline repair page. Use when the user gives design sheets, reference pictures or Banana answers for a costume, says a cut or a side is wrong, or asks to test costume repair.
---

# 制作特化服装

用户给参考图、底稿、Banana 答案；我切设定图、预写提示词、测试，合格再交。用户在页面上不打字。

## 文件

- `image/costumes/<id>/costume.json`，图在 `image/costumes/<id>/ref/<object>_<front|side|back>.png`。文件夹名只用英文。
- 程序：`image/mvp/scripts/local_job.py`（`paint_objects` 整体修复，`paint_spot` 绿漆重点修复）。
- `image/costumes/` 是用户数据，不提交到 git。
- 切图例子：`image/mvp/scripts/costume_cut_heroine.py`。原始设定图在 `image/dataset/cloth/`，不改动。

`objects` 每项：`id`、`name`（页面显示）、`repair`（英文，说的是哪个东西）、`find`（让本地模型找位置）、`only`（先问有没有，没有就跳过）、`shows`、`all`（可以有几个）、`room`（框外留多少）、`design`（材质和款式一句话）、`whole`（衣服用：给模型看整个人）、`limit`（重画后只取哪些像素（贴着脸的部件写 `spotOnly: true`，只能用绿漆修）：`cloth` 布料、`hair` 底稿上的头发、`boots` 靴子的红金色、`skin` 除皮肤外都取；颜色是按红金蓝战衣写的，别的配色要先改程序）、`views`（每面的 `reference`，可以有自己的 `design`、`note`）。

## 切图

1. 每个部件、每一面单独一张，白底。假人的皮肤、手、脸全部去掉，否则皮肤会变白、头会转过来。
2. 每一面用自己的图，不能几面共用一张。没有的面就不写。
3. 背面不放正面的图，也不提正面才有的东西（五角星、金边）。
4. 切完拼成一张大图自己看一遍：缺边、残留、颜色。头发是黑色的。

底稿可能只拍到一部分：给模型看比画面更多的设定稿，它会把人缩小塞进去。用 `views[].cut` 写明看不到什么（`only`），或碰到画面底边（`atBottom`）时，换哪张裁短的图和提示词。

设定稿里压在皮肤上的金属件（鹰头高出领口）：那一面写 `goldOverSkin: true`，否则会被“底稿是皮肤就不动”切掉。

挂在衣服外面的东西（绳子）容易被画丢，写在衣服的 `keep` 里：`only` 用来画前画后各问一次，`text` 加进提示词。

## 写提示词

- 不写表情，不描述脸。“不重绘脸”是程序里的固定句。
- 款式、颜色、材质跟设定稿；面积、高度、位置、数量跟底稿。底稿没有的不加。
- 鹰头只是一块平的金色剪影：没有眼睛、喙线、羽毛刻线（设定稿和 Banana 都没有，两边的图会混用）。
- 鹰头写成“金边中间往上凸起的一小块，和金边一体”。写“立在皮肤上”会在胸口贴出一只鹰。
- 整人重画从底稿开始画，改动 95%（`TOGETHER_CHANGE`）：100% 版式会乱，85% 以下几乎不换装。
- 设定稿加的东西（绳子的皮扣）底稿没有也要画。
- 底稿里版式已经对的部件（手环）不给设定图，写 `asDrawn`：版式照底稿，只提升材质。
- 点名某个图案时写清楚在哪里（只写“星星数量照底稿”，星星就跑到了红皮上）。
- 越短越好。提示词管不住的面积由程序管：底稿是皮肤的地方保留底稿像素。

## 测试

1. 先列底稿：每一面至少两张，动作不同。一次只能跑一个显卡任务。
2. 放大对比底稿和结果，逐个部件看，再看整张。
3. 必须全过：
   - 脸：放大比对，并核对脸部像素改动为 0。核对的范围要盖住整张脸（眼睛、嘴、轮廓），范围画小了会误报 0。本地模型给的脸框常常偏，不能拿来当保护。
   - 衣服面积：后背、腰线、裤腿跟底稿一致。
   - 款式：跟设定稿这一面一致，没有多余的星星或金边。
   - 没勾的东西、丝袜、背景不变，没有接缝和色块。
4. 有 Banana 答案时拿来比款式和质感，但高度仍以底稿为准。
5. 按“部件 × 面”如实报告通过和没通过的，没测的写没测。
