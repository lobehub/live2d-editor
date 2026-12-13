# 拆分：开源编辑器 + 平台

目标：本仓库只保留编辑器（拆件、绑定、播放、角色包、编辑界面），账号、云端项目、作品库、工坊 / 商店发布、收费等平台能力放到另一个仓库，由它依赖本仓库的编辑器。本文是第一步的边界清单，不改任何行为。

## 1. 现状分层

- 编辑器：`src/core`（参数、拆件、触摸区域、角色包、取景等，不依赖 `lib` / `ui` / `server`）、`src/render`、`src/embed`、`src/ui` 里的编辑界面。
- 平台：`src/server`（账号代理、项目存储、样例发布、工坊后端）、`api`、`src/lib/{lobehub,projects,gallery,workshop,billing}.ts`，以及 `src/ui` 里依赖它们的部分。
- 混合：`src/ui` 的生成、拆件、角色面板同时用编辑能力和平台能力。

## 2. 平台能力清单（编辑器需要从外部拿到的）

按编辑器真正用到的能力归并：

- 账号：`fetchSession`、`signOut`、`signInUrl`、`NotSignedInError`（`ui/account.tsx`、账号菜单、`Gate`、拆件和角色面板的未登录提示）。
- AI 生成：`generateImage`、`uploadReference`、`createImageTopic`、`fetchGeneratedBlob`、`fetchImagePricing`（`ui/nbSplit.ts`、`ui/assistant.ts`、生成面板、`LeftPanel`）。
- AI 理解与语音：`askAssistant`、`detectParts`、`pickVisionModel`、`synthesizeSpeech`（助手、拆件、`ui/packDraft.ts`）。
- 项目存储：`saveProject`、`listProjects`、`getProject`、版本相关、草稿相关（`ui/runtime.ts`、`ProjectSwitcher`、`VersionsModal`、`RightPanel`）。
- 作品库：`gallery`（`CreationsPane`、`ArtworkPicker`、生成面板、`useWorkbench`）。
- 工坊：`workshop`（`WorkshopModal`、`ui/workshop.ts`）。
- 计费提示：`billing`、`imageCost`（`CreditNotice`、生成面板、拆件面板）。
- 样例：`samples`（`CharacterStage`、`ProjectSwitcher`、`ui/runtime.ts`、`ui/splitSession.ts`），是静态数据，可留在编辑器。

## 3. 要抽的接口（第二步）

编辑器只依赖一个 `PlatformServices`，各项可选，缺项时对应入口隐藏或退化：

- `session`：当前用户、登录地址、退出。
- `ai`：生成图片、上传参考图、理解图片、对话、语音。
- `storage`：项目、版本、草稿、作品库的读写；开源侧自带浏览器本地实现。
- `publish`：向工坊 / 商店发布，缺省时不显示入口。
- `billing`：余额不足的判断和充值地址，缺省时不提示。

开源侧用本地实现跑通独立版；平台仓库提供 LobeHub 账号、云端存储、发布和计费的实现并注入。

## 4. 搬迁顺序

1. 边界清单（本文）。已完成。
2. 在本仓库内引入 `PlatformServices`，调用点改为从它取。已完成。
3. 开源侧本地存储实现（`src/platform/local.ts`），编辑器可脱离 LobeHub 单独运行。已完成。
4. 编辑器打成包 `@lobehub/live2d-editor`（`src/index.ts`）。已完成。
5. 应用部分搬走：服务端、接口、LobeHub 平台实现、工坊界面、应用外壳和部署配置移到闭源仓库 `lobehub-biz/lobe-live2d-studio`，本仓库只留编辑器。平台界面通过 `slots` 接入，平台自己的文案用 `addMessages` 加入。已完成。
6. 闭源仓库切换部署（Vercel 项目指向新仓库）并改为从 npm 安装编辑器。待办。

提交历史里已有的平台代码无法收回；需要时另起不带历史的新仓库。
