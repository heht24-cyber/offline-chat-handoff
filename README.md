# 续聊本 · ChatCarry

[![Live Demo](https://img.shields.io/badge/Live_Demo-立即在线试用-0969da?style=for-the-badge)](https://heht24-cyber.github.io/offline-chat-handoff/)
[![Offline First](https://img.shields.io/badge/Privacy-100%25_Local_Browser-2da44e?style=for-the-badge)](#隐私与格式)
[![Single HTML](https://img.shields.io/badge/Build-Zero_Dependencies-6e7781?style=for-the-badge)](#构建与验证)

> **ChatGPT 换号续聊 / 挑选旧对话片段交给同事？**  
> 在浏览器本地搜索 ChatGPT 导出包，勾选需要的消息，一键生成可增量更新的 Markdown 交接稿。**零上传、无需账号与 API Key、下载后可彻底断网使用。**

*Local-first, single-file HTML tool to search ChatGPT export ZIPs in your browser, cherry-pick messages, and generate incremental Markdown handoff briefs for continuing conversations in a new chat or account.*

---

## ⚡ 3 秒试用

- **在线打开（纯本地解析，不上传任何文件）**：👉 **[https://heht24-cyber.github.io/offline-chat-handoff/](https://heht24-cyber.github.io/offline-chat-handoff/)**，点页面里的 **「打开示例档案」** 即可体验。
- **彻底离线使用**：到 [Releases](https://github.com/heht24-cyber/offline-chat-handoff/releases) 下载单文件 `chatcarry.html`（或直接双击仓库中的 `index.html`），用新版 Edge / Chrome / Firefox 打开，断网可用。

## 使用步骤

1. 在 ChatGPT 的「设置 → 数据控制」里申请导出，收到邮件后下载 ZIP。
2. 将 ZIP 拖进续聊本。支持 ZIP 内的编号 JSON 分卷，也支持直接多选解压后的 `conversations*.json`。可按标题、当前分支的正文或可见附件名搜索。
3. 选一段对话，取消勾选不想分享的消息。可在右侧写下这次具体要继续的事。「预览 / 复制正文」可检查内容，「下载交接稿」会生成 Markdown。
4. 在目标账号打开新对话，上传这份 Markdown 即可作为上下文。需要的图片、文档或音频请另附；交接稿会列出能识别到的附件名。
5. 下次导入更新后的对话，再选「载入上次交接稿」。新增和同编号改写的消息默认勾选。若你取消勾选一条改写并下载了增量稿，再载入该稿时，这条消息会显示「已跳过改写」，需手动勾选才能补发。旧版交接稿仍可读取，但旧版没有记录跳过改写的决定。切换回答分支后，工具还可附上旧分支已失效的编号，供接收方忽略旧答案。连续增量交接请使用最近一次下载的 Markdown，并在同一个目标对话中补充。

## 隐私与格式

- 全部解析在本机执行。页面没有分析代码、外部字体、后端服务或自动保存，内容安全策略关闭网络数据请求。网页托管服务仍会收到普通页面访问请求。下载后可以断网使用。
- 当前分支沿 `current_node → parent` 回溯。只提取可见的用户和助手消息；其他回答版本和内部消息不会混进来。缺失分支标记时，按每个分支末尾最近一条带时间的消息比较，选择时间最晚的分支并显示提示。格式错误的记录会计入跳过数。
- Markdown 末尾带一段 HTML 注释，记录对话 ID，以及消息标识、内容的截短 SHA-256 指纹。刻意跳过的正文不会导出。记录用于后续比较，不能用作数字签名。接收人能看到被选中的原文、附件名称、备注与这段记录，请在分享前预览。复制正文不会复制记录。
- 每份交接稿对应一段对话；导入多个快照时按对话 ID 合并，优先使用更新时间较晚的副本。关闭页面会丢弃本次导入和选择。工具不能重建账号侧栏、项目结构或原始附件。
- ZIP 按目录读取，仅解压匹配的 JSON，支持常见的 stored、deflate 和 ZIP64 目录。单份 JSON 限 192 MiB，每批限 384 MiB；过大的导出可以解压后分批载入。较老浏览器如果不支持 ZIP 解压，可直接使用 JSON。未支持的富媒体内容可能无法还原为文字。
- 两份交接稿之间的增量指已选文本的变化。对话中的文本仍应按其原始来源判断；工具不会总结、核验或执行档案里的文字。

[OpenAI 关于跨账号使用导出记录的说明](https://help.openai.com/en/articles/9106926-transfer-exported-conversations-between-chatgpt-accounts) · [申请数据导出](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data)

## 构建与验证

`index.html` 是可独立分发的构建产物。源文件为 `template.html`、`style.css`、`archive.js`、`handoff.js` 和 `app.js`。

```sh
python build.py
python -m pip install playwright
python -m playwright install chromium
python test_browser.py
```

已有 Chromium 时可通过 `CHROMIUM` 指定可执行文件。测试在禁网的浏览器中直接打开本地 HTML，使用合成档案覆盖压缩分卷、分支切换、改写、隐私跳过、重复补发、损坏文件与手机窄屏。
