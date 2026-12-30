# 生成原创示例

运行应用和测试直接使用仓库中已有的 PDF 与卡片。修改课程时先编辑 [lessons.json](../study/examples/lessons.json)。`zh` 和 `en` 是为兼容早期索引保留的内部编号，两套示例均为中文。

在项目根目录使用 Python 3.10 或更新版本。生成器默认读取 Windows 的 `C:\Windows\Fonts\NotoSansSC-VF.ttf`，另一个路径可由环境变量 `CARDFORGE_CJK_FONT` 指定，需为含中文字形的可变 TrueType 字体。

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r tools/requirements.txt
.\.venv\Scripts\python.exe tools/build_examples.py
npm test
npm run check:desktop
```

生成器绘制插图、排版段落、从每行实际位置计算高亮矩形，并重写 `study/examples/` 中的 6 份 PDF 和 `zh.json`、`en.json`。文档内页码从 1 开始，矩形采用 PDF 左下角坐标系。每次改稿后应查看所有页面，核对断行、中文和原文定位。结构或编号变更时同步更新桌面测试的目标卡片。

生成器不会更新已打开过的个人学习集。请在独立数据目录中查看新示例。
