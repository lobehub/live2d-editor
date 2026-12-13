# 角色包（LobePet `kind: "studio"`）

Studio 导出的角色包是一个 zip，LobePet 导入后成为一位独立角色。字段对齐 LobePet 的 `docs/pet-packs.md`、`docs/voice-packs.md` 和 `src/core/touch-zones.js`。代码：`src/core/characterPack.ts`。

```
my-girl.zip
├── pack.json            schema 2, kind "studio"
├── rig.json             Studio 的 rig@1（网格、变形器、物理）
├── preview.png          列表、衣柜和没有 WebGL 时显示
├── parts/<part id>.png  每个部件一张
└── voice/               可选
    ├── manifest.json    LobePet `character` 语音包（format 1）
    └── <hash>.ogg
```

- `pack.json`：`id`（3–40 位 a-z 0-9 `-`，不以 `-clips` / `-adult` 结尾）、`name`、`version`、`author`、`license`、`species`（默认 `generic`）、`gender`、`kind: "studio"`、`studio: { rig, parts, format }`、`outfits: { daily: "preview.png" }`、可选 `touch`、`voicePack`。
- **多个形象**：角色有多个形象时，其余形象放在 `looks/<形象 id>/`（`rig.json`、`parts/`、`preview.png`），`pack.json` 的 `outfits` 为每个形象加一项（`<形象 id>: "looks/<形象 id>/preview.png"`），`studio.looks` 记录每个形象的名字和路径（`daily` 是默认形象，用包里的 `rig.json` / `parts/`）。LobePet 在衣柜里把它们当服饰切换；人设、台词和触摸设置各形象共用。
- 触摸部位由 Studio 按拆件自动识别（`src/core/touchZones.ts`：头 / 脸看脸部件，手看手臂，尾巴看尾巴部件，头以下的身体按比例分胸 / 肚子 / 屁股 / 腿 / 脚），用户只在识别不准时才改；台词默认预设为 LobePet 自带的（`src/core/presetLines.ts`），用户可写一段人设让 AI 按部位×好感档重写（`src/core/lineGen.ts`，经 LobeHub `aiChat.outputJSON`），生成后逐句可改；语音页列出还没录的触摸台词和 LobePet 通用日常台词，可逐句或批量生成。触摸 `touch.zones`：部位 `head face chest hands belly butt legs feet tail`，值是 `[x0,y0,x1,y1]` 列表，0..1，相对角色可见区域，左上为 0。`touch.lines.<部位>.{low,mid,high}`：按好感三档的台词；`touch.lines.streak.{annoyed,angry}`：连续戳的台词。校验规则与 LobePet 一致（`validateCharacterPack`）。
- 语音：`voice/manifest.json` 就是 LobePet 的专属语音包，`character` 填角色包 id，`lines` 是台词原文 → 文件名（ogg / mp3 / wav）。命中台词播放文件，其余由 LobePet 的 TTS 引擎朗读；`engine` / `voiceId` 写了就同时作为她的默认音色。
- 口型：LobePet 播放音频时用音量驱动 `ParamMouthOpenY`。
- 内容：只允许全年龄，与 LobePet 的内容要求一致。

LobePet 侧的导入与渲染尚未实现（见任务 T-15590）。

## 角色面板与保存

左侧的「角色面板」按钮打开一个独立面板，布局照 LobePet 的角色编辑窗口：左边是她的图和名字，下面是分区导航（信息 · 人设 · 语音 · 触摸 · 导出），右边是当前分区。改动随作品自动保存，所以没有应用 / 取消，导出是唯一离开 Studio 的操作。LobePet 只负责导入使用，角色的修改回 Studio 里做。

这些设置（`PackDraft.config()`）随作品存在作品清单的 `character` 字段里，存作品和自动存草稿时一起写入，打开作品或草稿时恢复（`PackDraft.restore`，缺失或格式不对的项回到预设）。录音是音频文件，作为作品清单的 `voice`（`[{ file, hash, text }]`，文件名 `line-001.ogg` 之类）和图片一起按内容哈希存放，服务端按文件头核对是 mp3 / ogg / wav 才收；打开作品或草稿时读回，已存过的录音不会重复上传。

## 取景

LobePet 有两种取景：全身（头到脚）和半身（头到腰，腰线在画布底边）。Studio 的播放器（`player.frame(dt, fill, framing)`）和舞台顶栏的「取景」按钮都用同一套算法（`src/core/framing.ts`）：腰线取触摸分区里「肚子」的下沿，所以触摸区域和切口对得上；`player.cut` 是半身显示的可见比例，LobePet 用它换算触摸区域。「设定」里的「默认取景」写进 `pack.json` 的 `framing`，使用者在 LobePet 里自己的选择优先。
