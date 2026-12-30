# CardForge

[简体中文](README.md) · **English** · [Windows x64 download](https://github.com/Yoxtomato/CardForge/releases/latest) · [Report an issue](https://github.com/Yoxtomato/CardForge/issues)

Read a PDF and build a mind map beside it. Follow a card back to the sentence it came from, or click a highlighted passage to find the card again. CardForge runs on Windows. Reading and note-taking work offline without an account.

![A passage becomes a child card. Clicking the highlight reveals the folded branch, then clicking the card reopens the PDF.](docs/images/cardforge-demo.gif)

*Recorded in CardForge with a sample study. Pointer cues and timing were adjusted for clarity.*

## Try it on Windows

1. Download **CardForge-0.7.0-Windows-x64.zip** from [Releases](https://github.com/Yoxtomato/CardForge/releases/tag/v0.7.0). The archive includes the desktop runtime. The interface is currently in Simplified Chinese.
2. Extract the **entire** archive into a new, writable folder. Open the CardForge directory and double-click **启动CardForge.cmd**. The app is a preview with no installer or automatic updater.
3. Click a card in the sample map to see its source. Drag across a sentence in the PDF and click **摘录** to save it. Select a card first and choose **摘录为子卡** to place the new note beneath it.
4. Double-click a card to edit. Press **Ctrl+Enter** to save or **Esc** to cancel. Press **Ctrl+Z** to undo a change.

To verify the download, compare the output of `Get-FileHash .\CardForge-0.7.0-Windows-x64.zip` in PowerShell with the SHA-256 value in the release. The project does not currently sign its archives.

## Work on the map

| Action | Control |
| --- | --- |
| Pan or zoom | Drag with the right mouse button or turn the wheel over the map |
| Select several cards | Drag a rectangle from blank space with the left mouse button |
| Add a note | Double-click blank space or paste text with Ctrl+V |
| Insert a screenshot | Copy the image and press Ctrl+V over the map |
| Add an interactive demo | Right-click blank space, choose **交互演示** and insert the built-in example |
| Move a branch | Drag a card to the middle of another card, or drop it in empty space to detach it |
| Find a note or tag | Press Ctrl+F and enter a keyword or a tag beginning with # |

The same card can hold Markdown notes and a picture or an interactive demo. Write equations with LaTeX, expand a wide table or check tasks directly on the map. Only run demos whose offline HTML and JavaScript you trust. Scans require a text layer for text selection.

![A pendulum experiment with a table, equation, checklist and code](docs/images/markdown-cards.png)

## Let an AI client work on one branch

MCP access starts disabled. Select a card and choose **MCP → 仅选中分支** to share that branch with connected local clients. A connected client can send the notes it reads to a model provider. Changes to existing cards require review. Newly created notes can be added directly. Undo an entire batch with Ctrl+Z.

For Codex CLI, run these commands from the extracted CardForge directory or an installed development checkout.

```powershell
$runtime = (Resolve-Path -LiteralPath node_modules/electron/dist/electron.exe).Path
$entry = (Resolve-Path -LiteralPath study/mcp-server.cjs).Path
codex mcp add cardforge --env ELECTRON_RUN_AS_NODE=1 -- $runtime $entry
```

Open a new Codex conversation and try this prompt.

> Read the selected branch. Add a worked example, a short checklist and a pendulum simulation in one offline HTML file. Keep the existing cards unchanged.

Select **MCP → 停止授权** to revoke access. Manually switching studies closes the current grant. See the [MCP guide](docs/MCP.md) for scopes, limits and examples.

## Keep your data

Each study folder contains a SQLite database, its PDFs and pasted images. Exit CardForge before copying a study. On another computer, choose **打开已有文件夹** in the study menu and select the copy. Before updating, keep the old directory and back up your studies. A study may be inside the old program directory. Never replace that directory in place.

## Build and contribute

Install Node.js 24 with npm on Windows. Run the following commands from the repository root. The first install downloads dependencies and Electron.

```powershell
npm ci
npm start
```

Run `npm test` for unit tests and `npm run check:desktop` for the hidden-window desktop suite. Desktop tests require a Windows desktop session. Test changes with disposable studies. Keep study databases, screenshots with private information and access tokens out of issues and pull requests.

[Contribution guide](CONTRIBUTING.md) · [Tasks](docs/TASKS.md) · [Performance tests](docs/PERFORMANCE.md) · [Third-party notices](docs/THIRD-PARTY.md)

CardForge's own code is covered by the [project license](LICENSE). Bundled dependencies and fonts retain their own licenses.
