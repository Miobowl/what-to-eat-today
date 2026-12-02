# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 交互规范
- 和用户的对话语言使用简体中文，术语使用原始语言
- 如果发现当前方法做不到，可以上网检索包括github在内的资料学习代码，或者自己构建工具操作。不要说你做不到

## 项目概览

**今天吃啥** - Vue 3 PWA 应用，集成 Supabase 数据库帮助用户快速决定今天吃什么。支持离线使用、多维度筛选、随机推荐和全功能菜谱详情。

**技术栈:** Vue 3 + Vite + TypeScript + Pinia + @supabase/supabase-js + vue-router + vite-plugin-pwa

**部署:** Vercel 托管 PWA 和菜谱写入、链接标题、菜单邮件等 Serverless Functions。

## 常用命令

```bash
npm run dev      # 启动开发服务器
npm test         # 运行 Vitest 单测
npm run build    # TypeScript 类型检查 + Vite 构建
npm run preview  # 本地预览生产构建
```

## 架构概览

### 数据流

```
Supabase (PostgreSQL + Storage)
    ↑ (anon key, 只读)
supabase-js client
    ↓
fetchAllRecipes() / fetchRecipeById()
    ↓
useRecipeStore (Pinia) → useFilterStore
    ↓
Vue Components (via vue-router)
```

手机端粘贴分享文本后，`parseShareText` 在本机提取菜名、候选短句和原链接，再从已有标签中预选类型、做法和主材料。仅裸链接调用 `POST /api/parse-link` 获取网页标题。接口在每次跳转前核对平台域名，整个抓取限时 3 秒，最多读取前 64 KiB。取不到标题时仍可手填。

保存时，`POST /api/recipes` 校验 `X-Write-Pin`、菜名、类型及选填字段，用服务端的 service role 写入 `recipes`。第一次成功保存后，本机将口令记在 `localStorage` 的 `caipu-write-pin`。收到 401 时清除旧口令并重新输入，已填内容继续保留。OpenClaw 仍通过 Supabase REST API 直接录入。

点击首页菜名可打开「菜谱设置」。表单预填菜名、原菜谱链接、类型、擅长程度、做法、菜系、主材料和备注。「查看菜谱详情」可阅读食材用量和烹饪步骤。保存修改时，`PATCH /api/recipes?id=<uuid>` 使用同一写入口令，仅提交改动字段及原行的 `expectedUpdatedAt`。数据库按 ID 和版本更新。遇到其他设备先保存时返回 409，页面保留当前草稿，并提供「载入最新设置」。

### 核心目录

```
src/
├── views/
│   ├── Home.vue              # 首页：筛选 + 列表
│   ├── AddRecipe.vue         # 共用表单，支持粘贴新增和编辑已有菜谱
│   └── RecipeDetail.vue      # 菜谱详情页
├── components/               # 菜单、标签选择器、口令弹层等界面组件
│   ├── IngredientList.vue    # 食材清单组件
│   └── StepList.vue          # 烹饪步骤组件
├── stores/
│   ├── recipes.ts            # 菜谱列表、筛选选项与刚写入的记录
│   ├── filter.ts             # 筛选状态 + 过滤算法
│   └── menu.ts               # 今日菜单管理
├── api/
│   └── recipes.ts            # Supabase 只读查询与同源新增、修改接口
├── utils/shareParser.ts      # 确定性分享文本解析与标签匹配
├── utils/recipeSettings.ts   # 从已有菜谱建立独立草稿，计算修改字段
├── lib/
│   └── supabase.ts           # Supabase 客户端初始化
├── router/
│   └── index.ts              # Vue Router 配置
└── types/                    # TypeScript 接口定义

api/recipes.ts                # 口令校验与菜品写入
api/parse-link.ts             # 裸链接的网页标题兜底
api/send-menu.ts              # 邮件发送菜单
openclaw/recipe-manager.md    # OpenClaw 菜谱录入 Skill 配置
```

### 路由

```
/ → Home.vue（筛选 + 列表页）
/recipe/new → AddRecipe.vue（添一道新菜，可用 ?name= 预填菜名）
/recipe/:id/edit → AddRecipe.vue（菜谱设置，预填该道菜的现有资料）
/recipe/:id → RecipeDetail.vue（菜谱详情页）
```

首页餐牌头和搜索无结果时均有添菜入口。保存后按 ID 去重置顶，新标签立即加入筛选选项。仅当当前搜索或筛选会隐藏新菜时才清空条件。首页读取 `?added=<id>` 定位菜品，显示「新添」2.2 秒后清除该参数。后台刷新期间保留尚未在读取结果中出现的新菜。

已有菜谱保存后回到首页，`?updated=<id>` 定位原菜并短暂显示「已保存」。改名会同步当前设备「今日菜单」中已点的那道菜。列表和详情页根据 `updated_at` 合并读取结果，避免较旧的离线缓存覆盖刚保存的设置。

### 筛选逻辑

- 各维度内部使用 OR 逻辑 (选中任意一个即匹配)
- 维度之间使用 AND 逻辑 (所有维度条件都需满足)
- 五个筛选维度: 菜系、做法、主要食材、类型、擅长程度

## Supabase 数据库

### recipes 表

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | uuid, PK | 主键 |
| `name` | text | 菜名 |
| `cuisines` | text[] | 菜系数组 |
| `cooking_method` | text | 做法 |
| `ingredients` | text[] | 主要食材标签 |
| `type` | text | 类型 |
| `proficiency` | text | 擅长程度 |
| `cooking_time` | integer | 烹饪时间(分钟) |
| `difficulty` | text | 难度 |
| `tips` | text | 小贴士 |
| `cover_image` | text | 成品图 URL |
| `external_url` | text | 外部链接(小红书等) |
| `notion_url` | text | 原 Notion 链接 |

### recipe_ingredients 表

| 字段 | 类型 | 说明 |
|------|------|------|
| `recipe_id` | uuid, FK | 关联菜谱 |
| `name` | text | 食材名 |
| `amount` | text | 用量 |
| `sort_order` | integer | 排序 |

### recipe_steps 表

| 字段 | 类型 | 说明 |
|------|------|------|
| `recipe_id` | uuid, FK | 关联菜谱 |
| `step_number` | integer | 步骤序号 |
| `description` | text | 步骤描述 |
| `image` | text | 步骤图 URL |

### 安全模型

- RLS 启用：所有表公开只读 (SELECT)
- OpenClaw 和通过口令校验的菜谱写入接口使用 service role。手机新增与编辑只写 `recipes` 主表。编辑按字段更新，原有封面、烹饪时间、难度、Notion 来源、食材用量和步骤均保留。

## 环境变量

**开发环境** (`.env.local`):
```
VITE_SUPABASE_URL=<supabase-project-url>
VITE_SUPABASE_ANON_KEY=<anon-key>
SUPABASE_SERVICE_ROLE_KEY=<server-only-service-role-key>
WRITE_PIN=<server-only-write-pin>
```

Vite 的 `local-api-dev` 中间件复用菜谱写入与链接解析接口。开发时缺少 `WRITE_PIN` 会在终端提示并放行校验。缺少 service role 时，新增和修改会写入开发服务器进程的内存。已配置匿名只读连接时，也可读取已有菜谱进行模拟编辑。配置了 service role 和项目 URL 时，本地保存会真实写入对应数据库。

部署前在 Vercel 项目环境变量中设置上述四项。两个服务端变量必须使用原名，`VITE_` 前缀仅用于公开的项目 URL 和匿名公钥。写入接口也兼容 `SUPABASE_URL`。生产接口缺失口令或写库配置时返回 500。菜单邮件继续使用 `RESEND_API_KEY` 和 `RECIPIENT_EMAIL`。

## 设计系统

视觉规范见 `DESIGN.md`，全局 token 定义在 `src/style.css`。页面使用 `--paper` 纸底、`--ink` 墨字、`--rule` 分隔线与 `--seal` 选中态。标题使用 ZCOOL XiaoWei，正文使用 Noto Serif SC。页面适配手机安全区和减少动态效果偏好。

## 关键约定

1. **三视图架构** - 首页、菜谱表单、详情页通过 vue-router 导航，添菜和设置分别使用独立路由，共用表单
2. **读写分离** - 前端使用 anon key 直连 Supabase 查询，新增和修改经同源 Serverless 接口完成写入
3. **PWA 离线缓存** - Service Worker 缓存 Supabase API (NetworkFirst) 和图片 (CacheFirst)
4. **模态框** - 写入口令弹层和筛选抽屉通过 Vue Teleport 挂载到 body
5. **分享链接** - 添菜支持小红书和抖音分享口令，菜单行和详情页均可打开原菜谱
6. **OpenClaw 录入** - 通过 Supabase REST API + service_role key 录入菜谱
