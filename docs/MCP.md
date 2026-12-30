# 让 AI 整理脑图

## 开始使用

1. 打开 [CardForge](../启动CardForge.cmd)，单击一张目标卡片。在顶部点 **MCP → 仅选中分支**。绿色圆点表示授权中。锁定的是授权当时那一张和它的所有下级，后来点击别处不会扩大权限。空白学习集选「整个脑图」即可让 AI 创建第一棵树。
2. 在配置好服务的 Codex 新对话里，先说「调用 cardforge_read，只告诉我当前授权的分支名和已有子卡，先不要写入」。若看不到工具，完全退出并重开 Codex。已注册的客户端可以在 CardForge 启动前打开。
3. 继续说「把刚才学到的内容整理成一个概念、一个推导、一个例题，调用 cardforge_apply 写进授权分支下面。公式用 LaTeX，保留已有笔记」。新建会直接落到画布上。若分支已折叠，点加号展开。
4. 尝试「只把刚才例题卡片的正文改成分步解法」。在 CardForge 核对红色原文和绿色新文，45 秒内选择应用或拒绝。任一项失败则整批都不写。默认 Ctrl+Z 撤销上一批，Ctrl+Y 重做。
5. 点 **MCP → 停止授权**。手动切换学习集、关闭或重新加载窗口也会停止授权。普通编辑、拖动、切换期间客户端可能收到忙碌提示，先完成操作再重试。

![在分支、整图和管理学习集三种权限中选择](images/mcp-access.png)

![修改前核对原文和新文](images/mcp-review.png)

## 让 AI 查看、新建和切换学习集

重开 CardForge 和 Codex，点 CardForge 顶部 **MCP → 管理学习集**。此权限允许本机已连接的客户端查看学习集列表，并读写当前整张脑图。原有的「仅选中分支」和「整个脑图」权限均不开放列表。

可以直接对 Codex 说「列出我的学习集。已有《线性代数》就切过去，有同名的先让我选。没有就新建。打开后把刚才的推导整理成一组卡片。」

| 工具 | 参数 | 效果 |
| --- | --- | --- |
| `cardforge_list_studies` | `{}` | 返回当前学习集 `selectedId` 和列表 `studies`。每项含 ID、名称、PDF 数量及文件夹是否不可用。不含已移除的学习集或本机路径 |
| `cardforge_create_study` | `{"name":"线性代数","requestId":"create-001"}` | 在应用设置的默认位置新建并打开。只传名称，不能指定磁盘路径 |
| `cardforge_switch_study` | `{"studyId":"<列表中的 id>","requestId":"switch-001"}` | 按 ID 打开已登记且可用的学习集。同名时先核对目标 |

每次新建或切换都要在 CardForge 确认，45 秒内未确认会取消。确认后窗口和整图授权一起转到目标学习集，先调用 `cardforge_read` 获取新版本再写卡。手动切换会结束授权。

每个新请求使用唯一的 `requestId`。同一授权内，管理工具保留最近 128 次成功操作的结果。原参数重试返回 `replayed: true` 和当前的 `selectedId`，不会重复创建或再次跳转。重新授权后先查列表核对结果。

## 本机配置

已用 `codex mcp get cardforge` 验证注册的电脑可以跳过。新电脑执行 `npm ci` 后，在项目根目录用 PowerShell 运行以下命令。移动项目时，先用 `codex mcp remove cardforge` 取消旧路径的注册，再重新添加。

```powershell
$runtime = (Resolve-Path -LiteralPath node_modules/electron/dist/electron.exe).Path
$entry = (Resolve-Path -LiteralPath study/mcp-server.cjs).Path
codex mcp add cardforge --env ELECTRON_RUN_AS_NODE=1 -- $runtime $entry
codex mcp get cardforge
```

其他支持本机 stdio 的客户端也可将命令设为 Node.js 24 的可执行文件，唯一参数为 `study/mcp-server.cjs` 的绝对路径。使用自定义 `CARDFORGE_DATA_DIR` 时，客户端与 CardForge 都要指向相同目录。默认使用当前用户的 AppData。

授权适用于能访问本机当前用户会话文件的客户端，不绑定单个对话。只在信任的电脑上开启，注意模型服务可能接收到工具返回的文字。连接使用 Windows 命名管道，没有 HTTP 监听端口。每次授权新建会话凭据。客户端不打开 SQLite。工具不返回本机路径、PDF 字节或图片像素，也不能执行脚本。

## 用 AI 写 Markdown

先读授权分支，用 `cardforge_apply` 的 `create` 或 `edit` 写 `body`。读取的也是源码。下面是一项操作示例，替换父卡 ID 后放入 operations。使用 JSON 时转义反斜杠与换行，不要再用代码围栏包住整段笔记。

```json
{"type":"create","key":"period","parentId":"1110","title":"单摆的周期","body":"**小角度近似**\n\n$$T=2\\pi\\sqrt{L/g}$$\n\n| 变量 | 单位 |\n| --- | --- |\n| $L$ | m |\n| $T$ | s |\n\n- [ ] 测量十次摆动"}
```

`title` 按纯文字显示，正文可与一张图片或一份演示源码并存。只改说明时仅提交 id、type 和 body，保留已有图片和演示。勾选任务会改写对应标记并改变版本，修改前重新读取以免覆盖手动勾选。正文不给 HTML 执行权限，代码块用于展示。完整演示请单独写到 `demoHtml`。

## 用 AI 写入图片和交互演示

升级后重开 CardForge 和 Codex，无需重新注册。点选父卡，授权「仅选中分支」。可以说「把刚才推导的周期和频率关系整理成卡片，用 demoHtml 加一张可以调周期的波形演示。请写成内联 CSS 和原生 JavaScript 的离线单文件 HTML，不用外部库。再把我指定的本机图片作为另一张子卡。」保存后点「运行演示」操作图内控件。[手工粘贴和内置示例](../study/README.md)

![在演示卡里调节周期](images/demo-wave.png)

这些字段直接用在 `cardforge_apply` 的内容操作中。和普通卡一样，先读授权分支并使用最新版本。以下为 `operations` 示例，替换父卡 ID 和本机文件名后再提交。

```json
[
  {"type":"create","key":"topic","parentId":"<父卡 ID>","title":"周期和频率","body":"$$f=1/T$$"},
  {"type":"create","key":"figure","parentId":"@topic","title":"原始波形","imageFile":"D:/notes/wave.png"},
  {"type":"create","key":"lab","parentId":"@topic","title":"试一试","demoHtml":"<label>周期（毫秒）<input type='range' min='100' max='1000' value='250' oninput='this.parentNode.nextElementSibling.value=(1000/this.value).toFixed(2)+&quot; Hz&quot;'></label><output>4.00 Hz</output>"}
]
```

| 字段 | 传入方式与限制 |
| --- | --- |
| `imageFile` | 新建卡时传本机 PNG 或 JPEG 的绝对路径。CardForge 先显示完整路径，确认后才读文件。拒绝、超时或导入失败时整批不写入。每个源文件最多 32 MB |
| `imagePng` | 新建卡时传 PNG 的 Base64，可带 `data:image/png;base64,` 前缀，最多 360000 个字符。已有图片数据时可直接创建，不弹出本机文件授权框 |
| `demoHtml` | 新建或编辑卡片时传离线 HTML 源码，最多 120000 个字符。可含内联样式、脚本、SVG 和 Canvas。修改已有卡片先核对差异。传空字符串移除演示，需留下标题或正文 |

每张新卡最多选上面一种字段。每批最多 8 张图片，转成 PNG 后合计最多 32 MB。单边最多 16384 像素，总像素不超过 4000 万。整条 MCP 请求的 JSON 行限 524288 个字符。大图优先用本机路径。原图片无需保留在源位置，卡片引用当前学习集 `图片` 目录中的独立副本。撤销和删除保留 PNG。

`cardforge_read` 返回图片尺寸和演示源码，不回传图片路径或字节。源码计入分页长度。演示可以继续交给 AI 修改，保存在学习集数据库内。AI 无法通过 MCP 启动演示。打开学习集不会自动执行任何演示代码。不要将密码、令牌或私密信息嵌入演示源码。

## 查找、打标签和连接卡片

例如，告诉 AI「在当前分支中查找简谐运动的公式卡，保留已有标签，加上复习标签。把公式和对应的例题双向连接，标注为代入练习」。已有卡片的标签更新和连线变更分别确认，每批可以一次撤销。

- `cardforge_read` 传 `{"query":"周期","tag":"#复习"}`，同时筛选文字和标签。query 在标题、正文、标签中按子串匹配，最长 256 个字符。tag 精确匹配，可带 #，两者都忽略大小写。省略任意一项可单独查询。按筛选结果分页，包含已折叠卡片。
- 卡片的 `tags` 是字符串数组，无标签时省略。创建或编辑时可传 `"tags":["复习","力学"]`。编辑时传入的数组会替换所有标签，先读再合并可追加标签。省略保留，传不同于原值的空数组可清空。最多 20 个，每个 1 至 32 个字符，不含逗号或控制字符。
- `links` 只在起点保存，元素为 `{targetId, label, bidirectional}`。双向链接只有一条记录，读回完整分支可建立反向索引。读取子树时会排除目标在范围外的链接。目标可以不在当前页或不匹配本次筛选词。
- 用 `cardforge_apply` **单独提交链接批次**。两端必须为已存在的不同卡片且同在指定范围内。跨独立树需整图授权且 `branchId` 为 null。创建卡后先重新读取，再使用真实 ID 建立链接。同一批每对卡片最多一次，不能与内容或层级编辑混合。
- `link` 建立或更新。label 和 bidirectional 必填，无标注传空字符串，标注最多 80 个字符。修改时保留原起点和终点。解除时改用 `{"type":"unlink","id":"<起点>","targetId":"<终点>"}`。要反转单向箭头，先解除，重新读取后再反向建立。
- AI 移动原卡使用下一节的 `reparent` 和 `position`，保留 ID 与关联，不读写系统剪贴板。

```json
{
  "studyId": "<studyId>",
  "revision": "<revision>",
  "requestId": "link-period-001",
  "branchId": "<共同上级卡片 ID>",
  "operations": [
    {"type":"link","id":"<公式卡 ID>","targetId":"<例题卡 ID>","label":"代入练习","bidirectional":true}
  ]
}
```

## 移动、排序与删除

升级后请重开 CardForge 和 Codex，让客户端加载新的工具参数。原有工具和注册路径保持不变。可以直接说「先读我授权的分支，把例题移到推导的下面做子卡，再把练习放到例题前面，等我确认」。每次结构调整都会先列出变更，确认后整批保存。默认 Ctrl+Z 撤回整批。

| 操作 | 参数和作用 |
| --- | --- |
| `reparent` | 提供 `id`、`parentId`，把卡片及全部下级移到新父级下。可指定 `index`，从原列表抽出该卡后再数，0 为第一张，省略则放到最后。父级不变时用于同级排序 |
| `reparent` 移出为独立分支 | 令 `parentId` 为 null，并指定 `x`、`y`。需整图授权 |
| `position` | 用 `id`、`x`、`y` 设置独立卡的左上角位置，正方向为向右、向下。子卡由父级排版。需整图授权 |
| `arrange` | 单独提交，自动整理全图，清除手动定位，按根卡顺序纵向排开。需整图授权 |
| `delete` | 提供 `id`，删除该卡及所有下级。确认框标出总数。若只想删除父卡，先把下级移走。保留磁盘上的图片和 PDF |

仅分支授权时，`branchId` 指向本次操作的共同祖先，不能移动或删除这张锚点卡，也不能移出该范围。跨树移动、定位或删除根卡、独立及全图整理需要授权「整个脑图」，并将 `branchId` 设为 null。读取时看 `isRoot` 判断卡片是否独立，`manual` 表示是否手动定位。返回的根卡坐标是存储锚点，自动避让后的显示位置可能不同。

结构操作和新建、编辑分批提交。结构操作按数组顺序生效，删除总数会考虑前面已经移走或移入的卡片。拒绝、超时或任何一步校验失败都不写入。下例将「例题」移到「推导」的第一张子卡，随后删除另一个已确认不需要的分支。所有 ID 均需先读取。

```json
{
  "studyId": "<studyId>",
  "revision": "<revision>",
  "requestId": "structure-001",
  "branchId": "<共同祖先ID>",
  "operations": [
    {"type":"reparent","id":"<例题ID>","parentId":"<推导ID>","index":0},
    {"type":"delete","id":"<废弃分支ID>"}
  ]
}
```

[移动和排序预览](images/mcp-structure.png) · [删除数量确认](images/mcp-delete.png)

## 工具调用

- `cardforge_read` 首次传 `{}`，也可指定 `branchId`。默认每页 80 张，上限 200 张，按 `nextOffset` 取下一页。返回学习集 ID、授权根 `scopeId`、选中卡 `selectedId`、版本 `revision`、卡片 ID、父 ID、顺序、标题、正文与颜色。指定过宽度的卡片返回 `width`（画布逻辑像素），自动宽度省略该字段。图片只标尺寸。手动摘录和教学卡的 `source` 仅含 `document` 文档标识和 `page` 起始页。摘录的当前正文会随授权卡片返回，原文快照、矩形和 PDF 文件均不额外传输。可用 resize 改宽，暂不支持建立来源。超出范围的选中卡返回 null。不同页面版本变化时重新读取。
- `cardforge_apply` 每批 1 至 50 项。请使用刚读取的 studyId、revision 和目标 branchId。新建的 key 在当前批次唯一，后续 parentId 可以用 @key。编辑使用已有 id，只给出要修改的字段。颜色编号 0 至 5 依次为黄、蓝、绿、橙、粉、紫。整图授权下可用 branchId 和第一项 parentId 均为 null 新建一棵独立树。
- 修改或重新授权后先重新读取。相同请求重试须保留原始参数与 requestId，当前授权会话缓存最近 128 批成功结果。撤销后想重新创建，应重新读取并使用新 requestId。若连接在写入时中断，先读取核对结果。编辑中的草稿不会发送。

调整卡宽时，先读取卡片 ID，按原有格式提交 cardforge_apply。operations 单独放一项，例如 `[{"type":"resize","ids":["1111","1112"],"width":"widest"}]`。ids 传 1 至 50 个不同的授权范围内的 ID，不自动包含下级。width 可填 140–1200 的整数（有演示时至少 320），或 widest、standard、narrowest、auto，分别为按最宽、标准 360、按最窄、各自恢复自动。改宽需桌面确认，整批一次撤销。若全部已经符合目标，返回 `unchanged: true`，不重复写入。更新后重开 CardForge 和 MCP 客户端。

![MCP 批量调整宽度的预览](images/mcp-width.png)

例如，把以下占位内容替换为读取结果和本次请求的唯一编号。

```json
{
  "studyId": "<studyId>",
  "revision": "<revision>",
  "requestId": "frequency-001",
  "branchId": "<scopeId>",
  "operations": [
    {"type":"create","key":"period","parentId":"<scopeId>","title":"周期和频率","body":"$$f=1/T$$"},
    {"type":"create","key":"example","parentId":"@period","title":"例题","body":"周期为 4 毫秒，频率为 250 Hz。"}
  ]
}
```

[stdio 协议说明](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) · [MCP 工具规范](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)
