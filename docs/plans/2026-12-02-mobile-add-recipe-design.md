# 手机端新增菜品（小红书/抖音链接提取）设计文档

**日期:** 2026-12-02
**状态:** 已确认（可直接交由 Codex 实施）
**关联规范:** `CLAUDE.md`、`DESIGN.md`

---

## 1. 方案摘要与核心决策

### 1.1 目标范围（Building）
在「今天吃啥」手机端 PWA 中支持快速新增菜品：用户在小红书或抖音复制分享口令后，进入独立新增页 `/recipe/new` 粘贴内容，前端通过纯确定性脚本自动提取**菜名**与**原链接**（若仅粘贴裸链接则由轻量 Serverless 接口抓取网页 `<title>` 兜底，全程不调用 AI）；同页就地展开表单供用户手动修改菜名与链接、点选五个维度（类型、菜系、做法、主材料、擅长程度）及通过「+ 新标签」补录库内尚不存在的新食材/做法/菜系，通过一次性口令（`WRITE_PIN`）校验写入 Supabase，保存后返回首页并自动滚动定位到新菜。

### 1.2 非目标范围（Not Building）
- 不抓取、解析或存储小红书/抖音正文中的食材用量明细（`recipe_ingredients`）和烹饪步骤（`recipe_steps`）；详情页直接复用现有的「这道菜还没记笔记 -> 去看原菜谱」空状态引导。
- 不接入任何大语言模型（LLM / AI API）。
- 不上传或转存第三方平台封面图（避免防盗链失效与额外存储开销，`cover_image` 留空）。
- 不引入完整用户账号体系（Supabase Auth）；采用单人口令验证 + `localStorage` 持久化。
- 本期不包含已入库菜品的编辑与删除界面。

### 1.3 已锁定的关键决策
1. **写入鉴权（口令一次验证）**：新增 Vercel Serverless Function `POST /api/recipes`，服务端持有 `SUPABASE_SERVICE_ROLE_KEY` 与 `WRITE_PIN`。手机端首次点击保存时弹出轻量口令框，验证通过后将口令长久缓存在 `localStorage`（键名 `caipu-write-pin`），后续添菜静默带请求头 `X-Write-Pin` 直接入库；若口令失效（返回 `401`），自动清除缓存并重新唤起口令框，不丢失当前已填表单。
2. **交互容器（独立路由单页两段式 `/recipe/new`）**：采用独立页面而非底部抽屉（Sheet），彻底规避 iOS Safari / PWA 软键盘弹起时压缩 `fixed` 抽屉可视高度的问题。页面上半区粘贴识别后自动折叠原始口令文本，同页平滑展示可编辑字段与圈菜胶囊。
3. **双层零 AI 解析策略**：
   - **第一层（主路径，纯前端 0ms）**：针对小红书/抖音 App「复制链接」自带标题的分享文本，通过正则剥离平台口令噪音、切分短句并对「标题党后缀」降权，直接提取菜名与 URL，同时把其余候选短句做成可一键替换的小胶囊。
   - **第二层（兜底路径，仅裸链接触发）**：当粘贴内容仅有 URL 而无任何文字时，异步请求 `POST /api/parse-link`（3 秒超时，严格域名白名单），用正则提取响应 HTML 的 `og:title` / `<title>`；若遇平台风控拦截或超时则静默降级为空，由用户手填菜名，绝不阻塞提交流程。
4. **表单校验与保存后去向**：
   - **必填项**：`菜名 (name)` 与 `类型 (type)` 必填（防止 `type` 为空导致首页分节归入「其他」）；`链接`、`擅长程度`、`做法`、`菜系`、`主材料`、`备注` 均为选填。
   - **新标签补录**：`主材料`、`做法`、`菜系` 均支持点击 `+ 新标签` 内联输入，保存后自动随新菜进入 `useRecipeStore().filterOptions`。
   - **保存后定位**：写入成功后将新菜插入前端 `recipeStore.recipes` 头部，若当前首页筛选条件会隐藏该新菜则自动清空筛选，跳转回首页 `/` 并平滑滚动定位到新菜行，展示 2.2 秒朱砂浅底高亮与「新添」印记。

### 1.4 与现有项目约定的衔接说明
- **架构边界更新（对照 `CLAUDE.md`）**：现有 `CLAUDE.md` 记录为「双视图架构（`Home.vue` + `RecipeDetail.vue`）」及「前端直连 Supabase 只读查询」。本方案保持读取端直连不变，视图扩展为三路由（新增 `/recipe/new`），写入端沿用与 `api/send-menu.ts` 相同的 Vercel Serverless 模式新增 `api/recipes.ts` 与 `api/parse-link.ts`。实施完成时同步更新 `CLAUDE.md`。
- **最脆弱假设与容错变形**：本方案假设「小红书/抖音服务端网页抓取可能随时被风控验证码拦截」。因此主路径完全依赖剪贴板分享口令自带的本地文本（成功率与平台风控无关）；后端抓取仅在纯裸链接时作最佳努力尝试，任何非 200、验证码标题或超时均返回 `{ ok: false, title: '' }`，前端不报错、不覆盖用户已输入字符。
- **变更规模声明**：本方案涉及新增 7 个文件（含单元测试）、修改 9 个源码与配置文件（共 16 个文件），无新增第三方 npm 运行时依赖，无数据库表结构迁移（完全复用现有 `recipes` 表字段）。

---

## 2. 系统架构与数据流

```
[手机剪贴板: 小红书/抖音分享文本]
        │
        ▼
┌──────────────────────────────────────────────────────────┐
│ AddRecipe.vue (/recipe/new)                              │
│  1. parseShareText(raw) ──► 提取 url + 首选菜名 + 候选词  │
│  2. 若 isBareUrl === true ──► POST /api/parse-link       │
│  3. 匹配 recipeStore.filterOptions 预填命中标签           │
│  4. 用户微调菜名 / 必选「类型」 / 圈选标签或「+ 新标签」   │
└───────────────────────┬──────────────────────────────────┘
                        │ 点击「收入菜单」
                        ▼
        localStorage 有 'caipu-write-pin' ?
          ├─ 否 ──► 弹出 PinDialog.vue 输入口令
          └─ 是 ──► POST /api/recipes (Header: X-Write-Pin)
                        │
                        ▼
┌──────────────────────────────────────────────────────────┐
│ Vercel Serverless: api/recipes.ts                        │
│  1. timingSafeEqual 校验 X-Write-Pin === env.WRITE_PIN   │
│  2. 校验并清洗字段 (name, type 必填; URL 协议校验)        │
│  3. POST {SUPABASE_URL}/rest/v1/recipes (service_role)   │
└───────────────────────┬──────────────────────────────────┘
                        │ 201 Created { recipe }
                        ▼
┌──────────────────────────────────────────────────────────┐
│ useRecipeStore + Home.vue                                │
│  1. prependRecipe(recipe) ──► filterOptions 自动重算      │
│  2. 若当前筛选隐藏该菜则 filterStore.clearAll()           │
│  3. router.replace('/?added=<id>') ──► 滚动定位 + 高亮    │
└──────────────────────────────────────────────────────────┘
```

### 2.1 环境变量变更
| 变量名 | 位置 | 说明 |
|---|---|---|
| `VITE_SUPABASE_URL` | 已有（前后端共用） | Supabase 项目 URL |
| `VITE_SUPABASE_ANON_KEY` | 已有（前端只读） | Supabase 匿名公钥 |
| `SUPABASE_SERVICE_ROLE_KEY` | **新增（Vercel 环境变量 & 本地 `.env.local`）** | 仅服务端 `api/recipes.ts` 使用，严禁加 `VITE_` 前缀 |
| `WRITE_PIN` | **新增（Vercel 环境变量 & 本地 `.env.local`）** | 新增菜品的写入口令（建议 4-16 位字符），仅服务端读取 |

### 2.2 回滚策略
- 数据库层面：零 DDL 变更，写入的数据与 OpenClaw 录入的数据结构完全一致；误录单条数据可直接通过 Supabase Table Editor 或 OpenClaw 删除。
- 代码层面：所有改动集中在独立路由与独立 Serverless 文件，回滚单个 commit 即可无损恢复原状，不影响既有浏览、筛选、抽签和今日菜单下单。

---

## 3. 链接与标题提取脚本规范（零 AI）

### 3.1 前端解析模块：`src/utils/shareParser.ts`

#### 接口定义
```ts
export type SharePlatform = 'xhs' | 'douyin' | 'other' | null

export interface ParsedShareResult {
  url: string                 // 提取并清洗后的首个 HTTP(S) 链接，无链接则为 ''
  platform: SharePlatform     // 根据域名识别平台
  title: string               // 自动选出的最佳菜名（可直接填入输入框）
  candidates: string[]        // 去重后的候选短句（含 title，最多 4 项，供一键切换）
  hashtags: string[]          // 提取出的有效话题词（已剔除泛化美食标签）
  isBareUrl: boolean          // 原文除 URL 与空白字符外无其他有效文字
}
```

#### 分步解析规则（严格按顺序执行）
1. **预处理**：
   - 将输入转为字符串，去除零宽字符 `[\u200B-\u200D\uFEFF]`，统一换行符为 `\n`。
2. **提取首个 URL 与平台识别**：
   - 正则匹配：`/(https?:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+)/i`。
   - 清理尾部粘连标点：循环剥离末尾的 `[.,;:!?)\]}>'"，。！!？?、；：）》】」』]`。
   - 域名判定：
     - `xhslink.cn`、`xhslink.com`、`xiaohongshu.com`（含子域名） -> `'xhs'`
     - `douyin.com`、`iesdouyin.com`（含子域名） -> `'douyin'`
     - 其他合法 `http/https` 域名 -> `'other'`
     - 未匹配到 URL -> `null`
3. **判定裸链接（`isBareUrl`）**：
   - 将原文本中所有 URL 移除后 `trim()`；若剩余内容为空，直接返回 `{ url, platform, title: '', candidates: [], hashtags: [], isBareUrl: true }`。
4. **提取并剥离话题标签（`#话题`）**：
   - 匹配 `/#([^\s#，。！!？?、；：\]】]+)/g` 收集词条，再从主文本中删除。
   - 过滤掉通用无效词：`['家常菜', '美食', '做菜', '美食教程', '学做菜', '今天吃什么', '一人食', '抖音美食推荐官', '小红书美食', '学会快去试试吧', '抖音美食', '创作者扶持计划']`。
5. **剥离平台固定口令噪音**：
   - 移除所有 URL。
   - **小红书噪音清理**：
     - 移除表情包裹的随机口令：`/[\u{1F300}-\u{1FAFF}]\s*[A-Za-z0-9_-]{4,}\s*[\u{1F300}-\u{1FAFF}]/gu`。
     - 处理方括号标题后缀：`/\s*[-_]\s*[^|｜\n]{1,20}\s*[|｜]\s*小红书[^】\n]*/g` 替换为空；`/[|｜]\s*小红书[^】\n]*/g` 替换为空。
     - 移除尾部引导语：`/(?:小伙伴)?复制(?:一下|本条信息|后打开|这段文字)[\s\S]*$/`、`/(?:打开|去)【?小红书】?[\s\S]*$/`、`/发布了一篇小红书笔记[,，！!\s]*[\s\S]*$/`。
   - **抖音噪音清理**：
     - 移除头部口令串：`/^\s*\d+\.\d+\s+(?:[A-Za-z0-9@.:/_-]+\s+)*(?:复制打开抖音[,，]?\s*)?/`。
     - 移除作者前缀：`/(?:复制打开抖音[,，]?\s*)?看看【[^】]*(?:的作品|的图文|的视频)?】\s*/g`。
     - 移除尾部引导语与乱码口令：`/复制此链接[,，]?\s*打开[\s\S]*$/`、`/(?:\s+\d{2}\/\d{2})?(?:\s+[A-Za-z0-9@.:/_-]{3,}){1,4}\s*$/`。
   - **通用头部数字编号清理**：
     - `/^\s*\d{1,3}(?:\.\d{1,2})?\s+(?=[\u4e00-\u9fa5【《「])/`（注意保留 `\s+`，确保不会误伤「3分钟快手豆腐」这类紧贴汉字的数字菜名）。
6. **切分候选短句并打分选出最佳菜名**：
   - 将省略号 `\.{2,}`、`…+` 替换为分隔符 `\n`。
   - 按分隔符切分：`/\r?\n|\s+|[,，。！!？?；;：:｜|\u2014~～]+/`。
   - 对每个片段剥离外层书名号或括号 `^[【《「『"']+|[\]】》」』"']+$`，保留长度在 `2..24` 之间的非空片段。
   - **确定性评分函数 `scoreSegment(seg, index)`**：
     - 基础位置分：`100 - index * 15`（默认首段优先）。
     - 营销词降权（`-45`）：命中 `/天花板|巨好吃|巨下饭|超下饭|太香了|绝了|神仙吃法|必做|不翻车|零失败|看一遍就会|学会这道|连吃三碗|米饭杀手|香迷糊了|比肉还香|好吃到|这样做|这么做|教程来了|安排上|快去试试|太绝了|全家夸/`。
     - 未完残句降权（`-30`）：命中 `/^(?:这个|这道|今天分享|教你在家|在家做)/`。
   - 得分最高者作为原始最佳片段，对其执行一次**保守词尾修剪**（仅当修剪后长度 `>= 2` 时生效）：剥离末尾的 `/(?:的家常做法|家常做法|的做法|详细做法|做法教程|教程|菜谱|食谱)$/`。
   - 输出 `title` 为修剪后的最高分片段；`candidates` 为去重后的前 4 个片段（将 `title` 置顶，若无合适片段但 `hashtags` 非空则用首个有效 hashtag 兜底）。

#### 典型输入输出核验样例（须全部写入 `shareParser.spec.ts`）
| 场景 | 原始粘贴文本 | 期望 `title` | 期望 `url` |
|---|---|---|---|
| 用户真实小红书样例 | `烧烤味干煸孜然杏鲍菇 素菜天花板！ 这个杏鲍菇这样做... https://xhslink.cn/o/4b1eevSqDQp 小伙伴复制一下，打开【小红书】就能看到内容。` | `烧烤味干煸孜然杏鲍菇` | `https://xhslink.cn/o/4b1eevSqDQp` |
| 标题党前置小红书 | `素菜天花板！烧烤味干煸孜然杏鲍菇 这样做比肉还香 https://xhslink.cn/o/4b1eevSqDQp 复制后打开【小红书】查看笔记！` | `烧烤味干煸孜然杏鲍菇` | `https://xhslink.cn/o/4b1eevSqDQp` |
| 小红书旧版方括号口令 | `49 【清蒸鲈鱼的做法 - 阿May厨房 \| 小红书 - 你的生活指南】 😆 k9Lm2P 😆 http://xhslink.com/a/abc123，复制本条信息，打开【小红书】App查看精彩内容！` | `清蒸鲈鱼` | `http://xhslink.com/a/abc123` |
| 抖音标准口令 | `7.43 复制打开抖音，看看【阿婆私房菜的作品】酸汤肥牛卷 超下饭！# 家常菜 # 肥牛 https://v.douyin.com/iY8xYzA/ 05/18 o@K.jc :8pm` | `酸汤肥牛卷` | `https://v.douyin.com/iY8xYzA/` |
| 数字开头菜名保护 | `3分钟快手葱油拌面 懒人必学 https://v.douyin.com/iAbCdEf/` | `3分钟快手葱油拌面` | `https://v.douyin.com/iAbCdEf/` |
| 纯裸链接 | `https://xhslink.cn/o/4b1eevSqDQp` | `''` (`isBareUrl: true`) | `https://xhslink.cn/o/4b1eevSqDQp` |
| 纯菜名无链接 | `外婆红烧肉` | `外婆红烧肉` | `''` |

### 3.2 本地词典零 AI 智能预选：`matchExistingTags(rawText, dishName, filterOptions)`
解析完成后，仅针对表单中**当前仍为空**的维度，利用内存中的 `recipeStore.filterOptions` 做一次确定性子串匹配：
- **`type`（单选）**：按字符长度降序遍历候选类型列表，若 `rawText` 包含某类型词（例如原文「素菜天花板」命中 `素菜`），或 `dishName` 以 `汤`/`羹` 结尾且类型中有 `汤`，则预选该 `type`。
- **`cooking_method`（单选）**：按字符长度降序遍历 `filterOptions.cookingMethods`（确保 `干煸` 优先于 `煸`），若 `dishName` 包含该做法词则预选。
- **`ingredients`（多选）**：遍历 `filterOptions.ingredients`，若 `dishName` 或 `hashtags` 包含该食材词则加入已选数组（最多自动预选 3 个）。
- **`cuisines` / `proficiency`**：不做猜测，保持未选，交由用户点选。

---

## 4. 后端 Serverless 接口与本地开发中间件

> **重要工程约束**：Vercel 独立编译 `api/*.ts` 时不解析 Vite 的 `@/` 路径别名。`api/` 下的文件严禁使用 `@/...` 导入，统一使用 Node/Web 原生 API 或相对路径。

### 4.1 创建菜品接口：`api/recipes.ts` (`POST /api/recipes`)

- **Method**：仅允许 `POST`，其余返回 `405 { error: 'METHOD_NOT_ALLOWED' }`。
- **鉴权逻辑**：
  1. 读取 `process.env.WRITE_PIN`。若服务端未配置 `WRITE_PIN` 或为空字符串，返回 `500 { error: 'SERVER_MISCONFIGURED', message: '服务端未配置 WRITE_PIN' }`。
  2. 读取请求头 `req.headers['x-write-pin']`（取字符串）。使用 `node:crypto` 的 `timingSafeEqual` 比对 UTF-8 Buffer（长度不等时先判定失败）；不匹配则返回 `401 { error: 'INVALID_PIN', message: '写入口令不正确' }`。
- **入参校验与清洗**：
  ```ts
  interface CreateRecipeRequest {
    name: string              // 必填，trim 后长度 1..60
    type: string              // 必填，trim 后长度 1..20
    external_url?: string     // 选填，非空时须满足 new URL(u).protocol 为 'http:' 或 'https:'，长度 <= 500
    cuisines?: string[]       // 选填，过滤空串并去重，每项 <= 20 字，最多 10 项
    cooking_method?: string   // 选填，trim 后 <= 20 字
    ingredients?: string[]    // 选填，过滤空串并去重，每项 <= 20 字，最多 20 项
    proficiency?: string      // 选填，trim 后 <= 20 字
    tips?: string             // 选填，trim 后 <= 500 字
  }
  ```
  校验失败返回 `400 { error: 'VALIDATION_ERROR', message: '<具体中文原因>' }`。
- **写入 Supabase**：
  - 读取 `VITE_SUPABASE_URL`（兼容读取 `SUPABASE_URL`）与 `SUPABASE_SERVICE_ROLE_KEY`。
  - 调用 `fetch('${supabaseUrl}/rest/v1/recipes', { method: 'POST', headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: JSON.stringify(row) })`。
  - 未传的文本字段统一写入 `''`，数组字段写入 `[]`，`cooking_time` 写入 `null`，与现有 `Recipe` 类型契约保持一致（无多余 `null` 破坏前端字符串方法）。
  - 成功返回 `201 { recipe: data[0] }`；上游失败返回 `502 { error: 'UPSTREAM_ERROR', message: '写入数据库失败' }`。

### 4.2 裸链接标题兜底接口：`api/parse-link.ts` (`POST /api/parse-link`)

- **Method**：仅允许 `POST`，入参 `{ url: string }`。
- **SSRF 安全防护（域名白名单）**：
  - 解析 `new URL(url)`，仅允许 `http:` / `https:`，且主机名必须精确匹配或为以下域名的子域名：
    `['xhslink.cn', 'xhslink.com', 'xiaohongshu.com', 'douyin.com', 'iesdouyin.com', 'b23.tv', 'bilibili.com', 'xiachufang.com']`。
  - 若不在白名单内，直接返回 `200 { ok: false, title: '', candidates: [] }`（不发起外部请求）。
- **抓取与提取**：
  - 使用移动端 Safari User-Agent 发起 `fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(3000) })`。
  - 重定向完成后再次校验最终 `response.url` 协议必须为 `http:` 或 `https:` 且非内网 IP。
  - 流式或切片读取前 `65536` 字节文本，按优先级匹配：
    1. `<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']`（含 `content` 在前、`property` 在后的属性顺序）
    2. `<title[^>]*>([^<]+)</title>`
  - 解码常见 HTML 实体（`&amp;`、`&quot;`、`&#39;`、`&#x27;`、`&lt;`、`&gt;`、`&nbsp;`）。
  - 剔除无效风控/默认标题：若结果命中 `/^(?:小红书\s*[-\u2013\u2014]?\s*你的生活指南|抖音\s*[-\u2013\u2014]?\s*记录美好生活|验证码|安全验证|访问受限|登录|404|页面不存在)$/i` 或为空，则返回 `200 { ok: false, title: '', candidates: [] }`。
  - 将提取到的网页标题剥离尾部的 ` - 小红书`、` - 抖音`、`_哔哩哔哩_bilibili` 后，返回 `200 { ok: true, title, candidates }`。任何异常或超时统一捕获并返回 `200 { ok: false, title: '', candidates: [] }`。

### 4.3 Vite 本地开发中间件：`vite.config.ts`
为保证 `npm run dev`（不启动 `vercel dev`）即可完整联调新增流程，在 `vite.config.ts` 中扩展现有的 `mock-send-menu` 插件为 `local-api-dev`：
- 拦截 `POST /api/parse-link`：直接执行与 `api/parse-link.ts` 相同的抓取逻辑。
- 拦截 `POST /api/recipes`：通过 `loadEnv(mode, process.cwd(), '')` 读取 `.env.local`：
  - 若配置了 `WRITE_PIN` 则同样校验 `X-Write-Pin`；未配置时在本地开发模式默认放行并打印终端提示。
  - 若配置了 `SUPABASE_SERVICE_ROLE_KEY` 与 `VITE_SUPABASE_URL` 则真实写入 Supabase；未配置 `SUPABASE_SERVICE_ROLE_KEY` 时在内存中构造带随机 UUID 与当前时间戳的 Mock `Recipe` 返回 `201`，确保纯前端开发与测试零配置可用。

---

## 5. UI 与交互设计规范

### 5.1 设计方向（严格遵循 `DESIGN.md`「家常小馆点菜单」）
- **视觉命题（Visual Thesis）**：延续家庭小馆米黄菜单纸（`--paper`）与墨棕衬线字（`--ink`）质感，无白底阴影卡片，靠双发丝线、虚线引导符与「服务员朱砂圈菜」胶囊完成信息录入。
- **内容节奏（Content Plan）**：顶部返回栏与牌头 -> 虚线粘贴口令匣（提取后自动收起为单行回执条）-> 菜名与原链接编辑区 -> 五维度圈菜区（必填类型置顶）-> 底部常驻「收入菜单」朱砂主按钮。
- **交互命题（Interaction Thesis）**：粘贴瞬间自动拆解并平滑展开表单（`fadeInUp 0.25s var(--ease-out)`）；点击标签或主按钮带 `scale(0.96)` 按压反馈；保存回到首页后目标菜单行浮现朱砂浅底渐隐高亮。全程不使用 emoji 图标，不使用 `transition: all`。

### 5.2 入口设计（2 处入口，不挤压 375px 工具栏）
1. **首页餐牌头右上角入口（`Home.vue`）**：
   - `.masthead` 设为 `position: relative`；标题「今天吃啥」保持绝对居中，右上角放置印章描边小按钮 **「+ 添菜」**（`height: 32px`，`padding: 0 10px`，`1px solid var(--seal)`，`color: var(--seal)`，`border-radius: var(--radius-xs)`，触控热区通过 `::after { inset: -6px }` 扩至 `>= 44px`）。
   - 点击跳转 `/recipe/new`。
2. **搜索无结果快捷入口（`RecipeList.vue`）**：
   - 当 `recipes.length === 0` 且 `filterStore.searchKeyword.trim()` 非空时，在空状态提示下方显示描边按钮 **「把『{{ keyword }}』添进菜单 +」**，点击携带 `?name=<keyword>` 跳转 `/recipe/new` 并自动预填菜名。

### 5.3 新增菜页布局线框图：`src/views/AddRecipe.vue` (`/recipe/new`)

#### 状态 A：刚进入页面（待粘贴态）
```
┌─────────────────────────────────────────┐
│ ← 返回                        添一道新菜 │  topbar (ZCOOL XiaoWei 18px)
│ ═══════════════════════════════════════ │  双发丝线 .masthead-rule
│                                         │
│ ┌─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┐ │  1px dashed var(--ink-3)
│ │ 粘贴小红书或抖音分享口令…           │ │  textarea (3 行, --paper-raised)
│ │                                     │ │
│ │          [ 粘贴剪贴板内容 ]          │ │  描边胶囊按钮 (navigator.clipboard)
│ └─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┘ │
│            不贴链接，直接手填 ▾          │  弱文字按钮 (--ink-3)
└─────────────────────────────────────────┘
```
- 用户既可以点 **「粘贴剪贴板内容」**（调用 `navigator.clipboard.readText()`；若 iOS WebView 权限拒绝则在框下温和提示「请长按上方虚线框粘贴」并自动 `focus()` 文本框），也可以直接在文本框长按粘贴（监听 `@paste` 与防抖 150ms 的 `@input`）。
- 一旦识别出非空文本，或用户点击「不贴链接，直接手填」，立即进入 **状态 B**。

#### 状态 B：粘贴识别后（单页就地展开态）
```
┌─────────────────────────────────────────┐
│ ← 返回                        添一道新菜 │
│ ═══════════════════════════════════════ │
│ ✓ 已从小红书口令提取       [重新粘贴]   │  单行收起回执条 (--sage 字, 点可重贴)
│                                         │
│ 菜名 *                                  │  dim-label (ZCOOL XiaoWei 15px)
│ [ 烧烤味干煸孜然杏鲍菇              × ] │  底线输入框 (ZCOOL XiaoWei 20px)
│ 候选: (烧烤味干煸孜然杏鲍菇) (素菜天花板)│  仅当 candidates.length > 1 时显示
│                                         │
│ 原菜谱链接                              │
│ [ https://xhslink.cn/o/4b1eevSqDQp  ↗ ] │  Noto Serif 13px + 测试打开按钮 ↗
│                                         │
│ ┌─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┐ │  仅当命中库内同链接/同名菜时显示:
│ │ 菜单里已有「烧烤味干煸孜然杏鲍菇」 去看│ │  --mustard 虚线温和提醒（不阻止保存）
│ └─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┘ │
│ - - - - - - - - - - - - - - - - - - - - │  1px dashed var(--rule)
│ 类型 *（单选）                          │
│ ( 主菜 ) ( 小荤 ) ([素菜]) ( 汤 ) (主食)│  [素菜] 命中原文已自动朱砂圈选
│ - - - - - - - - - - - - - - - - - - - - │
│ 擅长程度（单选）                        │
│ ( 拿手菜 ) ( 做过，还行 ) ( 学习中 )    │  复用库内已有项，再次点击已选项可取消
│ - - - - - - - - - - - - - - - - - - - - │
│ 做法（单选）                            │
│ ( 炒 ) ( 炖 ) ( 蒸 ) ( 烤 ) [ + 新标签 ]│  点「+ 新标签」变内联小输入框，回车选中
│ - - - - - - - - - - - - - - - - - - - - │
│ 菜系（可多选）                          │
│ ( 川菜 ) ( 粤菜 ) ( 本帮菜 ) [ + 新标签]│
│ - - - - - - - - - - - - - - - - - - - - │
│ 主材料（可多选）            展开全部 42 │  默认展示已选 + 优先前 14 项，可展开
│ ( 牛肉 ) ( 猪肉 ) ( 豆腐 ) ([杏鲍菇])   │
│ [ + 新标签 ]                            │
│ - - - - - - - - - - - - - - - - - - - - │
│ 备注（选填）                            │
│ [ 下次试试少放孜然…                   ] │  单行轻量输入
├─────────────────────────────────────────┤
│ [              收入菜单               ] │  固定底栏 --seal 实底白字高 48px
└─────────────────────────────────────────┘
```

### 5.4 可复用标签选择器组件：`src/components/TagSelector.vue`
抽取与 `FilterSheet.vue` 视觉完全同源的标签选择组件：
- **Props**：
  ```ts
  defineProps<{
    label: string
    options: string[]
    modelValue: string | string[]   // string 为单选，string[] 为多选
    required?: boolean
    multiple?: boolean
    allowCreate?: boolean           // 是否渲染「+ 新标签」胶囊
    collapseThreshold?: number      // 例如主材料传 14，超出时折叠并显示「展开全部 N」
  }>()
  ```
- **交互细节**：
  - **单选模式**：点击未选项即选中；再次点击当前已选项可取消选中（若 `required: true` 则点击已选项保持选中，避免误触清空必填项）。
  - **「+ 新标签」内联创建**：点击 `+ 新标签` 胶囊后，该胶囊原地变为宽 `110px`、高 `34px` 的虚线描边 `<input>`，失焦或按 `Enter` 时若非空则自动去重加入本地临时选项列表并设为选中态（按 `Escape` 取消）。
  - **尺寸与样式**：胶囊 `min-height: 36px`、`padding: 7px 14px`、默认 `1px solid var(--rule)`，选中态 `border-color: var(--seal); box-shadow: inset 0 0 0 0.5px var(--seal); color: var(--seal); background: var(--seal-wash); font-weight: 600;`（与 `FilterSheet.vue` 保持像素级一致）。

### 5.5 维度候选词合并基线（防止空库或冷启动缺项）
- `类型 (type)`：以 `['主菜', '小荤', '素菜', '蔬菜', '汤', '主食']`（与 `RecipeList.vue` 的 `TYPE_ORDER` 一致）为保底顺序，并合并 `recipeStore.filterOptions.types` 中的其余自定义类型。
- `擅长程度 (proficiency)`：若 `recipeStore.filterOptions.proficiencies` 非空，直接使用库内已有值（严格保留用户现有命名习惯，如 `做过，还行`）；仅当库为空时回退到 `['拿手菜', '做过，还行', '学习中']`。
- `做法 (cooking_method)`：合并 `recipeStore.filterOptions.cookingMethods`；仅当库为空时回退到 `['炒', '炖', '蒸', '煮', '烤', '煎', '拌', '卤']`。
- `菜系 (cuisines)`：合并 `recipeStore.filterOptions.cuisines`；仅当库为空时回退到 `['中餐', '川菜', '粤菜', '本帮菜', '日料', '西餐']`。
- `主材料 (ingredients)`：直接使用 `recipeStore.filterOptions.ingredients`（已按牛/猪/羊/鸡/豆腐优先排序），设置 `collapseThreshold: 14` 且始终把当前已选标签置顶显示。

### 5.6 一次性口令弹层：`src/components/PinDialog.vue`
- 通过 `<Teleport to="body">` 挂载，遮罩 `oklch(0.25 0.04 45 / 0.45)`（不用毛玻璃，遵循 `DESIGN.md`）。
- 面板表面：`background: var(--paper-raised)`，`max-width: 320px`，`border: 1px solid var(--rule)`，`border-radius: var(--radius-md)`，`box-shadow: var(--shadow-pop)`。
- 内容：
  - 标题：`核对写入口令`（`var(--font-display)`，18px）
  - 说明：`首次在本机添菜需输入口令，验证后自动记住`（12px `--ink-3`；若为 401 重试则显示 `--seal` 色错误提示 `口令不正确，请重新输入`）
  - 输入框：`type="password"`，支持回车直接触发确认。
  - 按钮组：左侧描边「取消」，右侧 `--seal` 实底「确认保存」。

### 5.7 新增图标：`src/components/AppIcon.vue`
在现有 `paths` 字典中补充 2 个 `stroke-width="1.6"` 细线 SVG 图标（禁止使用 emoji）：
- `'clipboard'`：剪贴板线条图标（用于「粘贴剪贴板内容」按钮）。
- `'refresh'` 或复用 `'x'`：用于清空输入与状态回执。

### 5.8 保存成功后回首页滚动定位细节
1. `useRecipeStore`（`src/stores/recipes.ts`）：
   - 新增 `prependRecipe(recipe: Recipe)`：按 `id` 去重后插入 `recipes.value` 首位。
   - 优化 `initialize()`：若 `recipes.value.length > 0`，后台静默刷新时不将 `isLoading` 置为 `true`（防止首页卸载 `<RecipeList>` 造成闪烁），且刷新合并时保留刚刚本地插入但可能因 Service Worker 缓存延迟尚未出现在响应中的新记录。
2. `useFilterStore`（`src/stores/filter.ts`）：
   - 将 `matchesFilters(recipe: Recipe)` 暴露在 store 返回值中，供外部检查某道菜在当前筛选下是否可见。
3. `AddRecipe.vue` 提交成功回调：
   - `recipeStore.prependRecipe(created)`
   - 若 `!filterStore.matchesFilters(created)`，调用 `filterStore.clearAll()` 确保新菜在首页可见。
   - 调用 `router.replace({ name: 'home', query: { added: created.id } })`（用 `replace` 避免手机左滑返回又回到已提交的空表单）。
4. `Home.vue` & `RecipeCard.vue`：
   - `RecipeCard.vue` 根节点绑定 `:data-recipe-id="recipe.id"` 与 `:class="{ 'is-just-added': highlighted }"`；当 `highlighted` 为真时，菜名右侧附一枚小号朱砂描边印章 `新添`，行背景在 `2.2s` 内由 `var(--seal-wash)` 平滑淡出至透明。
   - `Home.vue` 监听 `route.query.added`（等待 `isLoading === false` 且 `nextTick` 后）：查找 `[data-recipe-id="${addedId}"]`，调用 `scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' })`，高亮 `2200ms` 后清理状态并通过 `router.replace({ query: {} })` 擦除 URL 参数。
   - 注意：在 `/recipe/new` 页面中**不挂载**首页底部的 `<MenuBar />`（当前 `<MenuBar />` 本就只在 `Home.vue` 内挂载，保持现状即可，不会遮挡新增页底栏）。

---

## 6. 文件改动清单与实施顺序（供 Codex 执行）

### 6.1 文件清单（新增 7 个，修改 9 个）
| 操作 | 文件路径 | 职责说明 |
|---|---|---|
| 新增 | `src/utils/shareParser.ts` | 纯前端小红书/抖音分享文本解析、评分选词与本地标签预匹配 |
| 新增 | `src/utils/__tests__/shareParser.spec.ts` | 覆盖小红书/抖音各变体口令、标题党倒装、裸链接、边界输入的 Vitest 单测 |
| 新增 | `api/recipes.ts` | Vercel Serverless `POST /api/recipes`（`WRITE_PIN` 鉴权 + 参数校验 + Supabase `service_role` 写入） |
| 新增 | `api/parse-link.ts` | Vercel Serverless `POST /api/parse-link`（域名白名单 + 3s 超时抓取 HTML `<title>` 兜底） |
| 新增 | `src/components/TagSelector.vue` | 单选/多选/折叠/「+ 新标签」内联创建的圈菜胶囊组件 |
| 新增 | `src/components/PinDialog.vue` | 首次写入或 `401` 时唤起的纸面风格口令输入弹层 |
| 新增 | `src/views/AddRecipe.vue` | `/recipe/new` 独立新增菜品页（单页两段式粘贴 + 表单 + 提交） |
| 修改 | `src/api/recipes.ts` | 新增 `createRecipe(payload, pin)` 与 `parseBareLink(url)` 前端请求封装及精确错误码类型 |
| 修改 | `src/stores/recipes.ts` | 新增 `prependRecipe()`，优化已有数据时的 `initialize()` 静默刷新合并 |
| 修改 | `src/stores/filter.ts` | 导出 `matchesFilters` 方法以判定新菜是否被当前筛选条件过滤 |
| 修改 | `src/router/index.ts` | 在 `/recipe/:id` **之前**注册静态路由 `{ path: '/recipe/new', name: 'recipe-new', component: () => import('@/views/AddRecipe.vue') }` |
| 修改 | `src/components/AppIcon.vue` | 新增 `'clipboard'` 细线 SVG 图标定义 |
| 修改 | `src/views/Home.vue`、`src/components/RecipeList.vue`、`src/components/RecipeCard.vue` | 餐牌头右上角「+ 添菜」按钮、搜索空状态添菜快捷入口、`?added=<id>` 滚动定位与「新添」朱砂高亮 |
| 修改 | `vite.config.ts`、`CLAUDE.md` | 扩展本地 `/api/recipes` 与 `/api/parse-link` 开发中间件；同步更新 `CLAUDE.md` 路由与写入架构说明 |

> 注：表格最后两行将关联视图与配置合并展示，实际涉及文件数为新增 7 个（含测试文件）+ 修改 9 个源码与配置文件。

### 6.2 推荐实施分步（单阶段完整可交付）
1. **Step 1 - 解析器与单测先行**：实现 `src/utils/shareParser.ts` 与 `src/utils/__tests__/shareParser.spec.ts`，运行 `npm test` 确保所有分享口令与标签预匹配用例全部通过。
2. **Step 2 - 后端接口与本地中间件**：实现 `api/recipes.ts`、`api/parse-link.ts`，并在 `vite.config.ts` 注册本地开发中间件；前端在 `src/api/recipes.ts` 封装请求函数与 `PinAuthError` 错误类。
3. **Step 3 - Store 与路由准备**：更新 `src/stores/recipes.ts`、`src/stores/filter.ts`（补充对应 store 单测）及 `src/router/index.ts`（确保 `/recipe/new` 排在 `/recipe/:id` 之前）。
4. **Step 4 - UI 组件与新增页**：扩展 `AppIcon.vue`，实现 `TagSelector.vue`、`PinDialog.vue`、`AddRecipe.vue`，严格使用 `src/style.css` 中的 `--paper`、`--seal`、`--rule` 等 CSS 变量，处理好 `env(safe-area-inset-top/bottom)`。
5. **Step 5 - 首页入口与回跳高亮闭环**：接入 `Home.vue`、`RecipeList.vue`、`RecipeCard.vue` 的入口与定位高亮，更新 `CLAUDE.md`。

---

## 7. 验收与测试清单

### 7.1 自动化验证命令
```bash
npm test         # 运行全部 Vitest 测试（含 shareParser、filter store、menu store、recipes store）
npm run build    # 运行 vue-tsc -b 严格类型检查 + Vite 生产构建，确保零 TS 报错与未使用变量
```

### 7.2 手动验收用例（375x812 手机视口）
1. **小红书口令一键提取**：进入 `/recipe/new`，粘贴 `烧烤味干煸孜然杏鲍菇 素菜天花板！ 这个杏鲍菇这样做... https://xhslink.cn/o/4b1eevSqDQp 小伙伴复制一下，打开【小红书】就能看到内容。`，验证自动提取菜名为 `烧烤味干煸孜然杏鲍菇`、链接为 `https://xhslink.cn/o/4b1eevSqDQp`、类型自动圈选 `素菜`，且下方出现 `素菜天花板` 候选小胶囊可点按替换。
2. **抖音口令提取**：粘贴带 `7.43 复制打开抖音，看看【xxx的作品】...` 的分享文本，验证头部编号、作者框、尾部乱码口令均被剥离干净。
3. **裸链接兜底与超时容错**：仅粘贴 `https://xhslink.cn/o/4b1eevSqDQp`，验证表单立即展开不卡死；若后端抓到标题且用户尚未手动输入则填入菜名，若抓不到则静默结束供用户手填。
4. **新标签补录**：在「主材料」点击 `+ 新标签`，输入 `杏鲍菇` 回车，验证 `杏鲍菇` 变为朱砂选中态；保存后打开首页「筛选」抽屉，验证「主材料」中已立即可见 `杏鲍菇`。
5. **必填拦截**：清空菜名或未选「类型」时点击「收入菜单」，验证页面滚动至缺失项并显示朱砂色行内提示，不发起网络请求。
6. **口令首次验证与持久化**：
   - 清除 `localStorage` 中的 `caipu-write-pin`，首次保存弹出 `PinDialog`；输入错误口令提示「口令不正确」且表单已选数据不丢失；输入正确口令后成功保存。
   - 再次进入 `/recipe/new` 添加第二道菜，点击「收入菜单」不再弹出 `PinDialog`，直接入库。
7. **回首页定位与筛选兼容**：先在首页开启「拿手菜」筛选，再新增一道未标为拿手菜的「素菜」并保存，验证返回首页后自动清空冲突筛选、平滑滚动到新菜位置并展示「新添」高亮，点击新菜行右侧 `↗` 能直接打开刚录入的小红书/抖音链接。
8. **部署前配置检查**：在 Vercel 项目 Settings -> Environment Variables 中配置 `SUPABASE_SERVICE_ROLE_KEY` 与 `WRITE_PIN` 后再触发线上部署。
