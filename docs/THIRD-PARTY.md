# 第三方组件

版本由根目录的 `package-lock.json` 锁定。安装依赖后可在以下目录查看随包提供的声明。

| 组件 | 用途 | 许可及本地文件 |
| --- | --- | --- |
| Electron 42.11.3 | Windows 桌面运行时 | MIT，`node_modules/electron/dist/LICENSE` 和 `LICENSES.chromium.html` |
| PDF.js 6.3.289 | 阅读和定位 PDF | Apache-2.0，`node_modules/pdfjs-dist/LICENSE` |
| KaTeX 0.19.4 | 数学排版 | MIT，`node_modules/katex/LICENSE` |
| Marked 17.0.5 | Markdown 词法解析 | MIT，`node_modules/marked/LICENSE.md` |

示例的中文 PDF 内嵌了 Noto Sans SC 的字形子集。字体元数据标注 © 2014–2021 Adobe，保留字体名称 “Source”，采用 [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/)。生成工具使用 ReportLab 和 fontTools，版本见 [requirements.txt](../tools/requirements.txt)。

## 字体及其他资源

- 示例 PDF 中的 Noto Sans SC 子集以 CardForgeSC 命名。[字体许可全文](OFL-1.1.txt)随附。
- KaTeX 的排版字体使用 [SIL Open Font License 1.1](OFL-1.1.txt)。版权标记为 Copyright (c) 2009–2010 Design Science, Inc. 和 Copyright (c) 2014–2018 Khan Academy。保留字体名称包括 KaTeX_AMS、KaTeX_Caligraphic、KaTeX_Fraktur、KaTeX_Main、KaTeX_Math、KaTeX_SansSerif、KaTeX_Script、KaTeX_Size1、KaTeX_Size2、KaTeX_Size3、KaTeX_Size4 和 KaTeX_Typewriter。具体以各字体内嵌声明为准。
- PDF.js 附带独立授权的字符映射、颜色配置、标准字体及 WebAssembly 模块。离线包保留 `node_modules/pdfjs-dist/` 下相应的 LICENSE 文件。标准字体 Liberation Sans 1.07.4 的版权为 Copyright (c) 2007 Red Hat, Inc.，使用 GPL v2 及字体例外，详见 `standard_fonts/LICENSE_LIBERATION`。Windows 下载包附有 `third-party/fonts-liberation_1.07.4.orig.tar.gz`，取自 [Debian 源码存档](https://deb.debian.org/debian/pool/main/f/fonts-liberation/)，SHA-256 为 `ad98b7498dc2992f7f0868f79b65ce4a720a3acdb63ab3f1f1cb6881117a5406`。
- Electron 的运行时和 Chromium 组件保留各自的许可与通知。源码仓库不附带 Electron、npm 安装目录或独立字体文件。

## Third-party notices

Third-party components retain their own licenses. See the table above for the exact versions and paths in the Windows archive. The embedded Noto Sans SC subset (© 2014–2021 Adobe, reserved name Source) and the bundled KaTeX fonts use the [SIL Open Font License](OFL-1.1.txt). Liberation Sans is distributed with the PDF.js license and font exception in `standard_fonts/LICENSE_LIBERATION`. Its upstream source archive is included under `third-party/` in the Windows package.
