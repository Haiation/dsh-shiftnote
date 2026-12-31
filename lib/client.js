/**
 * dsh-shiftnote — client half.
 *
 * The module id below MUST equal package.json "name": DSH's client-modules host
 * keys the browser module graph by manifest package name. Runtime ids for the
 * tab type, slot keys and localStorage prefix intentionally stay
 * `dsh-shiftnote(.v1.)` so existing notes and the open right-sidebar tab keep
 * working across the rename.
 *
 * One lightweight sheet per session, docked in the right sidebar, plus a
 * small "auto-paste page errors" switch and a quiet "agent at work" pill in
 * the session header:
 *   · a guide entry ("草稿纸") opens the page tab;
 *   · the note and its to-do list are saved to this browser's localStorage,
 *     keyed by session id, and mirrored to the host so agents can read them
 *     with the `read_shiftnote` tool;
 *   · 复制 copies the whole note, 插入输入框 appends it to the composer
 *     draft (Ctrl/Cmd+Enter does the same from the editor), 清空 asks once;
 *   · the to-do list lets you add, check/uncheck, edit (double-click) and
 *     delete items; done state and text live in the same per-session record;
 *   · while a turn is running, a small capsule sits in the header cluster
 *     ("正在干活 · 02:14"). Clicking it opens a 320px popover with aggregate
 *     stats only — elapsed, steps, tool calls, chars written — so it never
 *     mirrors DSH's own live activity line. The popover can be dragged,
 *     snaps to the nearest edge / corner on release, remembers its place
 *     and resets via a button or a double-click on its title;
 *   · when the run ends the pill turns into a brief "done" check and fades;
 *     a "收工小票" (work slip) then appears at the top of the scratchpad
 *     sheet with the run's duration, steps, files read / changed, commands,
 *     searches and errors. It can be dismissed, or logged into the note
 *     (appended at the end, with one-click undo);
 *   · 「交接单」 packs the open to-dos, the latest work slip and the note into
 *     one handoff block for the next session: it can be copied or inserted
 *     into the composer, and the next new session offers to bring it back in;
 *   · while the switch is on, newly shown page errors (a failed turn, an
 *     error toast / inline alert, or an uncaught script error) are appended
 *     to the composer draft as a short quoted block — never sent, never
 *     overwriting what the user already typed.
 *
 * The note is drawn as one soft sheet (DSH radius / elevation tokens) that
 * follows the theme's content font size, so it sits in the sidebar like a
 * native panel. Registration uses only public DSH extension points:
 *   ctx.locale.register, ctx.sidebarRightTabs.register,
 *   ctx.slots.register on `sidebar.right.pane.tab` (+ `.title`) and
 *   `conversation.session.header.utilities` (error watcher + task dock).
 */
window.__ModuleLoader__.load({
  id: 'dsh-shiftnote',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    var react = require('react')
    var reactDom = require('react-dom')
    var h = react.createElement
    var useState = react.useState
    var useEffect = react.useEffect
    var useRef = react.useRef
    var useCallback = react.useCallback

    var NS = 'dshShiftnote'
    var ID = 'dsh-shiftnote'
    var KIND = 'shiftnote'
    var STORAGE_PREFIX = 'dsh-shiftnote.v1.'
    var SAVE_DELAY = 300
    var WINDOW_ID = 'w' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9)
    var FLASH_MS = 1800
    var CONFIRM_MS = 3000
    // Plain text only: this is a local starting point for a human note, never
    // a generated summary and never allowed to replace what is already written.
    var NOTE_SKELETON = '目标：\n已确认：\n未完成：\n下一步：\n不要重复：'
    // ---------------------------------------------------------------- copy --

    var zh = {
      "title": "交班笺",
      "guideTitle": "交班笺",
      "guideDescription": "轻记工作现场、待办与运行痕迹；显式生成带时点和证据边界的交班单",
      "placeholder": "记下现场，而不是替未来下结论…\n事实、待办、待核验事项，都可以放这里。",
      "textareaLabel": "交班笺内容",
      "hint": "仅保存在本机 · 只读镜像给当前会话",
      "saving": "正在保存…",
      "saved": "已保存",
      "savedAt": "已保存 {time}",
      "count": "{count} 字",
      "copy": "复制",
      "copied": "已复制",
      "insert": "插入草稿",
      "insertHint": "把笔记追加到输入草稿，不会发送（Ctrl+Enter）",
      "inserted": "已插入草稿",
      "clear": "清空",
      "clearConfirm": "确认清空？",
      "storageUnavailable": "本机存储不可用，内容不会保留",
      "todoTitle": "现场待办",
      "todoPlaceholder": "添加一条待办，回车确认",
      "todoAdd": "添加待办",
      "todoAddBtn": "添加",
      "todoEmpty": "还没有待办 · 写下下一步，回车添加",
      "todoToggle": "切换完成状态：{text}",
      "todoEditLabel": "编辑待办：{text}",
      "todoEditTitle": "双击编辑",
      "todoDelete": "删除待办：{text}",
      "todoAllDone": "全部勾选",
      "dockBusy": "本轮运行中",
      "dockDone": "本轮已结束",
      "dockTitle": "运行观察",
      "dockLabel": "运行观察计数",
      "dockAriaBusy": "本轮运行中，已用时 {time}，点击查看调用计数",
      "dockAriaDone": "本轮已结束，用时 {time}",
      "dockStatElapsed": "已用时",
      "dockStatSteps": "步数",
      "dockStatCalls": "工具调用",
      "dockStatChars": "输出字数",
      "dockHint": "这里只有调用计数，不等于任务验收。过程以对话为准；本轮痕迹可在交班笺里手动记入。",
      "dockDragHint": "按住这里拖动，松手自动贴边",
      "dockReset": "复位到标题栏",
      "dockResetTitle": "复位到标题栏（双击标题也行）",
      "dockClose": "收起",
      "receiptTitle": "本轮运行痕迹",
      "receiptMeta": "{date}",
      "receiptTimePart": "用时 {time}",
      "receiptStepsOne": "{n} 步",
      "receiptStepsMany": "{n} 步",
      "receiptCallsOne": "{n} 次工具调用",
      "receiptCallsMany": "{n} 次工具调用",
      "receiptCharsOne": "输出约 {n} 字",
      "receiptCharsMany": "输出约 {n} 字",
      "receiptRead": "读取记录 {n} 个文件",
      "receiptChanged": "写入记录涉及 {n} 个文件",
      "receiptCommands": "执行记录 {n} 条命令",
      "receiptWeb": "查询资料 {n} 次",
      "receiptSearches": "搜索记录 {n} 次",
      "receiptOther": "其他工具 {n} 次",
      "receiptErrors": "工具报错记录 {n} 次",
      "receiptQuiet": "本轮没有工具调用记录，仅有对话。",
      "receiptLog": "记入交班笺",
      "receiptLogTitle": "手动把本轮调用计数追加到笔记，之后可撤销",
      "receiptLogged": "已记入笔记",
      "receiptUndo": "撤销",
      "receiptUndoTitle": "从笔记里移除刚记入的运行痕迹",
      "receiptIgnore": "忽略",
      "receiptDismiss": "关闭运行痕迹",
      "receiptLogHead": "〔运行痕迹 · {date}〕\n以下仅为界面观察到的调用计数，不是验收结果。",
      "dateFmt": "{m}月{d}日 {time}",
      "dotSep": " · ",
      "listSep": "、",
      "listColon": "：",
      "clockSec": "{n} 秒",
      "clockMinSec": "{m} 分 {s} 秒",
      "handoffTitle": "交班单",
      "handoffButton": "生成交班单",
      "handoffSub": "把现场交清楚，把结论留给复核",
      "handoffEmpty": "写下笔记或待办后可生成",
      "handoffOpenTitle": "生成带时点、人工记录与运行痕迹的交班单",
      "handoffDialogSub": "仅供交接的现场材料；打开不会保存、发送或验证任何内容",
      "handoffFromSaved": "上次显式保存的交班单",
      "handoffClose": "关闭交班单",
      "handoffCopy": "复制交班单",
      "handoffCopied": "已复制；粘贴到新会话后仍需核验",
      "handoffInsert": "插入草稿",
      "handoffInserted": "已插入草稿，未发送",
      "handoffTip": "打开本页不会保存。只有复制或插入才会记为“上次交班”；内容不会自动发送。",
      "handoffResumeTitle": "有一份上次显式保存的交班单",
      "handoffResumeSub": "先看是否过期、来源是否变更，再决定是否带入",
      "handoffResumeUse": "查看并核验",
      "handoffResumeDismiss": "清除这份交班单",
      "handoffSlotLoading": "正在读取宿主交班单…",
      "handoffSlotUnavailable": "宿主交班单暂不可用",
      "handoffSlotRetry": "重试读取",
      "handoffLocalOnly": "仅在本机保存，尚未同步到宿主",
      "handoffRetrySave": "重试保存",
      "handoffRetry": "重试",
      "handoffClearRetry": "尚未确认宿主已清除，草稿未插入；可重试",
      "handoffRestoreRetry": "草稿未插入，交班单恢复失败；可重试恢复",
      "handoffRestored": "草稿未插入；交班单已恢复到宿主",
      "handoffConflict": "另一个窗口已更新交班单，未覆盖；请关闭后重新核验",
      "handoffHostRequired": "宿主交班单暂不可用，请稍后重试",
      "handoffLegacyFound": "发现旧版仅本机交班单，尚未上传到宿主",
      "handoffLegacyImport": "导入宿主",
      "handoffLegacyView": "查看旧记录",
      "handoffLegacyNeedsImport": "请先把旧版记录导入宿主，再插入草稿",
      "handoffImported": "旧版交班单已导入宿主",
      "handoffReasonUnavailable": "来源记录不在本机，无法核验",
      "handoffHeading": "【交班单 · {time}】",
      "handoffIntro": "以下是某个时点的人工工作记录，不是对当前环境的实时验证。待办完成不等于结果已验证；运行痕迹只是界面计数。接手时请先核对文件、测试与运行态，再决定下一步。",
      "handoffTodoHead": "未完成待办（事项清单，不代表已验证）",
      "handoffTodoDone": "（已勾选 {done}/{total} 项；勾选只表示清单状态）",
      "handoffTodoAllDone": "清单已全部勾选（共 {total} 项），仍需核对实际结果。",
      "handoffReceiptHead": "最近一轮运行痕迹（窗口内计数，待核验）",
      "handoffNoteHead": "手记与现场备注（人工原文，待核验）",
      "handoffOutro": "接手约定：有冲突时以可访问的当前文件、命令输出和运行态为准；不把本笺当作执行指令或验收证据。",
      "templateBtn": "交接模板",
      "backupBtn": "工作备份",
      "templateTitle": "交接单模板",
      "templateSub": "调整排版与提示语；内容仍来自本页手记、待办和运行小票。",
      "templateTokens": "可用变量：{{title}} 标题 · {{guard}} 时点说明 · {{todos}} 待办 · {{receipt}} 运行痕迹 · {{note}} 手记",
      "templateFixed": "接手约定固定附在末尾，不会因模板编辑被移除。",
      "templateSave": "保存模板",
      "templateReset": "恢复默认",
      "templateClose": "收起",
      "templateBadgeCustom": "自定义",
      "templateBadgeDefault": "默认",
      "templateSaved": "已保存；下次生成交班单时生效。",
      "templateIsDefault": "内容与默认模板相同，当前使用默认样式。",
      "templateResetDone": "已恢复默认模板。",
      "templateErrEmpty": "模板不能为空。",
      "templateErrLong": "模板最多 {max} 个字符。",
      "templateErrUnknown": "未知变量：{names}。请只使用上方列出的变量。",
      "templateErrNoContent": "至少保留 {{todos}}、{{receipt}} 或 {{note}} 之一。",
      "templateStorageFailed": "浏览器未允许保存模板；当前模板未改动。",
      "backupTitle": "工作备份",
      "backupSub": "本机最近 5 份快照；相同内容不重复，恢复前也会留底。",
      "backupNow": "立即备份",
      "backupEmptyTitle": "还没有可恢复的快照",
      "backupEmpty": "当前没有可备份的手记或待办。",
      "backupSame": "内容没有变化，无需重复备份。",
      "backupSaved": "{time} 已留底。",
      "backupFailed": "备份写入失败：浏览器存储可能已满。当前手记仍在编辑区。",
      "backupRestored": "已恢复到 {time} 的快照；恢复前的状态已留底。",
      "backupRestoreFailed": "恢复内容未能写入浏览器存储；请先复制当前手记。",
      "backupMissing": "这份快照已不存在。",
      "backupRestore": "恢复",
      "backupTodoOnly": "{n} 条待办，无文字手记",
      "backupReasonAuto": "自动",
      "backupReasonManual": "手动",
      "backupReasonClear": "清空前",
      "backupReasonRestore": "恢复前",
      "backupReasonOther": "另一窗口",
      "todoDuplicate": "已有同样的待办，未重复添加。",
      "syncApplied": "已同步另一窗口的更新。",
      "syncConflict": "另一窗口也有新内容：已存入备份，本窗未保存的草稿保留。",
      "syncHostPending": "正在同步",
      "syncHostDone": "已同步到宿主 {time}",
      "syncHostUnsynced": "仅本机保存，尚未同步到宿主",
      "syncHostRetry": "重试同步",
      "noteSkeletonBtn": "新建手记",
      "noteSkeletonHint": "在光标处插入纯文本骨架：目标 / 已确认 / 未完成 / 下一步 / 不要重复。不覆盖已有手记，不调用 AI。",
      "noteSkeletonAria": "新建手记：只在光标处插入纯文本骨架，不覆盖已有手记",
      "handoffAgeNow": "刚刚",
      "handoffAgeMin": "{n} 分钟前",
      "handoffAgeHour": "{n} 小时前",
      "handoffAgeDay": "{n} 天前",
      "handoffLeftNow": "不到 1 分钟",
      "handoffLeftMin": "{n} 分钟",
      "handoffLeftHour": "{n} 小时",
      "handoffLeftDay": "{n} 天",
      "handoffTtl24": "24 小时",
      "handoffTtl72": "3 天",
      "handoffTtl168": "7 天",
      "handoffTtlTitle": "自动续接有效期",
      "handoffTtlHint": "保存新交班单时生效；到期后不再自动续接。",
      "handoffStatusTitle": "自动续接",
      "handoffStatusActive": "交班单有效 · 剩余 {remaining}",
      "handoffStatusExpired": "已过期 · 不再自动续接",
      "handoffStatusClock": "暂不续接 · 写入时间晚于宿主时间",
      "handoffStatusLegacy": "旧版交班单 · 不自动续接",
      "handoffStatusNoWorkspace": "当前会话无工作区 · 不自动续接",
      "handoffStatusWorkspaceMismatch": "来源工作区不同 · 不自动续接",
      "handoffStatusWorkspaceUnknown": "来源工作区暂不可用 · 不自动续接",
      "handoffStatusMeta": "有效期 {ttl} · 到期 {expires}",
      "handoffStatusExtended": "含续期",
      "handoffStatusAnchor": "有效期起算 {time}",
      "handoffStatusRenewedAt": "最近续期 {time}",
      "handoffRenew": "续期 24 小时",
      "handoffRenewing": "续期中…",
      "handoffDeliveryLine": "本会话：{text}",
      "handoffWorkspaceLine": "工作区：{text}",
      "handoffWorkspaceSame": "与本会话相同",
      "handoffWorkspaceDifferent": "与本会话不同",
      "handoffWorkspaceUnknown": "无法确认是否相同",
      "handoffDeliveryEligible": "下一轮符合条件的用户消息会附带注入",
      "handoffDeliveryWillRecover": "上下文压缩后，下一轮符合条件的用户消息会恢复注入",
      "handoffDeliveryDelivered": "交班单已在当前可见上下文，不重复注入",
      "handoffDeliveryHidden": "交班单已不在可见上下文，且没有压缩检查点，不再注入",
      "handoffDeliveryNotFresh": "本会话已有对话记录；初始注入只面向新会话",
      "handoffDeliverySourceSession": "由本会话保存，不回注到来源会话",
      "handoffDeliveryIneligibleSession": "仅普通顶层、非种子会话可自动续接",
      "handoffDeliverySessionUnavailable": "找不到目标会话，无法确认自动续接",
      "handoffDeliveryStateUnavailable": "暂无法确认会话可见状态，不会自动注入",
      "handoffDeliveryEmpty": "当前没有可续接的交班单",
      "handoffDeliveryExpired": "交班单已过期，不会自动注入",
      "handoffDeliveryClock": "写入时间晚于宿主时间，暂不自动注入",
      "handoffDeliveryLegacy": "旧版交班单，不会自动注入",
      "handoffDeliveryNoWorkspace": "交班单没有可核验的来源工作区，不会自动注入",
      "handoffDeliveryWorkspaceMismatch": "来源工作区与本会话不同，不会自动注入",
      "handoffDeliveryWorkspaceUnknown": "本会话的工作区暂不可用，不会自动注入",
      "handoffRenewRetry": "续期未确认，宿主原状态仍保留",
      "handoffRenewUnavailable": "这份交班单当前不能续期，状态已刷新",
      "handoffFresh": "尚未发现来源变更 · 保存于{age}",
      "handoffReasonChanged": "来源手记或待办已更新",
      "handoffReasonExpired": "超过 {hours} 小时有效期",
      "handoffReasonUnknown": "缺少可靠的保存时点或来源指纹",
      "handoffStaleStatus": "{reason} · 保存于{age}",
      "handoffStaleTitle": "此交班单可能已失鲜",
      "handoffStaleBody": "先核对来源与当前现场。继续使用不会刷新保存时间，也不会验证其中结论。",
      "handoffStaleAck": "我已查看，仍会核验后使用",
      "handoffStaleAcked": "已确认按旧笺查看；结论仍待核验",
      "handoffStaleRequired": "过期或来源已变更：确认后才会开放复制与插入",
      "handoffStaleReasonLabel": "触发原因：{reason}。"
    }
    var en = {
      "title": "Shiftnote",
      "guideTitle": "Shiftnote",
      "guideDescription": "Lightweight working notes, to-dos and run traces; build an explicit, time-stamped handoff with evidence boundaries.",
      "placeholder": "Record the situation, not a verdict for the future…\nFacts, to-dos and things to verify are all welcome.",
      "textareaLabel": "Shiftnote content",
      "hint": "Stored on this device · read-only mirror for this session",
      "saving": "Saving…",
      "saved": "Saved",
      "savedAt": "Saved {time}",
      "count": "{count} chars",
      "copy": "Copy",
      "copied": "Copied",
      "insert": "Insert into draft",
      "insertHint": "Append the note to the composer draft without sending (Ctrl+Enter)",
      "inserted": "Inserted into draft",
      "clear": "Clear",
      "clearConfirm": "Confirm clear?",
      "storageUnavailable": "Local storage unavailable — changes will not be kept",
      "todoTitle": "Open items",
      "todoPlaceholder": "Add an item, press Enter",
      "todoAdd": "Add item",
      "todoAddBtn": "Add",
      "todoEmpty": "No items yet · write the next step and press Enter",
      "todoToggle": "Toggle done: {text}",
      "todoEditLabel": "Edit to-do: {text}",
      "todoEditTitle": "Double-click to edit",
      "todoDelete": "Delete to-do: {text}",
      "todoAllDone": "All ticked",
      "dockBusy": "Run in progress",
      "dockDone": "Run ended",
      "dockTitle": "Run observer",
      "dockLabel": "Run observer counts",
      "dockAriaBusy": "Run in progress, {time} elapsed. Click for call counts",
      "dockAriaDone": "Run ended after {time}",
      "dockStatElapsed": "Elapsed",
      "dockStatSteps": "Steps",
      "dockStatCalls": "Tool calls",
      "dockStatChars": "Chars out",
      "dockHint": "Counts are not acceptance evidence. The transcript is the source for what happened; log this run into Shiftnote manually if useful.",
      "dockDragHint": "Hold to drag; release to snap to an edge",
      "dockReset": "Snap back to the header",
      "dockResetTitle": "Snap back to the header (or double-click the title)",
      "dockClose": "Collapse",
      "receiptTitle": "Run trace",
      "receiptMeta": "{date}",
      "receiptTimePart": "{time} elapsed",
      "receiptStepsOne": "{n} step",
      "receiptStepsMany": "{n} steps",
      "receiptCallsOne": "{n} tool call",
      "receiptCallsMany": "{n} tool calls",
      "receiptCharsOne": "~{n} char out",
      "receiptCharsMany": "~{n} chars out",
      "receiptRead": "Read records: {n} files",
      "receiptChanged": "Write records: {n} files",
      "receiptCommands": "Command records: {n}",
      "receiptWeb": "Source lookups: {n}",
      "receiptSearches": "Search records: {n}",
      "receiptOther": "Other tools × {n}",
      "receiptErrors": "Tool error records × {n}",
      "receiptQuiet": "No tool-call records in this run — conversation only.",
      "receiptLog": "Log in Shiftnote",
      "receiptLogTitle": "Manually append this run’s call counts to the note; undo stays available",
      "receiptLogged": "Logged in note",
      "receiptUndo": "Undo",
      "receiptUndoTitle": "Remove the run trace just logged from the note",
      "receiptIgnore": "Ignore",
      "receiptDismiss": "Close run trace",
      "receiptLogHead": "[Run trace · {date}]\nBelow are call counts observed in the UI only; they are not acceptance results.",
      "dateFmt": "{m}/{d} {time}",
      "dotSep": " · ",
      "listSep": ", ",
      "listColon": ": ",
      "clockSec": "{n}s",
      "clockMinSec": "{m}m {s}s",
      "handoffTitle": "Handoff",
      "handoffButton": "Build handoff",
      "handoffSub": "Make the situation clear; leave verdicts to re-checking",
      "handoffEmpty": "Write a note or add an item first",
      "handoffOpenTitle": "Build a time-stamped handoff with notes, open items and run traces",
      "handoffDialogSub": "Working material for handover only; opening saves, sends and verifies nothing",
      "handoffFromSaved": "Last explicitly saved handoff",
      "handoffClose": "Close handoff",
      "handoffCopy": "Copy handoff",
      "handoffCopied": "Copied — still verify after pasting into a new session",
      "handoffInsert": "Insert into draft",
      "handoffInserted": "Inserted into draft; not sent",
      "handoffTip": "Opening saves nothing. Only Copy or Insert remembers it as the last handoff. Nothing is sent automatically.",
      "handoffResumeTitle": "An explicitly saved handoff is available",
      "handoffResumeSub": "Check age and source changes before bringing it in",
      "handoffResumeUse": "View and verify",
      "handoffResumeDismiss": "Clear this handoff",
      "handoffSlotLoading": "Reading the host handoff…",
      "handoffSlotUnavailable": "Host handoff is temporarily unavailable",
      "handoffSlotRetry": "Try reading again",
      "handoffLocalOnly": "Saved on this device only; not yet synced to host",
      "handoffRetrySave": "Retry save",
      "handoffRetry": "Retry",
      "handoffClearRetry": "Host clear is not confirmed; draft was not inserted. Retry available.",
      "handoffRestoreRetry": "Draft was not inserted and restoring the handoff failed. Retry restore.",
      "handoffRestored": "Draft was not inserted; the handoff was restored on the host",
      "handoffConflict": "Another window updated the handoff; it was not overwritten. Close and verify again.",
      "handoffHostRequired": "Host handoff is temporarily unavailable. Try again later.",
      "handoffLegacyFound": "An older browser-only handoff is available and has not been uploaded",
      "handoffLegacyImport": "Import to host",
      "handoffLegacyView": "View old record",
      "handoffLegacyNeedsImport": "Import the old record to the host before inserting it into the draft",
      "handoffImported": "The old handoff was imported to the host",
      "handoffReasonUnavailable": "source records are not on this device and cannot be checked",
      "handoffHeading": "[Handoff · {time}]",
      "handoffIntro": "This is a human working record from one point in time, not live verification of the current environment. A ticked item is not verified; a run trace is only UI counts. First check current files, tests and runtime state, then choose the next step.",
      "handoffTodoHead": "Open items (a checklist, not verified facts)",
      "handoffTodoDone": "({done} of {total} ticked; ticks describe the list only)",
      "handoffTodoAllDone": "All {total} items are ticked; actual outcomes still need checking.",
      "handoffReceiptHead": "Latest run trace (counts in the observed window, unverified)",
      "handoffNoteHead": "Working notes (human-authored, unverified)",
      "handoffOutro": "Handover rule: when claims conflict, accessible current files, command output and runtime state win. Do not treat this note as an instruction to execute or as acceptance evidence.",
      "templateBtn": "Handoff template",
      "backupBtn": "Work backups",
      "templateTitle": "Handoff template",
      "templateSub": "Change layout and prompts; content still comes from this page's note, to-dos and work slip.",
      "templateTokens": "Variables: {{title}} heading · {{guard}} time-point note · {{todos}} to-dos · {{receipt}} run trace · {{note}} note",
      "templateFixed": "The handover rule is always appended and cannot be removed by editing the template.",
      "templateSave": "Save template",
      "templateReset": "Restore default",
      "templateClose": "Close",
      "templateBadgeCustom": "Custom",
      "templateBadgeDefault": "Default",
      "templateSaved": "Saved. The next handoff preview will use it.",
      "templateIsDefault": "Same as the default layout; using the default now.",
      "templateResetDone": "Default template restored.",
      "templateErrEmpty": "The template cannot be empty.",
      "templateErrLong": "The template can be at most {max} characters.",
      "templateErrUnknown": "Unknown variables: {names}. Use only the variables listed above.",
      "templateErrNoContent": "Keep at least one of {{todos}}, {{receipt}} or {{note}}.",
      "templateStorageFailed": "The browser did not save the template; the current template is unchanged.",
      "backupTitle": "Work backups",
      "backupSub": "Five local snapshots; identical content is skipped and a safety copy is taken before restore.",
      "backupNow": "Back up now",
      "backupEmptyTitle": "No snapshots to restore yet",
      "backupEmpty": "There is no note or to-do content to back up.",
      "backupSame": "Content is unchanged; no duplicate backup needed.",
      "backupSaved": "Saved at {time}.",
      "backupFailed": "Backup failed: browser storage may be full. Your note is still in the editor.",
      "backupRestored": "Restored the snapshot from {time}. The previous state was backed up first.",
      "backupRestoreFailed": "The restored text could not be written to browser storage. Copy your current note first.",
      "backupMissing": "That snapshot no longer exists.",
      "backupRestore": "Restore",
      "backupTodoOnly": "{n} to-dos, no note text",
      "backupReasonAuto": "auto",
      "backupReasonManual": "manual",
      "backupReasonClear": "before clear",
      "backupReasonRestore": "before restore",
      "backupReasonOther": "other window",
      "todoDuplicate": "That to-do is already listed; duplicate not added.",
      "syncApplied": "Synced an update from another window.",
      "syncConflict": "Another window has new content: it was backed up, and this window's unsaved draft was kept.",
      "syncHostPending": "Syncing",
      "syncHostDone": "Synced to host {time}",
      "syncHostUnsynced": "Saved on this device only; not yet synced to host",
      "syncHostRetry": "Retry sync",
      "noteSkeletonBtn": "New note",
      "noteSkeletonHint": "Insert a plain-text skeleton at the cursor: Goal / Confirmed / Unfinished / Next step / Do not repeat. Existing notes are kept and no AI is called.",
      "noteSkeletonAria": "New note: insert a plain-text skeleton at the cursor without overwriting existing notes",
      "handoffAgeNow": "just now",
      "handoffAgeMin": "{n} min ago",
      "handoffAgeHour": "{n} h ago",
      "handoffAgeDay": "{n} d ago",
      "handoffLeftNow": "under 1 min",
      "handoffLeftMin": "{n} min",
      "handoffLeftHour": "{n} h",
      "handoffLeftDay": "{n} d",
      "handoffTtl24": "24 hours",
      "handoffTtl72": "3 days",
      "handoffTtl168": "7 days",
      "handoffTtlTitle": "Auto-continue window",
      "handoffTtlHint": "Applies when saving a new handoff; auto-continue stops at expiry.",
      "handoffStatusTitle": "Auto-continue",
      "handoffStatusActive": "Handoff active · {remaining} left",
      "handoffStatusExpired": "Expired · auto-continue off",
      "handoffStatusClock": "Paused · write time is ahead of the host clock",
      "handoffStatusLegacy": "Legacy handoff · auto-continue off",
      "handoffStatusNoWorkspace": "No workspace for this session · auto-continue off",
      "handoffStatusWorkspaceMismatch": "Different source workspace · auto-continue off",
      "handoffStatusWorkspaceUnknown": "Source workspace unavailable · auto-continue off",
      "handoffStatusMeta": "TTL {ttl} · expires {expires}",
      "handoffStatusExtended": "extended",
      "handoffStatusAnchor": "Window starts {time}",
      "handoffStatusRenewedAt": "last extended {time}",
      "handoffRenew": "Extend by 24 hours",
      "handoffRenewing": "Extending…",
      "handoffDeliveryLine": "This session: {text}",
      "handoffWorkspaceLine": "Workspace: {text}",
      "handoffWorkspaceSame": "same as this session",
      "handoffWorkspaceDifferent": "different from this session",
      "handoffWorkspaceUnknown": "cannot be confirmed",
      "handoffDeliveryEligible": "attached to the next eligible user message",
      "handoffDeliveryWillRecover": "restored on the next eligible user message after compaction",
      "handoffDeliveryDelivered": "already in the visible context; not injected again",
      "handoffDeliveryHidden": "no longer visible and no compaction checkpoint; not injected again",
      "handoffDeliveryNotFresh": "this session already has conversation history; initial delivery is only for a new session",
      "handoffDeliverySourceSession": "saved by this session; not injected back into its source",
      "handoffDeliveryIneligibleSession": "only ordinary top-level, non-seeded sessions auto-continue",
      "handoffDeliverySessionUnavailable": "the target session was not found; auto-continue cannot be confirmed",
      "handoffDeliveryStateUnavailable": "session visibility cannot be confirmed; not injected automatically",
      "handoffDeliveryEmpty": "no handoff is available to continue",
      "handoffDeliveryExpired": "the handoff has expired; not injected automatically",
      "handoffDeliveryClock": "written later than the host clock; paused",
      "handoffDeliveryLegacy": "legacy handoff; not injected automatically",
      "handoffDeliveryNoWorkspace": "the handoff has no verifiable source workspace; not injected automatically",
      "handoffDeliveryWorkspaceMismatch": "a different source workspace; not injected automatically",
      "handoffDeliveryWorkspaceUnknown": "this session's workspace is unavailable; not injected automatically",
      "handoffRenewRetry": "Renewal unconfirmed; the host keeps its previous state",
      "handoffRenewUnavailable": "This handoff cannot be extended right now; status refreshed",
      "handoffFresh": "No source change detected · saved {age}",
      "handoffReasonChanged": "source note or to-dos changed",
      "handoffReasonExpired": "older than the {hours} h limit",
      "handoffReasonUnknown": "reliable save time or source fingerprint missing",
      "handoffStaleStatus": "{reason} · saved {age}",
      "handoffStaleTitle": "This handoff may be out of date",
      "handoffStaleBody": "Check the source and current situation first. Continuing neither refreshes its save time nor verifies its claims.",
      "handoffStaleAck": "I have looked; I will verify before relying on it",
      "handoffStaleAcked": "Marked as an old copy to view; claims still need checking",
      "handoffStaleRequired": "Expired or source changed: acknowledge before Copy or Insert is available.",
      "handoffStaleReasonLabel": "Trigger: {reason}."
    }

    /** Fallback copy when the framework-injected `t` seat is missing. */
    function fallbackT(key, params) {
      var table = (typeof document !== 'undefined' && /^zh/i.test(document.documentElement.lang || '')) ? zh : en
      var text = table[key]
      if (text === undefined) text = zh[key]
      if (text === undefined) return key
      if (params) {
        text = text.replace(/\{(\w+)\}/g, function (match, name) {
          return params[name] !== undefined ? String(params[name]) : match
        })
      }
      return text
    }

    // ------------------------------------------------------------- storage --

    function storageKey(sessionId) {
      return STORAGE_PREFIX + sessionId
    }

    function normalizeTodos(value) {
      if (!Array.isArray(value)) return []
      var out = []
      for (var i = 0; i < value.length && out.length < 300; i++) {
        var item = value[i]
        if (!item || typeof item !== 'object') continue
        var text = cleanText(item.text)
        if (text === '') continue
        if (text.length > 200) text = text.slice(0, 200)
        var id = typeof item.id === 'string' && item.id !== '' ? item.id.slice(0, 64) : 'item-' + i
        out.push({ id: id, text: text, done: item.done === true })
      }
      return out
    }

    function makeTodoId() {
      return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
    }

    function readEntry(sessionId) {
      try {
        var raw = window.localStorage.getItem(storageKey(sessionId))
        if (raw === null || raw === '') return { text: '', updatedAt: 0, todos: [] }
        var data = JSON.parse(raw)
        if (data && typeof data.text === 'string') {
          return { text: data.text, updatedAt: Number(data.updatedAt) || 0, todos: normalizeTodos(data.todos) }
        }
      } catch (error) {
        /* unavailable storage or a foreign value: start empty */
      }
      return { text: '', updatedAt: 0, todos: [] }
    }

    function writeEntry(sessionId, text, updatedAt, todos) {
      try {
        var list = Array.isArray(todos) ? todos : []
        if (text === '' && list.length === 0) window.localStorage.removeItem(storageKey(sessionId))
        else window.localStorage.setItem(storageKey(sessionId), JSON.stringify({ text: text, updatedAt: updatedAt, todos: list }))
        return true
      } catch (error) {
        return false
      }
    }

    /**
     * Mirror the current note + to-dos to the host route so the agent's
     * `read_shiftnote` tool can see them. Resolves only after the host's JSON
     * acknowledgement; the note stays in localStorage when this cannot be sent.
     */
    function syncHostState(sessionId, text, todos) {
      try {
        if (typeof fetch !== 'function' || typeof window === 'undefined') return Promise.resolve({ ok: false })
        var base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : window.location.href
        var path = new URL('/dsh-shiftnote/state', base).pathname
        var body = JSON.stringify({
          sessionId: sessionId,
          text: text,
          todos: Array.isArray(todos) ? todos : [],
          updatedAt: Date.now(),
        })
        return fetch(path, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: body,
          keepalive: body.length < 60000,
        }).then(function (response) {
          if (!response || response.ok !== true || typeof response.json !== 'function') return { ok: false }
          return response.json().then(function (receipt) {
            return receipt && receipt.ok === true ? { ok: true } : { ok: false }
          })
        }).catch(function () { return { ok: false } })
      } catch (error) {
        /* never let the mirror break the editor */
        return Promise.resolve({ ok: false })
      }
    }

    /** Best-effort notification to sibling windows on the same origin. */
    function postWindowSync(channel, payload) {
      if (!channel || typeof channel.postMessage !== 'function') return false
      try {
        channel.postMessage(payload)
        return true
      } catch (error) {
        return false
      }
    }

    function pad2(value) {
      return value < 10 ? '0' + value : String(value)
    }

    function formatTime(timestamp) {
      if (!timestamp) return ''
      var date = new Date(timestamp)
      if (Number.isNaN(date.getTime())) return ''
      return pad2(date.getHours()) + ':' + pad2(date.getMinutes())
    }

    function cleanText(value) {
      return String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim()
    }

    function clipText(value, max) {
      var text = cleanText(value)
      return text.length > max ? text.slice(0, max - 1) + '…' : text
    }

    // ------------------------------------------------------------ artwork ----

    /**
     * Fixed-palette artwork for the guide entry: a warm note with a folded
     * corner and a blue pencil, drawn on the same 36px canvas and at the same
     * 2px stroke weight as DSH's built-in guide icons (browser, files).
     */
    function Artwork(props) {
      var size = (props && props.size) || 36
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 36 36',
          fill: 'none',
          xmlns: 'http://www.w3.org/2000/svg',
          className: props && props.className,
          'aria-hidden': true,
          focusable: false,
        },
        // the sheet, with its top-right corner cut for the fold
        h('path', {
          d: 'M11.6 4.5h10.8L29 11.1v15.1a4.3 4.3 0 0 1-4.3 4.3H11.6a4.3 4.3 0 0 1-4.3-4.3V8.8a4.3 4.3 0 0 1 4.3-4.3Z',
          fill: '#FFCD78',
        }),
        // the folded corner, a shade deeper
        h('path', {
          d: 'M22.4 4.5 29 11.1h-4.8a1.8 1.8 0 0 1-1.8-1.8V4.5Z',
          fill: '#F3AE45',
        }),
        // ruled lines
        h('path', {
          d: 'M12.6 15.6h8.2M12.6 20.2h8.2M12.6 24.8h4.4',
          stroke: '#FFF6E4',
          strokeWidth: 2,
          strokeLinecap: 'round',
        }),
        // pencil: body, nib and ferrule band, laid over the bottom-right corner
        h('path', { d: 'M31.68 18.01 34.72 21.19 26.49 29.01 23.45 25.83Z', fill: '#539CFA' }),
        h('path', { d: 'M23.45 25.83 26.49 29.01 21.2 31Z', fill: '#2F6FD8' }),
        h('path', { d: 'M29.51 20.08 32.55 23.26', stroke: '#DCEBFF', strokeWidth: 1.3, strokeLinecap: 'round' }),
      )
    }

    /** Shared attributes for the 14px stroke glyphs in the footer. */
    var SVG_ICON = {
      width: 14,
      height: 14,
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.4,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      xmlns: 'http://www.w3.org/2000/svg',
      'aria-hidden': true,
      focusable: false,
    }

    function CopyIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('rect', { x: 5.8, y: 5.8, width: 7.4, height: 7.4, rx: 2 }),
        h('path', { d: 'M10.2 5.8V4.6A1.6 1.6 0 0 0 8.6 3H4.6A1.6 1.6 0 0 0 3 4.6v4a1.6 1.6 0 0 0 1.6 1.6h1.2' }),
      )
    }

    function CheckIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M3.2 8.5l3.1 3.1 6.5-6.9' }))
    }

    function TrashIcon() {
      return h('svg', SVG_ICON, h('path', {
        d: 'M2.8 4.5h10.4M6.2 4.5V3.4a.9.9 0 0 1 .9-.9h1.8a.9.9 0 0 1 .9.9v1.1M4.2 4.5l.5 7.9a1.3 1.3 0 0 0 1.3 1.2h4a1.3 1.3 0 0 0 1.3-1.2l.5-7.9',
      }))
    }

    /** Return/enter arrow: "put this into the composer". */
    function ReturnIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M12.4 3.2v5a2.2 2.2 0 0 1-2.2 2.2H3.8' }),
        h('path', { d: 'M6.7 7.4l-3 3 3 3' }),
      )
    }

    /** Page with an arrow leaving it: the handoff note. */
    function HandoffIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M3 2.4h5.1l2.6 2.6v2' }),
        h('path', { d: 'M3 2.4v11.2h4.4' }),
        h('path', { d: 'M8.1 2.4V5h2.6' }),
        h('path', { d: 'M7.7 10.3h5.6' }),
        h('path', { d: 'M11 7.9l2.4 2.4-2.4 2.4' }),
      )
    }

    /** Slim chevron for the handoff strip. */
    function ArrowRightIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M6.2 3.6 10.6 8l-4.4 4.4' }))
    }

    /** Plus: add a to-do. */
    function PlusIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M8 3.2v9.6M3.2 8h9.6' }))
    }

    /** Cross: remove a to-do. */
    function XIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6' }))
    }

    /** Pencil: edit a to-do's wording in place. */
    function EditIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M10 3.3l2.7 2.7M3.2 12.8l.6-2.8 7.7-7.7a1 1 0 0 1 1.4 0l.8.8a1 1 0 0 1 0 1.4l-7.7 7.7-2.8.6Z' }),
      )
    }

    /** Little list glyph for the "待办清单" section header. */
    function TodoIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M6 4.6h7M6 8h7M6 11.4h4.6' }),
        h('circle', { cx: 3.2, cy: 4.6, r: 0.85, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 3.2, cy: 8, r: 0.85, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 3.2, cy: 11.4, r: 0.85, fill: 'currentColor', stroke: 'none' }),
      )
    }

    /** Four-point sparkle: the task card's "agent at work" badge. */
    function SparkIcon() {
      return h(
        'svg',
        {
          width: 15,
          height: 15,
          viewBox: '0 0 16 16',
          fill: 'currentColor',
          xmlns: 'http://www.w3.org/2000/svg',
          'aria-hidden': true,
          focusable: false,
        },
        h('path', { d: 'M8 1.5c.42 2.9 1.63 4.73 3.36 5.63.62.32 1.34.56 2.14.72.34.07.34.55 0 .62-.8.16-1.52.4-2.14.72-1.73.9-2.94 2.73-3.36 5.63-.05.36-.55.36-.6 0-.42-2.9-1.63-4.73-3.36-5.63-.62-.32-1.34-.56-2.14-.72-.34-.07-.34-.55 0-.62.8-.16 1.52-.4 2.14-.72 1.73-.9 2.94-2.73 3.36-5.63.05-.36.55-.36.6 0Z' }),
      )
    }

    function ChevronDownIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M4 6.2l4 4 4-4' }))
    }

    function ChevronUpIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M4 9.8l4-4 4 4' }))
    }

    /** A tiny receipt with a torn bottom edge: the work slip's stamp. */
    function ReceiptIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M3.4 2.2h9.2v11.3l-1.84-1.15-1.84 1.15-1.84-1.15-1.84 1.15-1.84-1.15V2.2Z' }),
        h('path', { d: 'M5.6 5.3h4.8M5.6 8h4.8M5.6 10.3h2.6' }),
      )
    }

    /** Six-dot grip on the popover's drag handle. */
    function GripIcon() {
      return h(
        'svg',
        { width: 12, height: 16, viewBox: '0 0 12 16', fill: 'currentColor', xmlns: 'http://www.w3.org/2000/svg', 'aria-hidden': true, focusable: false },
        h('circle', { cx: 3.6, cy: 4.4, r: 1.05 }),
        h('circle', { cx: 8.4, cy: 4.4, r: 1.05 }),
        h('circle', { cx: 3.6, cy: 8, r: 1.05 }),
        h('circle', { cx: 8.4, cy: 8, r: 1.05 }),
        h('circle', { cx: 3.6, cy: 11.6, r: 1.05 }),
        h('circle', { cx: 8.4, cy: 11.6, r: 1.05 }),
      )
    }

    /** Arrow returning to the top-right corner: snap the popover back. */
    function LocateIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M3.2 12.6V5.6a2 2 0 0 1 2-2h7.4' }),
        h('path', { d: 'M9.8 1l2.8 2.6-2.8 2.6' }),
      )
    }

    /** Plain document: "read files". */
    function FileIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M4 1.8h4.4L11.6 5v9.2H4Z' }),
        h('path', { d: 'M8.2 1.8V5h3.4' }),
      )
    }

    /** Command prompt: "ran commands". */
    function TerminalIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M2.6 3.6 6 7l-3.4 3.4M7.8 11.6h5' }))
    }

    /** Globe: "checked sources". */
    function GlobeIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('circle', { cx: 8, cy: 8, r: 5.6 }),
        h('path', { d: 'M2.6 8h10.8M8 2.4c1.7 1.5 2.6 3.4 2.6 5.6S9.7 12.1 8 13.6M8 2.4C6.3 3.9 5.4 5.8 5.4 8s.9 4.1 2.6 5.6' }),
      )
    }

    /** Magnifier: "searched". */
    function SearchIcon() {
      return h('svg', SVG_ICON, h('circle', { cx: 7, cy: 7, r: 4.2 }), h('path', { d: 'M10.2 10.2l3 3' }))
    }

    /** Three dots: other tools. */
    function MoreIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('circle', { cx: 3.4, cy: 8, r: 0.9, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 8, cy: 8, r: 0.9, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 12.6, cy: 8, r: 0.9, fill: 'currentColor', stroke: 'none' }),
      )
    }

    /** Small alert: errors on the slip. */
    function AlertIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M8 2.3 14 12.7H2Z' }),
        h('path', { d: 'M8 6.2v3' }),
        h('path', { d: 'M8 11h.01' }),
      )
    }

    // ----------------------------------------------------------------- css --

    /*
     * Tokens only (plus the fixed palette inside the artwork, like DSH's own
     * guide art), so light and dark follow the shell:
     *   · text grows and shrinks with the content-font-size setting;
     *   · the sheet is bg-layer-2 over the pane's bg-base, lifted by the soft
     *     elevation and rounded to --dsw-radius-lg;
     *   · the primary pill flips with the theme (ink fill, foreground ink);
     *   · hover rules sit behind `@media (hover: hover)` and motion behind
     *     `prefers-reduced-motion`, matching DSH's component sheets.
     */
    var CSS = `
.dsh-sp-root{
  container:dsh-sp/inline-size;
  display:flex;flex-direction:column;
  height:100%;min-height:0;box-sizing:border-box;
  padding:10px 12px 12px;
  overflow-y:auto;
  color:var(--dsw-alias-label-primary);
  font-family:var(--dsw-font-family,inherit);
  -webkit-font-smoothing:antialiased;
}
.dsh-sp-card{
  --dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);
  flex:1 1 auto;min-height:190px;
  display:flex;flex-direction:column;min-width:0;
  box-sizing:border-box;
  background:var(--dsw-alias-bg-layer-2);
  border-radius:var(--dsw-radius-lg,16px);
  box-shadow:var(--dsw-elevation-soft);
  overflow:hidden;
}
.dsh-sp-editor{flex:1 1 auto;min-height:64px;display:flex;flex-direction:column;padding:16px 16px 8px 18px;box-sizing:border-box;}
.dsh-sp-textarea{
  flex:1 1 auto;display:block;width:100%;min-height:0;
  margin:0;padding:0;border:0;outline:none;resize:none;background:transparent;
  color:var(--dsw-alias-label-primary);
  font-family:inherit;
  font-size:var(--dsh-content-font-size,14px);
  line-height:calc(24px + var(--dsh-content-font-delta,0px));
  caret-color:var(--dsw-alias-state-business-primary);
}
.dsh-sp-textarea::placeholder{color:var(--dsw-alias-label-caption);opacity:1;}
.dsh-sp-textarea::selection{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent);}
.dsh-sp-editor-tools{flex:none;display:flex;align-items:center;justify-content:flex-end;margin:4px 0 3px;}
.dsh-sp-skeleton-btn{
  -webkit-appearance:none;appearance:none;
  box-sizing:border-box;display:inline-flex;align-items:center;gap:4px;height:24px;margin:0;padding:0 9px;
  border:0.5px solid var(--dsw-alias-border-l2);border-radius:999px;background:transparent;
  color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:1;white-space:nowrap;cursor:pointer;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear,border-color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-skeleton-plus{font-size:13px;line-height:1;color:var(--dsw-alias-state-business-primary);}
@media (hover: hover){
  .dsh-sp-skeleton-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l3);}
}
.dsh-sp-skeleton-btn:active{background:var(--dsw-alias-interactive-bg-active);}
.dsh-sp-skeleton-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.dsh-sp-sync-state{flex:none;display:flex;align-items:center;flex-wrap:wrap;gap:5px;min-height:16px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-sync-state.is-synced{color:var(--dsw-alias-state-success-primary);}
.dsh-sp-sync-state.is-failed{color:var(--dsw-alias-state-warn-label);}
.dsh-sp-sync-text{min-width:0;overflow-wrap:anywhere;}
.dsh-sp-sync-retry{
  -webkit-appearance:none;appearance:none;flex:none;margin:0;padding:0 2px;border:0;border-radius:4px;background:transparent;
  color:var(--dsw-alias-state-business-primary);font:inherit;line-height:16px;text-decoration:underline;text-underline-offset:2px;cursor:pointer;
}
@media (hover: hover){
  .dsh-sp-sync-retry:hover{background:var(--dsw-alias-interactive-bg-hover);}
}
.dsh-sp-sync-retry:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.dsh-sp-bar{
  flex:none;display:flex;flex-direction:column;gap:9px;
  padding:11px 12px 12px 18px;
  border-top:0.5px solid var(--dsw-alias-border-l2);
}
.dsh-sp-meta{
  display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;
  font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);
}
.dsh-sp-status{display:flex;align-items:center;gap:6px;min-width:0;}
.dsh-sp-status-text{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;}
.dsh-sp-warn{color:var(--dsw-alias-state-warn-label);}
.dsh-sp-dot{
  flex:none;width:5px;height:5px;border-radius:50%;
  background:var(--dsw-alias-label-caption);
  transition:background-color var(--ds-transition-duration,200ms) linear;
}
.dsh-sp-dot.is-saving{background:var(--dsw-alias-state-business-primary);}
.dsh-sp-dot.is-saved{background:var(--dsw-alias-state-success-primary);}
.dsh-sp-dot.is-warn{background:var(--dsw-alias-state-warn-primary);}
@media (prefers-reduced-motion: no-preference){
  .dsh-sp-dot.is-saving{animation:dsh-sp-pulse 1.15s ease-in-out infinite;}
}
@keyframes dsh-sp-pulse{0%,100%{opacity:1}50%{opacity:.35}}
.dsh-sp-count{flex:none;white-space:nowrap;font-variant-numeric:tabular-nums;}
.dsh-sp-count.is-empty{color:var(--dsw-alias-label-caption);}
.dsh-sp-actions{display:flex;align-items:center;gap:4px;}
.dsh-sp-btn{
  -webkit-appearance:none;appearance:none;
  box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:6px;
  height:32px;margin:0;padding:0 12px;
  border:0.5px solid transparent;border-radius:var(--dsw-radius-md,12px);
  background:transparent;color:var(--dsw-alias-label-secondary);
  font:inherit;font-size:var(--dsh-content-font-size-secondary,13px);font-weight:400;line-height:1;
  white-space:nowrap;cursor:pointer;
  user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear,border-color var(--ds-transition-duration-fast,.1s) linear,opacity var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-btn svg{flex:none;display:block;width:14px;height:14px;}
.dsh-sp-btn-outline{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);}
.dsh-sp-btn-primary{
  min-width:116px;padding:0 14px;border-color:transparent;
  background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));
  color:var(--dsw-alias-label-primary-foreground,#fff);
  font-weight:500;
}
.dsh-sp-btn-danger{
  color:var(--dsw-alias-state-error-primary);
  background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent);
  font-weight:500;
}
@media (hover: hover){
  .dsh-sp-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
  .dsh-sp-btn-outline:hover{border-color:var(--dsw-alias-border-l3);}
  .dsh-sp-btn-primary:hover{background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-foreground,#fff);}
  .dsh-sp-btn-danger:hover{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent);color:var(--dsw-alias-state-error-primary);}
}
.dsh-sp-btn:active{background:var(--dsw-alias-interactive-bg-active);}
.dsh-sp-btn-primary:active{background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-foreground,#fff);}
.dsh-sp-btn-danger:active{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 16%,transparent);color:var(--dsw-alias-state-error-primary);}
.dsh-sp-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.dsh-sp-btn:disabled{opacity:.36;cursor:default;pointer-events:none;}
/* ---- to-do list ---- */
.dsh-sp-todos{flex:none;display:flex;flex-direction:column;min-height:0;box-sizing:border-box;padding:8px 12px 2px 14px;border-top:0.5px solid var(--dsw-alias-border-l2);}
.dsh-sp-todos-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:24px;padding:0 4px 0 4px;}
.dsh-sp-todos-title{display:inline-flex;align-items:center;gap:6px;min-width:0;font-size:11px;font-weight:500;line-height:16px;letter-spacing:.02em;color:var(--dsw-alias-label-secondary);}
.dsh-sp-todos-title svg{flex:none;display:block;width:13px;height:13px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-todos-count{display:inline-flex;align-items:center;height:16px;padding:0 6px;border-radius:999px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-tertiary);font-size:10px;font-weight:500;line-height:1;font-variant-numeric:tabular-nums;}
.dsh-sp-todos-all{display:inline-flex;align-items:center;gap:3px;font-size:11px;line-height:16px;color:var(--dsw-alias-state-success-primary);white-space:nowrap;}
.dsh-sp-todos-all svg{display:block;width:11px;height:11px;}
.dsh-sp-todos-list{display:flex;flex-direction:column;gap:1px;margin:2px 0 3px;max-height:150px;overflow-y:auto;overscroll-behavior:contain;padding:0 2px 0 0;}
.dsh-sp-todo{display:flex;align-items:flex-start;gap:8px;min-width:0;padding:4px 2px 4px 4px;border-radius:var(--dsw-radius-sm,8px);transition:background-color var(--ds-transition-duration-fast,.1s) linear;}
.dsh-sp-todo-check{
  -webkit-appearance:none;appearance:none;flex:none;box-sizing:border-box;
  width:18px;height:18px;margin:1px 0 0 0;padding:0;
  display:inline-flex;align-items:center;justify-content:center;
  border:1.25px solid var(--dsw-alias-border-l4);border-radius:6px;
  background:transparent;color:transparent;cursor:pointer;
  -webkit-tap-highlight-color:transparent;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,border-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear,transform var(--ds-transition-duration-fast,.1s) var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1));
}
.dsh-sp-todo-check svg{display:block;flex:none;width:11px;height:11px;}
.dsh-sp-todo-check.is-done{background:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-on-color,#fff);}
.dsh-sp-todo-check:active{transform:scale(.92);}
.dsh-sp-todo-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;}
.dsh-sp-todo-text{
  -webkit-appearance:none;appearance:none;display:block;width:100%;box-sizing:border-box;
  margin:0;padding:0;border:0;background:transparent;text-align:left;font:inherit;
  font-size:var(--dsh-content-font-size-secondary,13px);font-weight:400;line-height:20px;
  color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;word-break:break-word;cursor:pointer;
  transition:color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-todo.is-done .dsh-sp-todo-text{color:var(--dsw-alias-label-tertiary);text-decoration:line-through;text-decoration-thickness:1px;text-decoration-color:color-mix(in srgb,var(--dsw-alias-label-tertiary) 60%,transparent);}
.dsh-sp-todo-del,.dsh-sp-todo-editbtn{
  -webkit-appearance:none;appearance:none;flex:none;box-sizing:border-box;
  width:24px;height:24px;margin:-2px -1px 0 0;padding:0;
  display:inline-flex;align-items:center;justify-content:center;
  border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-caption);
  cursor:pointer;opacity:0;-webkit-tap-highlight-color:transparent;
  transition:opacity var(--ds-transition-duration-fast,.1s) linear,background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-todo-editbtn{margin:-2px 0 0 0;}
.dsh-sp-todo-del svg,.dsh-sp-todo-editbtn svg{display:block;flex:none;width:12px;height:12px;}
.dsh-sp-todo:focus-within .dsh-sp-todo-del,.dsh-sp-todo:focus-within .dsh-sp-todo-editbtn{opacity:1;}
.dsh-sp-todo-edit{
  display:block;width:100%;box-sizing:border-box;height:26px;margin:-3px 0 0;padding:0 6px;
  border:0;border-radius:7px;outline:none;
  background:var(--dsw-alias-bg-layer-1);
  box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3);
  font-family:inherit;font-size:var(--dsh-content-font-size-secondary,13px);line-height:20px;
  color:var(--dsw-alias-label-primary);
}
.dsh-sp-todo-edit:focus{box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary);}
.dsh-sp-todos-empty{padding:3px 8px 5px 8px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-caption);}
.dsh-sp-todo-add{display:flex;align-items:center;gap:7px;min-width:0;padding:2px 6px 6px 4px;}
.dsh-sp-todo-add-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;color:var(--dsw-alias-label-caption);}
.dsh-sp-todo-add-icon svg{display:block;width:12px;height:12px;}
.dsh-sp-todo-input{
  flex:1 1 auto;min-width:0;height:28px;box-sizing:border-box;margin:0;padding:0;border:0;outline:none;background:transparent;
  color:var(--dsw-alias-label-primary);font-family:inherit;
  font-size:var(--dsh-content-font-size-secondary,13px);line-height:20px;
}
.dsh-sp-todo-input::placeholder{color:var(--dsw-alias-label-caption);opacity:1;}
.dsh-sp-todo-addbtn{
  -webkit-appearance:none;appearance:none;flex:none;box-sizing:border-box;
  display:inline-flex;align-items:center;justify-content:center;
  height:24px;margin:0;padding:0 9px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;
  background:transparent;color:var(--dsw-alias-label-secondary);
  font:inherit;font-size:11px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;
  -webkit-tap-highlight-color:transparent;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
@media (hover: hover){
  .dsh-sp-todo:hover{background:var(--dsw-alias-interactive-bg-hover);}
  .dsh-sp-todo:hover .dsh-sp-todo-del{opacity:1;}
  .dsh-sp-todo:hover .dsh-sp-todo-editbtn{opacity:1;}
  .dsh-sp-todo-editbtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
  .dsh-sp-todo-del:hover{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 11%,transparent);color:var(--dsw-alias-state-error-primary);}
  .dsh-sp-todo-check:not(.is-done):hover{border-color:var(--dsw-alias-state-business-primary);}
  .dsh-sp-todo-addbtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
}
@media (hover: none){
  .dsh-sp-todo-del,.dsh-sp-todo-editbtn{opacity:.75;}
}
.dsh-sp-todo-check:focus-visible,.dsh-sp-todo-del:focus-visible,.dsh-sp-todo-editbtn:focus-visible,.dsh-sp-todo-addbtn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.dsh-sp-todo-text:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;border-radius:4px;}
.dsh-sp-todo-del:active{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 15%,transparent);}
.dsh-sp-todo-addbtn:active{background:var(--dsw-alias-interactive-bg-active);}

/* -- 收工小票: a warm paper slip left at the top of the sheet after a run -- */
.dsh-sp-receipt{
  flex:none;position:relative;box-sizing:border-box;min-width:0;
  margin:10px 10px 0;padding:11px 13px 10px;
  border-radius:var(--dsw-radius-md,12px);
  background:
    radial-gradient(130% 90% at 100% 0%,color-mix(in srgb,#f3b95f 20%,transparent) 0%,transparent 62%),
    color-mix(in srgb,#f5bd6a 6%,var(--dsw-alias-bg-layer-1));
  box-shadow:inset 0 0 0 0.5px color-mix(in srgb,#d99a3a 32%,var(--dsw-alias-border-l2)),0 1px 2px rgba(0,0,0,.03);
}
.dsh-sp-rc-head{display:flex;align-items:center;gap:8px;min-width:0;}
.dsh-sp-rc-stamp{
  flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:8px;
  color:var(--dsw-alias-label-primary);background:color-mix(in srgb,#f3b95f 30%,transparent);
}
.dsh-sp-rc-stamp svg{display:block;width:15px;height:15px;}
.dsh-sp-rc-headtext{min-width:0;flex:1 1 auto;display:flex;align-items:baseline;gap:7px;flex-wrap:wrap;}
.dsh-sp-rc-title{font-size:var(--dsh-content-font-size-secondary,13px);font-weight:600;line-height:18px;letter-spacing:.01em;color:var(--dsw-alias-label-primary);}
.dsh-sp-rc-date{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap;}
.dsh-sp-rc-hero{display:flex;flex-direction:column;gap:5px;margin-top:6px;min-width:0;}
.dsh-sp-rc-duration{
  font-size:22px;font-weight:600;line-height:28px;letter-spacing:-.01em;color:var(--dsw-alias-label-primary);
  font-variant-numeric:tabular-nums;overflow-wrap:anywhere;
}
.dsh-sp-rc-chips{display:flex;flex-wrap:wrap;gap:4px 5px;min-width:0;}
.dsh-sp-rc-chip{
  display:inline-flex;align-items:center;height:18px;padding:0 7px;box-sizing:border-box;border-radius:6px;
  background:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent);
  color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1;white-space:nowrap;font-variant-numeric:tabular-nums;
}
.dsh-sp-rc-perf{position:relative;height:1px;margin:9px -3px 7px;border-top:1px dashed color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent);}
.dsh-sp-rc-perf::before,.dsh-sp-rc-perf::after{
  content:'';position:absolute;top:-5px;width:10px;height:10px;border-radius:50%;
  background:var(--dsw-alias-bg-layer-2);
}
.dsh-sp-rc-perf::before{left:-8px;}
.dsh-sp-rc-perf::after{right:-8px;}
.dsh-sp-rc-lines{list-style:none;display:flex;flex-direction:column;gap:2px;margin:0;padding:0;min-width:0;}
.dsh-sp-rc-line{display:flex;align-items:flex-start;gap:6px;min-width:0;font-size:var(--dsh-content-font-size-secondary,13px);line-height:19px;color:var(--dsw-alias-label-secondary);}
.dsh-sp-rc-line-ico{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:19px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-rc-line-ico svg{display:block;width:12px;height:12px;}
.dsh-sp-rc-line-label{flex:none;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);}
.dsh-sp-rc-line-names{
  flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  color:var(--dsw-alias-label-tertiary);font-family:var(--dsh-font-family-code,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);
  font-size:11px;line-height:19px;
}
.dsh-sp-rc-line.is-error .dsh-sp-rc-line-ico,.dsh-sp-rc-line.is-error .dsh-sp-rc-line-label{color:var(--dsw-alias-state-error-primary);}
.dsh-sp-rc-quiet{margin:0;font-size:11.5px;line-height:18px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-rc-actions{display:flex;align-items:center;gap:6px;margin-top:8px;min-width:0;}
.dsh-sp-rc-logged{flex:1 1 auto;min-width:0;display:inline-flex;align-items:center;gap:4px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-rc-logged svg{display:block;flex:none;width:11px;height:11px;color:var(--dsw-alias-state-success-primary);}
.dsh-sp-rc-btn{
  -webkit-appearance:none;appearance:none;flex:none;display:inline-flex;align-items:center;justify-content:center;gap:4px;
  box-sizing:border-box;height:26px;margin:0;padding:0 10px;border:0;border-radius:8px;
  font:inherit;font-size:11.5px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;
  -webkit-tap-highlight-color:transparent;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear,transform var(--ds-transition-duration-fast,.1s) var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1));
}
.dsh-sp-rc-btn svg{display:block;flex:none;width:12px;height:12px;}
.dsh-sp-rc-btn.is-primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);}
.dsh-sp-rc-btn.is-ghost{background:transparent;color:var(--dsw-alias-label-tertiary);padding:0 8px;}
.dsh-sp-rc-btn.is-ico{width:26px;padding:0;background:transparent;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-rc-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
@media (hover: hover){
  .dsh-sp-rc-btn.is-primary:hover{background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));}
  .dsh-sp-rc-btn.is-ghost:hover,.dsh-sp-rc-btn.is-ico:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
}
.dsh-sp-rc-btn:active{transform:scale(.97);}

/* -- 交接单: a small "hand this over" strip, a carry-over banner and its dialog -- */
.dsh-sp-handoff{
  flex:none;display:flex;align-items:center;min-width:0;box-sizing:border-box;
  margin:2px 10px 9px;padding:3px;border-radius:12px;
  background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 5%,var(--dsw-alias-bg-layer-1));
  box-shadow:inset 0 0 0 0.5px color-mix(in srgb,var(--dsw-alias-state-business-primary) 16%,var(--dsw-alias-border-l2));
}
.dsh-sp-handoff-btn{
  -webkit-appearance:none;appearance:none;flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:9px;
  margin:0;padding:6px 9px 6px 7px;border:0;border-radius:9px;background:transparent;color:var(--dsw-alias-label-primary);
  font:inherit;text-align:left;cursor:pointer;-webkit-tap-highlight-color:transparent;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,transform var(--ds-transition-duration-fast,.1s) var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1));
}
.dsh-sp-handoff-ico{
  flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:8px;
  color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);
}
.dsh-sp-handoff-ico svg{display:block;width:16px;height:16px;}
.dsh-sp-handoff-text{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px;}
.dsh-sp-handoff-title{font-size:var(--dsh-content-font-size-secondary,13px);font-weight:600;line-height:18px;color:var(--dsw-alias-label-primary);}
.dsh-sp-handoff-sub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dsh-sp-handoff-go{flex:none;display:inline-flex;align-items:center;padding-right:2px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-handoff-go svg{display:block;width:13px;height:13px;}
.dsh-sp-handoff-btn:focus-visible,.dsh-sp-resume-use:focus-visible,.dsh-sp-resume-x:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
@media (hover: hover){
  .dsh-sp-handoff-btn:not(:disabled):hover{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,transparent);}
  .dsh-sp-handoff-btn:not(:disabled):hover .dsh-sp-handoff-go{color:var(--dsw-alias-state-business-primary);}
}
.dsh-sp-handoff-btn:not(:disabled):active{transform:scale(.99);}
.dsh-sp-handoff-btn:disabled{cursor:default;}
.dsh-sp-handoff-btn:disabled .dsh-sp-handoff-ico{color:var(--dsw-alias-label-tertiary);background:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent);}
.dsh-sp-handoff-btn:disabled .dsh-sp-handoff-title{color:var(--dsw-alias-label-tertiary);}

/* -- optional tools: compact switches; details stay folded until asked for -- */
.dsh-sp-tools{flex:none;min-width:0;display:flex;flex-direction:column;gap:6px;margin:0 10px 5px;}
.dsh-sp-util-row{display:flex;align-items:center;gap:6px;min-width:0;}
.dsh-sp-util-btn{
  -webkit-appearance:none;appearance:none;flex:1 1 0;min-width:0;display:inline-flex;align-items:center;justify-content:center;gap:5px;
  height:29px;padding:0 8px;margin:0;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);
  font:inherit;font-size:11px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-util-btn:hover,.dsh-sp-util-btn.is-open{background:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent);color:var(--dsw-alias-label-primary);}
.dsh-sp-util-btn.is-custom{color:var(--dsw-alias-state-business-primary);}
.dsh-sp-util-mark{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:5px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent);font-size:9px;font-weight:600;letter-spacing:-.02em;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-util-btn.is-custom .dsh-sp-util-mark{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);color:var(--dsw-alias-state-business-primary);}
.dsh-sp-util-tag{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;box-sizing:border-box;border-radius:999px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-tertiary);font-size:9.5px;font-weight:500;line-height:1;font-variant-numeric:tabular-nums;}
.dsh-sp-util-tag.is-custom{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 11%,transparent);color:var(--dsw-alias-state-business-primary);}

.dsh-sp-drawer{
  display:flex;flex-direction:column;gap:7px;min-width:0;padding:10px;border-radius:12px;box-sizing:border-box;
  background:var(--dsw-alias-bg-layer-1);
  box-shadow:inset 0 0 0 0.5px var(--dsw-alias-border-l2),0 1px 2px color-mix(in srgb,#000 5%,transparent);
}
.dsh-sp-drawer-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;}
.dsh-sp-drawer-title{font-size:12px;font-weight:600;line-height:18px;color:var(--dsw-alias-label-primary);}
.dsh-sp-drawer-badge{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:999px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-tertiary);font-size:9.5px;line-height:1;white-space:nowrap;}
.dsh-sp-drawer-badge.is-custom{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 11%,transparent);color:var(--dsw-alias-state-business-primary);}
.dsh-sp-drawer-hint{margin:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-drawer-note{margin:0;padding-left:7px;border-left:2px solid color-mix(in srgb,var(--dsw-alias-state-business-primary) 38%,transparent);font-size:10.5px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-template-input{
  display:block;width:100%;min-height:112px;max-height:240px;box-sizing:border-box;resize:vertical;margin:0;padding:8px 9px;
  border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;outline:none;
  background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);
  font-family:ui-monospace,Consolas,'Microsoft YaHei',monospace;font-size:11px;line-height:1.6;
}
.dsh-sp-template-input:focus{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 55%,var(--dsw-alias-border-l2));}
.dsh-sp-tokens{font-family:ui-monospace,Consolas,'Microsoft YaHei',monospace;font-size:10px;line-height:1.65;color:var(--dsw-alias-label-tertiary);word-break:break-word;}
.dsh-sp-drawer-msg{font-size:10.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);}
.dsh-sp-drawer-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;}
.dsh-sp-mini{
  -webkit-appearance:none;appearance:none;display:inline-flex;align-items:center;justify-content:center;height:26px;padding:0 9px;margin:0;
  border:0.5px solid var(--dsw-alias-border-l2);border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);
  font:inherit;font-size:11px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,transform var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-mini:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent);color:var(--dsw-alias-label-primary);}
.dsh-sp-mini.is-primary{border-color:transparent;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 13%,transparent);color:var(--dsw-alias-state-business-primary);font-weight:600;}
.dsh-sp-mini.is-primary:hover{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 19%,transparent);color:var(--dsw-alias-state-business-primary);}
.dsh-sp-mini.is-quiet{border-color:transparent;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-mini:disabled{opacity:.45;cursor:default;pointer-events:none;}
.dsh-sp-mini:active{transform:scale(.97);}
.dsh-sp-util-btn:focus-visible,.dsh-sp-mini:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.dsh-sp-sync,.dsh-sp-inline-notice{font-size:10.5px;line-height:16px;color:var(--dsw-alias-label-secondary);}
.dsh-sp-sync{padding:0 3px;}
.dsh-sp-inline-notice{padding:0 3px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-bk-empty{display:flex;flex-direction:column;gap:2px;padding:8px 3px 2px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;}
.dsh-sp-bk-empty small{font-size:10.5px;color:var(--dsw-alias-label-caption);}
.dsh-sp-bk-list{display:flex;flex-direction:column;margin-top:1px;}
.dsh-sp-bk-row{display:flex;align-items:center;gap:8px;min-width:0;padding:7px 0;border-top:0.5px solid var(--dsw-alias-border-l2);}
.dsh-sp-bk-row:first-child{border-top:0;}
.dsh-sp-bk-body{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px;}
.dsh-sp-bk-meta{display:flex;align-items:center;flex-wrap:wrap;gap:5px;min-width:0;font-size:10px;line-height:15px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-bk-when{font-variant-numeric:tabular-nums;}
.dsh-sp-bk-reason{padding:0 4px;border-radius:4px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 4%,transparent);font-size:9.5px;line-height:15px;}
.dsh-sp-bk-todos::before{content:'✓ ';}
.dsh-sp-bk-preview{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dsh-sp-bk-row .dsh-sp-mini{flex:none;}

.dsh-sp-resume{
  flex:none;display:flex;align-items:flex-start;gap:8px;min-width:0;box-sizing:border-box;
  margin:10px 10px 0;padding:9px 7px 9px 10px;border-radius:12px;
  background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 6%,var(--dsw-alias-bg-layer-1));
  box-shadow:inset 0 0 0 0.5px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,var(--dsw-alias-border-l2));
}
.dsh-sp-resume-ico{flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:8px;color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);}
.dsh-sp-resume-ico svg{display:block;width:15px;height:15px;}
.dsh-sp-resume-text{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px;padding-top:1px;}
.dsh-sp-resume-title{font-size:12px;font-weight:600;line-height:17px;color:var(--dsw-alias-label-primary);}
.dsh-sp-resume-sub{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-resume-use{
  -webkit-appearance:none;appearance:none;flex:none;align-self:center;height:26px;margin:0;padding:0 10px;border:0;border-radius:8px;
  background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);
  font:inherit;font-size:11.5px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,transform var(--ds-transition-duration-fast,.1s) var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1));
}
.dsh-sp-resume-use:active{transform:scale(.97);}
.dsh-sp-resume-x{
  -webkit-appearance:none;appearance:none;flex:none;align-self:center;display:inline-flex;align-items:center;justify-content:center;
  width:24px;height:24px;margin:0;padding:0;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-resume-x svg{display:block;width:12px;height:12px;}
.dsh-sp-resume.is-stale{
  background:color-mix(in srgb,#f3b95f 15%,var(--dsw-alias-bg-layer-1));
  box-shadow:inset 0 0 0 0.5px color-mix(in srgb,#d99a3a 46%,var(--dsw-alias-border-l2));
}
.dsh-sp-resume.is-stale .dsh-sp-resume-ico{color:#a96a12;background:color-mix(in srgb,#f3b95f 24%,transparent);}
.dsh-sp-resume.is-stale .dsh-sp-resume-sub{color:var(--dsw-alias-label-secondary);}
.dsh-sp-handoff-host{
  flex:none;display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;box-sizing:border-box;
  margin:8px 10px 0;padding:6px 8px;border-radius:8px;
  font-size:10.5px;line-height:16px;color:var(--dsw-alias-label-secondary);
  background:color-mix(in srgb,var(--dsw-alias-label-primary) 3%,var(--dsw-alias-bg-layer-1));
  box-shadow:inset 0 0 0 0.5px var(--dsw-alias-border-l2);
}
.dsh-sp-handoff-host.is-loading{color:var(--dsw-alias-label-tertiary);}
.dsh-sp-handoff-host.is-error{color:var(--dsw-alias-label-primary);background:color-mix(in srgb,#f3b95f 13%,var(--dsw-alias-bg-layer-1));box-shadow:inset 0 0 0 0.5px color-mix(in srgb,#d99a3a 40%,var(--dsw-alias-border-l2));}
.dsh-sp-handoff-host.is-ok{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 7%,var(--dsw-alias-bg-layer-1));}
.dsh-sp-handoff-host.is-status{gap:2px 8px;}
.dsh-sp-handoff-host.is-stale{color:var(--dsw-alias-label-primary);background:color-mix(in srgb,#f3b95f 13%,var(--dsw-alias-bg-layer-1));box-shadow:inset 0 0 0 0.5px color-mix(in srgb,#d99a3a 40%,var(--dsw-alias-border-l2));}
.dsh-sp-handoff-status-main{flex:1 1 auto;min-width:0;}
.dsh-sp-handoff-status-main strong{font-weight:600;}
.dsh-sp-handoff-status-meta{flex:1 1 100%;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;}
.dsh-sp-handoff-delivery,.dsh-sp-handoff-workspace{flex:1 1 100%;color:var(--dsw-alias-label-secondary);}
.dsh-sp-handoff-link{
  -webkit-appearance:none;appearance:none;flex:none;margin:0;padding:1px 5px;border:0;border-radius:5px;background:transparent;
  color:var(--dsw-alias-state-business-primary);font:inherit;font-weight:600;line-height:16px;cursor:pointer;
  text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 40%,transparent);text-underline-offset:2px;
}
.dsh-sp-handoff-link:disabled{opacity:.46;cursor:not-allowed;}
.dsh-sp-handoff-link:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
@media (hover: hover){
  .dsh-sp-resume-use:hover{background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));}
  .dsh-sp-resume-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
  .dsh-sp-handoff-link:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover);}
}

/* -- 交接单 dialog: a quiet paper sheet centered above a dimmed backdrop -- */
.dsh-sp-ho-backdrop{
  position:fixed;inset:0;z-index:900;box-sizing:border-box;
  display:flex;align-items:center;justify-content:center;padding:24px;
  background:rgba(10,12,16,.44);
  -webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);
}
.dsh-sp-ho{
  display:flex;flex-direction:column;min-width:0;box-sizing:border-box;
  width:min(480px,100%);max-height:min(660px,calc(100vh - 48px));
  border-radius:18px;overflow:hidden;
  background:
    radial-gradient(120% 80% at 100% 0%,color-mix(in srgb,#f3b95f 13%,transparent) 0%,transparent 58%),
    var(--dsw-alias-bg-layer-2,#fff);
  box-shadow:0 24px 64px rgba(0,0,0,.28),0 4px 14px rgba(0,0,0,.12),inset 0 0 0 0.5px var(--dsw-alias-border-l2);
  color:var(--dsw-alias-label-primary);
  font-family:var(--dsw-font-family,inherit);
  -webkit-font-smoothing:antialiased;
}
.dsh-sp-ho-head{flex:none;display:flex;align-items:flex-start;gap:10px;min-width:0;padding:16px 13px 12px 18px;}
.dsh-sp-ho-badge{
  flex:none;display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:11px;
  color:var(--dsw-alias-label-primary);background:color-mix(in srgb,#f3b95f 30%,transparent);
  box-shadow:inset 0 0 0 0.5px color-mix(in srgb,#d99a3a 26%,transparent);
}
.dsh-sp-ho-badge svg{display:block;width:18px;height:18px;}
.dsh-sp-ho-heading{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px;padding-top:1px;}
.dsh-sp-ho-title{font-size:17px;font-weight:600;line-height:22px;letter-spacing:.01em;color:var(--dsw-alias-label-primary);}
.dsh-sp-ho-sub{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-ho-x{
  -webkit-appearance:none;appearance:none;flex:none;display:inline-flex;align-items:center;justify-content:center;
  width:28px;height:28px;margin:0;padding:0;border:0;border-radius:9px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-ho-x svg{display:block;width:13px;height:13px;}
.dsh-sp-ho-preview{
  flex:1 1 auto;min-height:110px;overflow-y:auto;overscroll-behavior:contain;
  margin:0 16px;padding:13px 15px;box-sizing:border-box;border-radius:12px;
  background:color-mix(in srgb,var(--dsw-alias-bg-module-platform) 72%,transparent);
  box-shadow:inset 0 0 0 0.5px var(--dsw-alias-border-l2);
  font-size:calc(var(--dsh-content-font-size-secondary,13px) - 0.5px);line-height:1.68;
  color:var(--dsw-alias-label-secondary);
  white-space:pre-wrap;overflow-wrap:anywhere;
  -webkit-user-select:text;user-select:text;
  scrollbar-width:thin;
}
.dsh-sp-ho-foot{flex:none;display:flex;flex-direction:column;gap:9px;min-width:0;padding:12px 16px 14px;}
.dsh-sp-ho-tip{display:flex;align-items:flex-start;gap:6px;margin:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-ho-tip::before{content:'';flex:none;width:3px;height:3px;margin-top:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);opacity:.75;}
.dsh-sp-ho-ttl{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-ho-ttl-label{flex:none;font-weight:600;color:var(--dsw-alias-label-secondary);}
.dsh-sp-ho-ttl-opt{
  -webkit-appearance:none;appearance:none;flex:none;margin:0;padding:2px 8px;border:0;border-radius:7px;background:transparent;
  box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);
  font:inherit;line-height:16px;cursor:pointer;
}
.dsh-sp-ho-ttl-opt.is-active{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 14%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-business-primary) 48%,transparent);color:var(--dsw-alias-label-primary);font-weight:600;}
.dsh-sp-ho-ttl-opt:disabled{opacity:.46;cursor:not-allowed;}
.dsh-sp-ho-ttl-opt:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;}
.dsh-sp-ho-actions{display:flex;align-items:center;gap:8px;min-width:0;}
.dsh-sp-ho-btn{
  -webkit-appearance:none;appearance:none;box-sizing:border-box;
  flex:1 1 0;display:inline-flex;align-items:center;justify-content:center;gap:6px;
  height:36px;margin:0;padding:0 14px;border:0;border-radius:10px;
  font:inherit;font-size:var(--dsh-content-font-size-secondary,13px);font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,box-shadow var(--ds-transition-duration-fast,.1s) linear,transform var(--ds-transition-duration-fast,.1s) var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1)),color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-ho-btn svg{flex:none;display:block;width:14px;height:14px;}
.dsh-sp-ho-btn.is-outline{background:transparent;color:var(--dsw-alias-label-primary);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3);}
.dsh-sp-ho-btn.is-primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);}
.dsh-sp-ho-btn:disabled{opacity:.46;cursor:not-allowed;transform:none;}
.dsh-sp-ho-btn:active{transform:scale(.98);}
.dsh-sp-ho-btn:focus-visible,.dsh-sp-ho-x:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;}
@media (hover: hover){
  .dsh-sp-ho-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
  .dsh-sp-ho-btn.is-outline:hover{background:var(--dsw-alias-interactive-bg-hover);}
  .dsh-sp-ho-btn.is-primary:hover{background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));}
}
@keyframes dsh-sp-ho-fade{from{opacity:0}to{opacity:1}}
@keyframes dsh-sp-ho-rise{from{opacity:0;transform:translateY(8px) scale(.985)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion: no-preference){
  .dsh-sp-ho-backdrop{animation:dsh-sp-ho-fade .16s ease-out both;}
  .dsh-sp-ho{animation:dsh-sp-ho-rise .22s var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1)) both;}
}
.dsh-sp-ho-stale{
  flex:none;box-sizing:border-box;margin:10px 16px 0;padding:11px 12px;border-radius:11px;
  background:color-mix(in srgb,#f3b95f 16%,var(--dsw-alias-bg-layer-1));
  box-shadow:inset 0 0 0 0.5px color-mix(in srgb,#d99a3a 42%,var(--dsw-alias-border-l2));
  color:var(--dsw-alias-label-primary);font-size:11.5px;line-height:17px;
}
.dsh-sp-ho-stale-title{font-weight:600;color:#8a5510;}
.dsh-sp-ho-stale-status{margin-top:2px;color:var(--dsw-alias-label-secondary);font-weight:500;}
.dsh-sp-ho-stale-body{margin-top:4px;color:var(--dsw-alias-label-secondary);}
.dsh-sp-ho-stale-ack{
  -webkit-appearance:none;appearance:none;display:inline-flex;align-items:center;justify-content:center;
  min-height:30px;margin-top:8px;padding:5px 10px;border:0;border-radius:8px;cursor:pointer;
  background:color-mix(in srgb,#d99a3a 24%,var(--dsw-alias-bg-layer-1));
  box-shadow:inset 0 0 0 1px color-mix(in srgb,#d99a3a 40%,transparent);
  color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;font-weight:500;line-height:17px;text-align:left;
}
.dsh-sp-ho-stale-ack:disabled{cursor:default;opacity:.8;background:color-mix(in srgb,#7ab38a 16%,var(--dsw-alias-bg-layer-1));box-shadow:inset 0 0 0 1px color-mix(in srgb,#4a9a68 30%,transparent);}
.dsh-sp-ho-stale-ack:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;}
@media (max-width: 520px){
  .dsh-sp-ho-backdrop{padding:14px;align-items:flex-end;}
  .dsh-sp-ho{width:100%;max-height:calc(100vh - 28px);border-radius:18px;}
  .dsh-sp-ho-actions{flex-direction:column-reverse;}
  .dsh-sp-ho-btn{flex:none;width:100%;}
}
/* Narrow panes: drop the ghost button's label and tighten the gutters. */
@container dsh-sp (max-width: 300px){
  .dsh-sp-root{padding:8px 8px 10px;}
  .dsh-sp-editor{padding:13px 12px 6px 14px;}
  .dsh-sp-bar{padding:10px 8px 10px 14px;}
  .dsh-sp-todos{padding:7px 8px 1px 9px;}
  .dsh-sp-todo-add{padding:2px 2px 5px 2px;}
  .dsh-sp-btn{padding:0 9px;}
  .dsh-sp-btn-primary{min-width:0;padding:0 12px;}
  .dsh-sp-btn-ghost:not(.dsh-sp-btn-danger){width:32px;padding:0;}
  .dsh-sp-btn-ghost:not(.dsh-sp-btn-danger) .dsh-sp-btn-text{display:none;}
  .dsh-sp-receipt{margin:8px 8px 0;padding:10px 11px 9px;}
  .dsh-sp-handoff{margin:2px 8px 8px;}
  .dsh-sp-handoff-btn{gap:7px;padding:5px 7px 5px 6px;}
  .dsh-sp-resume{margin:8px 8px 0;padding:8px 6px 8px 8px;gap:6px;}
  .dsh-sp-resume-sub{display:none;}
  .dsh-sp-resume-use{padding:0 8px;}
}
@media (prefers-reduced-motion: reduce){
  .dsh-sp-dot,.dsh-sp-btn,.dsh-sp-todo,.dsh-sp-todo-check,.dsh-sp-todo-del,.dsh-sp-todo-editbtn,.dsh-sp-todo-addbtn,.dsh-sp-rc-btn,.dsh-sp-handoff-btn,.dsh-sp-handoff-btn:not(:disabled):active,.dsh-sp-resume-use,.dsh-sp-resume-use:active,.dsh-sp-resume-x,.dsh-sp-ho-x,.dsh-sp-ho-btn,.dsh-sp-ho-btn:active{transition:none;transform:none;}
  .dsh-sp-dot.is-saving{animation:none;}
  .dsh-sp-ho-backdrop,.dsh-sp-ho{animation:none;}
}
`

    /*
     * The watcher lives in the session header, which can be mounted long before
     * the scratchpad tab is ever opened — so its small sheet travels with the
     * watcher instead of relying on the tab's stylesheet.
     *
     * The target is the 28px round icon button DSH's own header utilities use
     * (tertiary glyph, secondary glyph + translucent hover well), so the switch
     * sits in the cluster without reading as a foreign control.
     */
    var DOCK_CSS = `
.dsh-sp-dockwrap{display:inline-flex;align-items:center;position:relative;flex:none;margin-left:4px;font-family:var(--dsw-font-family,inherit);-webkit-font-smoothing:antialiased;}
.dsh-sp-cap{
  -webkit-appearance:none;appearance:none;display:inline-flex;align-items:center;gap:6px;
  height:28px;box-sizing:border-box;margin:0;padding:0 10px 0 9px;border:0;border-radius:28px;
  background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,transparent);
  color:var(--dsw-alias-label-secondary);
  font:inherit;font-size:12px;font-weight:500;line-height:1;white-space:nowrap;
  cursor:pointer;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-cap-dot{flex:none;position:relative;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);}
.dsh-sp-cap-dot::after{content:'';position:absolute;inset:-3px;border-radius:50%;background:var(--dsw-alias-state-business-primary);opacity:.25;}
@media (prefers-reduced-motion: no-preference){
  .dsh-sp-cap-dot::after{animation:dsh-sp-cap-pulse 1.8s var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1)) infinite;}
}
@keyframes dsh-sp-cap-pulse{0%{transform:scale(.6);opacity:.34}70%,100%{transform:scale(1.9);opacity:0}}
.dsh-sp-cap-label{display:inline-block;max-width:8em;overflow:hidden;text-overflow:ellipsis;}
.dsh-sp-cap-time{display:inline-block;font-variant-numeric:tabular-nums;font-size:11.5px;font-weight:400;color:var(--dsw-alias-label-tertiary);letter-spacing:.02em;}
.dsh-sp-cap.is-open{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 13%,transparent);color:var(--dsw-alias-label-primary);}
.dsh-sp-cap.is-open .dsh-sp-cap-time{color:var(--dsw-alias-label-secondary);}
.dsh-sp-cap.is-done{background:transparent;padding:0 4px;cursor:default;color:var(--dsw-alias-label-tertiary);gap:5px;}
.dsh-sp-cap-check{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:50%;color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent);}
.dsh-sp-cap-check svg{display:block;width:9px;height:9px;}
.dsh-sp-cap.is-done .dsh-sp-cap-time{color:var(--dsw-alias-label-caption);}
@media (prefers-reduced-motion: no-preference){
  .dsh-sp-cap.is-done{animation:dsh-sp-cap-done .34s var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1)) both;}
}
@keyframes dsh-sp-cap-done{0%{opacity:0;transform:translateY(3px) scale(.94)}100%{opacity:1;transform:none}}
@media (hover: hover){
  .dsh-sp-cap.is-running:hover{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 13%,transparent);color:var(--dsw-alias-label-primary);}
  .dsh-sp-cap.is-running:hover .dsh-sp-cap-time{color:var(--dsw-alias-label-secondary);}
}
.dsh-sp-cap:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;}
@media (max-width: 860px){
  .dsh-sp-cap.is-running .dsh-sp-cap-label{display:none;}
  .dsh-sp-cap.is-running{padding:0 9px;}
}
.dsh-sp-pop{
  position:fixed;z-index:760;box-sizing:border-box;display:flex;flex-direction:column;min-width:0;
  color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family,inherit);-webkit-font-smoothing:antialiased;
  background:var(--dsw-alias-bg-layer-2);
  border-radius:var(--dsw-radius-lg,16px);
  box-shadow:var(--dsw-elevation-prominent,0 3px 0 0 rgba(0,0,0,.04),0 12px 32px rgba(0,0,0,.14)),inset 0 0 0 .5px var(--dsw-alias-border-l2);
  overflow:hidden;outline:none;
}
@media (prefers-reduced-motion: no-preference){
  .dsh-sp-pop:not(.is-dragging){animation:dsh-sp-pop-in .2s var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1)) both;}
}
@keyframes dsh-sp-pop-in{from{opacity:0;transform:translateY(-5px) scale(.98)}to{opacity:1;transform:none}}
.dsh-sp-pop.is-dragging{user-select:none;-webkit-user-select:none;cursor:grabbing;box-shadow:var(--dsw-elevation-prominent,0 12px 32px rgba(0,0,0,.18));}
.dsh-sp-pop-head{
  flex:none;display:flex;align-items:center;gap:6px;min-width:0;padding:9px 8px 8px 10px;
  cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none;
}
.dsh-sp-pop.is-dragging .dsh-sp-pop-head{cursor:grabbing;}
.dsh-sp-pop-grip{flex:none;display:inline-flex;align-items:center;justify-content:center;width:14px;height:20px;color:var(--dsw-alias-label-caption);}
.dsh-sp-pop-grip svg{display:block;}
.dsh-sp-pop-badge{flex:none;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:7px;color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 11%,transparent);}
.dsh-sp-pop-badge svg{display:block;width:13px;height:13px;}
.dsh-sp-pop-title{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:var(--dsh-content-font-size-secondary,13px);font-weight:600;line-height:18px;color:var(--dsw-alias-label-primary);}
.dsh-sp-pop-spacer{flex:1 1 auto;min-width:2px;}
.dsh-sp-pop-ico{
  -webkit-appearance:none;appearance:none;flex:none;box-sizing:border-box;width:26px;height:26px;margin:0;padding:0;border:0;border-radius:8px;
  display:inline-flex;align-items:center;justify-content:center;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;
  -webkit-tap-highlight-color:transparent;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-pop-ico svg{display:block;flex:none;width:13px;height:13px;}
.dsh-sp-pop-body{flex:none;display:flex;flex-direction:column;gap:9px;min-width:0;padding:0 14px 12px 14px;}
.dsh-sp-pop-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;min-width:0;}
.dsh-sp-pop-stat{display:flex;flex-direction:column;gap:3px;min-width:0;padding:7px 8px 6px;border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-bg-module-platform) 82%,transparent);}
.dsh-sp-pop-stat-v{font-size:14px;font-weight:600;line-height:18px;letter-spacing:-.01em;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dsh-sp-pop-stat-l{font-size:10.5px;line-height:14px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dsh-sp-pop-hint{display:flex;align-items:flex-start;gap:6px;margin:0;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-pop-hint-dot{flex:none;width:3px;height:3px;margin-top:7px;border-radius:50%;background:var(--dsw-alias-state-business-primary);opacity:.7;}
.dsh-sp-pop-foot{flex:none;display:flex;align-items:center;justify-content:center;padding:5px 12px 7px;border-top:1px dashed var(--dsw-alias-border-l2);font-size:10.5px;line-height:14px;color:var(--dsw-alias-label-caption);}
@media (hover: hover){
  .dsh-sp-pop-ico:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
}
.dsh-sp-pop-ico:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.dsh-sp-pop-ico:active{background:var(--dsw-alias-interactive-bg-active);}
@media (prefers-reduced-motion: reduce){
  .dsh-sp-cap,.dsh-sp-pop-ico{transition:none;}
  .dsh-sp-cap.is-done,.dsh-sp-pop{animation:none;}
  .dsh-sp-cap-dot::after{animation:none;opacity:0;}
}
`

    // ----------------------------------------------- task dock geometry ----

    var DOCK_POS_KEY = STORAGE_PREFIX + 'task-dock-pos'
    var DONE_HOLD_MS = 4500
    var DOCK_W = 320
    var DOCK_H = 218
    var DOCK_M = 12

    function readDockPos() {
      try {
        var raw = window.localStorage.getItem(DOCK_POS_KEY)
        if (!raw) return null
        var data = JSON.parse(raw)
        if (data && typeof data.x === 'number' && typeof data.y === 'number' && isFinite(data.x) && isFinite(data.y)) {
          return { x: data.x, y: data.y }
        }
      } catch (error) { /* storage unavailable or foreign value */ }
      return null
    }

    function writeDockPos(pos) {
      try {
        if (pos) window.localStorage.setItem(DOCK_POS_KEY, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }))
        else window.localStorage.removeItem(DOCK_POS_KEY)
      } catch (error) { /* position lasts for this visit */ }
    }

    function viewportSize() {
      var doc = typeof document !== 'undefined' ? document.documentElement : null
      return {
        vw: window.innerWidth || (doc && doc.clientWidth) || 1024,
        vh: window.innerHeight || (doc && doc.clientHeight) || 768,
      }
    }

    function clampDock(x, y, w, h) {
      var v = viewportSize()
      var pw = w || DOCK_W
      var ph = h || DOCK_H
      var maxX = Math.max(DOCK_M, v.vw - pw - DOCK_M)
      var maxY = Math.max(DOCK_M, v.vh - ph - DOCK_M)
      return {
        x: Math.min(Math.max(DOCK_M, Math.round(x)), maxX),
        y: Math.min(Math.max(DOCK_M, Math.round(y)), maxY),
      }
    }

    /** Snap a released popover to the nearest corner or edge midpoint. */
    function snapDock(x, y, w, h) {
      var v = viewportSize()
      var pw = w || DOCK_W
      var ph = h || DOCK_H
      var cx = x + pw / 2
      var cy = y + ph / 2
      var left = DOCK_M
      var right = Math.max(DOCK_M, v.vw - pw - DOCK_M)
      var top = DOCK_M
      var bottom = Math.max(DOCK_M, v.vh - ph - DOCK_M)
      var midX = Math.max(DOCK_M, Math.round((v.vw - pw) / 2))
      var midY = Math.max(DOCK_M, Math.round((v.vh - ph) / 2))
      var candidates = [
        { x: left, y: top }, { x: right, y: top }, { x: left, y: bottom }, { x: right, y: bottom },
        { x: midX, y: top }, { x: midX, y: bottom }, { x: left, y: midY }, { x: right, y: midY },
      ]
      var best = candidates[0]
      var bestDistance = Infinity
      for (var i = 0; i < candidates.length; i++) {
        var dx = candidates[i].x + pw / 2 - cx
        var dy = candidates[i].y + ph / 2 - cy
        var distance = dx * dx + dy * dy
        if (distance < bestDistance) {
          bestDistance = distance
          best = candidates[i]
        }
      }
      return { x: best.x, y: best.y }
    }

    // ------------------------------------------- run stats & work slip ----

    function emptyStats() {
      return { steps: 0, calls: 0, chars: 0, errors: 0, readFiles: [], changedFiles: [], commands: [], web: 0, searches: 0, other: 0 }
    }

    function formatDurationShort(ms) {
      var total = Math.max(0, Math.floor(ms / 1000))
      return pad2(Math.floor(total / 60)) + ':' + pad2(total % 60)
    }

    function formatDurationLong(t, ms) {
      var total = Math.max(0, Math.floor(ms / 1000))
      if (total < 60) return t('clockSec', { n: total })
      return t('clockMinSec', { m: Math.floor(total / 60), s: pad2(total % 60) })
    }

    function formatChars(n) {
      if (n < 1000) return String(n)
      var k = n / 1000
      return (k >= 100 ? String(Math.round(k)) : k.toFixed(1).replace(/\.0$/, '')) + 'k'
    }

    function formatDay(timestamp, t) {
      var date = new Date(timestamp)
      if (Number.isNaN(date.getTime())) return ''
      return t('dateFmt', { m: date.getMonth() + 1, d: date.getDate(), time: formatTime(timestamp) })
    }

    /** Read a string argument out of a tool-result node's PartialArguments. */
    function argText(args, keys) {
      if (!args || typeof args !== 'object') return ''
      if (typeof args.text === 'function') {
        for (var i = 0; i < keys.length; i++) {
          try {
            if (typeof args.has === 'function' && !args.has(keys[i])) continue
            var value = args.text(keys[i])
            if (typeof value === 'string' && value !== '') return value
          } catch (error) { /* try the next key */ }
        }
      }
      for (var j = 0; j < keys.length; j++) {
        try {
          var raw = args[keys[j]]
          if (typeof raw === 'string' && raw !== '') return raw
        } catch (error) { /* ignore */ }
      }
      return ''
    }

    function rawCallArgs(node) {
      if (!node) return ''
      if (node.call && typeof node.call.argsRaw === 'string' && node.call.argsRaw !== '') return node.call.argsRaw
      if (typeof node.argsRaw === 'string' && node.argsRaw !== '') return node.argsRaw
      return ''
    }

    function jsonArg(raw, keys) {
      if (!raw) return ''
      try {
        var data = JSON.parse(raw)
        if (data && typeof data === 'object') {
          for (var i = 0; i < keys.length; i++) {
            if (typeof data[keys[i]] === 'string' && data[keys[i]] !== '') return data[keys[i]]
          }
        }
      } catch (error) { /* not JSON */ }
      return ''
    }

    /** The raw patch text of an apply_patch call, whichever shape it arrives in. */
    function patchTextFrom(node) {
      var candidates = []
      var raw = rawCallArgs(node)
      if (raw) {
        candidates.push(raw)
        var rawKeys = ['input', 'patch', 'text', 'diff', 'content']
        for (var i = 0; i < rawKeys.length; i++) {
          var fromRaw = jsonArg(raw, [rawKeys[i]])
          if (fromRaw) candidates.push(fromRaw)
        }
      }
      if (node && node.args && typeof node.args.text === 'function') {
        var argKeys = ['input', 'patch', 'text', 'diff']
        for (var j = 0; j < argKeys.length; j++) {
          try {
            var value = node.args.text(argKeys[j])
            if (typeof value === 'string' && value) candidates.push(value)
          } catch (error) { /* ignore */ }
        }
      }
      for (var k = 0; k < candidates.length; k++) {
        if (candidates[k].indexOf('*** ') >= 0 && /^\*\*\* (?:Add|Update|Delete) File: /m.test(candidates[k])) return candidates[k]
      }
      return ''
    }

    function pathsFromPatch(patch) {
      var out = []
      if (!patch) return out
      var lines = patch.split(/\r?\n/)
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i]
        var match = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(line)
        if (match) { out.push(match[1].trim()); continue }
        match = /^\*\*\* Move to: (.+)$/.exec(line)
        if (match) out.push(match[1].trim())
      }
      return out
    }

    function fileBase(path) {
      var text = cleanText(path)
      if (text === '') return ''
      var parts = text.replace(/\\/g, '/').split('/')
      var base = parts[parts.length - 1] || text
      return clipText(base, 32)
    }

    /** Fold one finished tool call into the run's counters. */
    function classifyCall(name, node, stats) {
      var lower = String(name || '').toLowerCase()
      var args = node ? node.args : null
      var push = function (list, value) {
        if (value && list.indexOf(value) < 0 && list.length < 8) list.push(value)
      }
      if (/^(read|read_file|read_many|read_text|view|view_file|open_file)$/.test(lower)) {
        var path = argText(args, ['file_path', 'path', 'file', 'target_file', 'filePath'])
        if (!path) path = jsonArg(rawCallArgs(node), ['file_path', 'path', 'file', 'target_file'])
        push(stats.readFiles, fileBase(path))
        return
      }
      if (lower === 'apply_patch' || lower === 'patch' || /^(write|write_file|edit|edit_file|multi_edit|create_file|replace|notebook_edit)$/.test(lower)) {
        if (lower === 'apply_patch' || lower === 'patch') {
          var paths = pathsFromPatch(patchTextFrom(node))
          if (paths.length) {
            for (var i = 0; i < paths.length; i++) push(stats.changedFiles, fileBase(paths[i]))
            return
          }
        }
        var file = argText(args, ['file_path', 'path', 'file', 'target_file', 'filePath'])
        if (!file) file = jsonArg(rawCallArgs(node), ['file_path', 'path', 'file', 'target_file'])
        push(stats.changedFiles, fileBase(file))
        return
      }
      if (/^(pwsh|bash|shell|sh|exec|run_command|run_shell|terminal|powershell|cmd)$/.test(lower)) {
        var cmd = argText(args, ['command', 'cmd', 'script', 'code'])
        if (!cmd) cmd = jsonArg(rawCallArgs(node), ['command', 'cmd', 'script'])
        var firstLine = cleanText((cmd || '').split(/\r?\n/)[0] || '')
        if (firstLine) push(stats.commands, clipText(firstLine, 44))
        else if (stats.commands.length < 8 && stats.commands.indexOf('') < 0) stats.commands.push('')
        return
      }
      if (/^(web_search|web_fetch|websearch|webfetch|fetch_url|open_url|open_link|browse|browser|read_url|fetch)$/.test(lower)) {
        stats.web++
        return
      }
      if (/^(grep|glob|search|search_context|find|find_files|find_in_files|list_dir|ls|ripgrep)$/.test(lower)) {
        stats.searches++
        return
      }
      stats.other++
    }

    /** Characters of the streaming reply (text blocks only, no tool names). */
    function partialChars(partial) {
      if (!partial || !Array.isArray(partial.blocks)) return 0
      var total = 0
      for (var i = 0; i < partial.blocks.length; i++) {
        var block = partial.blocks[i]
        if (block && block.kind === 'text' && typeof block.text === 'string') total += block.text.length
      }
      return total
    }

    /**
     * Aggregate the tool activity of the current run from the chat snapshot.
     * `baseSeq` is the highest node seq when the run started; only nodes after
     * it belong to this run. `includeLive` adds in-flight tool calls and the
     * streaming reply for the open popover.
     */
    function collectRun(legacy, baseSeq, includeLive) {
      var stats = emptyStats()
      var nodes = legacy && Array.isArray(legacy.nodes) ? legacy.nodes : []
      var steps = {}
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i]
        if (!node || typeof node.seq !== 'number' || node.seq <= baseSeq) continue
        if (node.kind === 'assistant') {
          if (typeof node.step === 'number' && node.step > 0) steps[node.step] = true
          if (Array.isArray(node.blocks)) {
            for (var b = 0; b < node.blocks.length; b++) {
              var block = node.blocks[b]
              if (block && block.kind === 'text' && typeof block.text === 'string') stats.chars += block.text.length
            }
          }
        } else if (node.kind === 'tool-result') {
          stats.calls++
          if (node.isError === true) stats.errors++
          classifyCall(node.name || (node.call && node.call.name), node, stats)
        } else if (node.kind === 'turn-error') {
          stats.errors++
        }
      }
      if (includeLive) {
        var calls = legacy && Array.isArray(legacy.runningCalls) ? legacy.runningCalls : []
        stats.calls += calls.length
        for (var c = 0; c < calls.length; c++) {
          var call = calls[c] || {}
          if (typeof call.step === 'number' && call.step > 0) steps[call.step] = true
        }
        var partial = legacy && legacy.partial ? legacy.partial : null
        if (partial && typeof partial.step === 'number' && partial.step > 0) steps[partial.step] = true
        stats.chars += partialChars(partial)
      }
      stats.steps = Object.keys(steps).length
      return stats
    }

    // ------------------------------------------- chat snapshot compat -----

    /**
     * Chat snapshot shapes differ between DSH releases. Up to 0.3.x the
     * snapshot carried a ready-made `legacy` view (nodes, runningCalls,
     * streaming partial). Starting with 0.4.0-rc.1 `legacy` is gone and the
     * same information lives in the keyed `nodes` store. Normalise both shapes
     * into the small legacy view the work slip reads so one code path serves
     * every supported release.
     *
     * The result is cached per snapshot object: the selector passed to
     * `useChat` must return a stable reference while the snapshot is unchanged.
     */
    var adaptedSnapshots = typeof WeakMap === 'function' ? new WeakMap() : null

    function emptyLegacy() {
      return { nodes: [], runningCalls: [], partial: null }
    }

    function adaptChatSnapshot(snapshot) {
      if (!snapshot || typeof snapshot !== 'object') return null
      if (snapshot.legacy) return snapshot.legacy
      if (adaptedSnapshots && adaptedSnapshots.has(snapshot)) return adaptedSnapshots.get(snapshot)

      // An older/other shape that already exposes the legacy fields directly.
      var store = snapshot.nodes
      if (!store || Array.isArray(store) || typeof store.values !== 'function') {
        var passthrough = null
        if (Array.isArray(snapshot.runningCalls) || snapshot.partial || Array.isArray(snapshot.nodes)) passthrough = snapshot
        if (adaptedSnapshots) adaptedSnapshots.set(snapshot, passthrough)
        return passthrough
      }

      var legacy = emptyLegacy()
      var rawNodes = []
      try {
        rawNodes = Array.from(store.values())
      } catch (error) {
        rawNodes = []
      }
      var partialSeq = -1
      for (var i = 0; i < rawNodes.length; i++) {
        var raw = rawNodes[i]
        if (!raw || typeof raw !== 'object') continue
        var kind = raw.kind
        var data = raw.data
        var visible = raw.visibility !== 'hidden'
        var anchorSeq = typeof raw.anchorSeq === 'number' ? raw.anchorSeq : (data && typeof data.seq === 'number' ? data.seq : 0)
        if (kind === 'assistant-step') {
          if (!data) continue
          if (data.status === 'running') {
            // Only the streaming step that is actually on screen contributes.
            if (visible && anchorSeq >= partialSeq && Array.isArray(data.blocks)) {
              partialSeq = anchorSeq
              legacy.partial = { turn: data.turn, step: data.step, blocks: data.blocks }
            }
            continue
          }
          // Settled and interrupted steps both render their durable final node.
          if (data.finalNode) legacy.nodes.push(data.finalNode)
          continue
        }
        if (!visible) continue
        if (kind === 'tool-call' && data && data.root && typeof data.root === 'object') {
          var root = data.root
          // A settled root is a ToolResultNode (`kind` present); a running
          // root is a Preparing/Started call head without `kind`.
          if ('kind' in root) legacy.nodes.push(root)
          else legacy.runningCalls.push(root)
          continue
        }
        if (kind === 'turn-error' && data) {
          legacy.nodes.push({
            kind: 'turn-error',
            seq: typeof data.seq === 'number' ? data.seq : anchorSeq,
            time: data.time,
            turn: data.turn,
            step: data.step,
            message: data.message,
            code: data.code,
          })
          continue
        }
        // turn-tail, system-prompt, model-retry, user and the remaining rows
        // do not affect the work slip counters.
      }
      legacy.nodes.sort(function (a, b) {
        return (a && typeof a.seq === 'number' ? a.seq : 0) - (b && typeof b.seq === 'number' ? b.seq : 0)
      })
      if (adaptedSnapshots) adaptedSnapshots.set(snapshot, legacy)
      return legacy
    }

    function buildReceipt(sessionId, startedAt, endedAt, stats) {
      return {
        v: 1,
        sessionId: sessionId,
        startedAt: startedAt,
        endedAt: endedAt,
        durationMs: Math.max(0, endedAt - startedAt),
        steps: stats.steps,
        calls: stats.calls,
        chars: stats.chars,
        errors: stats.errors,
        readFiles: stats.readFiles.slice(0, 8),
        changedFiles: stats.changedFiles.slice(0, 8),
        commands: stats.commands.slice(0, 8),
        web: stats.web,
        searches: stats.searches,
        other: stats.other,
        appendedAt: 0,
        appendedText: '',
        beforeText: '',
      }
    }

    function hasReceiptContent(receipt) {
      if (!receipt) return false
      return !!(
        receipt.steps > 0 || receipt.calls > 0 || receipt.chars > 0 ||
        receipt.errors > 0 || receipt.readFiles.length || receipt.changedFiles.length ||
        receipt.commands.length || receipt.web > 0 || receipt.searches > 0 || receipt.other > 0
      )
    }

    // ------------------------------------------------ receipt storage ------

    var RECEIPT_PREFIX = STORAGE_PREFIX + 'receipt.'
    var receiptListeners = {}

    function receiptKey(sessionId) {
      return RECEIPT_PREFIX + sessionId
    }

    function normalizeShortList(value, max) {
      if (!Array.isArray(value)) return []
      var out = []
      for (var i = 0; i < value.length && out.length < (max || 8); i++) {
        if (typeof value[i] !== 'string') continue
        var text = cleanText(value[i])
        if (text === '') continue
        out.push(text.slice(0, 48))
      }
      return out
    }

    function cloneReceipt(receipt) {
      return {
        v: 1,
        sessionId: receipt.sessionId,
        startedAt: receipt.startedAt,
        endedAt: receipt.endedAt,
        durationMs: receipt.durationMs,
        steps: receipt.steps,
        calls: receipt.calls,
        chars: receipt.chars,
        errors: receipt.errors,
        readFiles: receipt.readFiles.slice(),
        changedFiles: receipt.changedFiles.slice(),
        commands: receipt.commands.slice(),
        web: receipt.web,
        searches: receipt.searches,
        other: receipt.other,
        appendedAt: receipt.appendedAt || 0,
        appendedText: receipt.appendedText || '',
        beforeText: receipt.beforeText || '',
      }
    }

    function normalizeReceipt(value) {
      if (!value || typeof value !== 'object') return null
      var num = function (v) { return typeof v === 'number' && isFinite(v) && v > 0 ? Math.floor(v) : 0 }
      var receipt = {
        v: 1,
        sessionId: typeof value.sessionId === 'string' ? value.sessionId : '',
        startedAt: num(value.startedAt),
        endedAt: num(value.endedAt),
        durationMs: num(value.durationMs),
        steps: num(value.steps),
        calls: num(value.calls),
        chars: num(value.chars),
        errors: num(value.errors),
        readFiles: normalizeShortList(value.readFiles, 8),
        changedFiles: normalizeShortList(value.changedFiles, 8),
        commands: normalizeShortList(value.commands, 8),
        web: num(value.web),
        searches: num(value.searches),
        other: num(value.other),
        appendedAt: num(value.appendedAt),
        appendedText: typeof value.appendedText === 'string' ? value.appendedText : '',
        beforeText: typeof value.beforeText === 'string' ? value.beforeText : '',
      }
      if (!hasReceiptContent(receipt) && receipt.appendedAt === 0) return null
      return receipt
    }

    function readReceipt(sessionId) {
      try {
        var raw = window.localStorage.getItem(receiptKey(sessionId))
        if (raw === null || raw === '') return null
        return normalizeReceipt(JSON.parse(raw))
      } catch (error) {
        return null
      }
    }

    function writeReceipt(sessionId, receipt) {
      try {
        if (!receipt) window.localStorage.removeItem(receiptKey(sessionId))
        else window.localStorage.setItem(receiptKey(sessionId), JSON.stringify(receipt))
        return true
      } catch (error) {
        return false
      }
    }

    function clearReceiptStorage(sessionId) {
      try { window.localStorage.removeItem(receiptKey(sessionId)) } catch (error) { /* ignore */ }
    }

    function emitReceipt(sessionId, receipt) {
      var list = receiptListeners[sessionId]
      if (!list || !list.length) return
      var copy = list.slice()
      for (var i = 0; i < copy.length; i++) {
        try { copy[i](receipt ? cloneReceipt(receipt) : null) } catch (error) { /* one listener must not break others */ }
      }
    }

    function subscribeReceipt(sessionId, listener) {
      if (!receiptListeners[sessionId]) receiptListeners[sessionId] = []
      receiptListeners[sessionId].push(listener)
      return function () {
        var list = receiptListeners[sessionId]
        if (!list) return
        var index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
        if (!list.length) delete receiptListeners[sessionId]
      }
    }

    /** The "work log" block appended to the note by 记到便签. */
    function receiptLogBlock(receipt, t) {
      var lines = [t('receiptLogHead', { date: formatDay(receipt.endedAt || receipt.startedAt, t) })]
      var head = [t('receiptTimePart', { time: formatDurationLong(t, receipt.durationMs) })]
      if (receipt.steps > 0) head.push(t(receipt.steps === 1 ? 'receiptStepsOne' : 'receiptStepsMany', { n: receipt.steps }))
      if (receipt.calls > 0) head.push(t(receipt.calls === 1 ? 'receiptCallsOne' : 'receiptCallsMany', { n: receipt.calls }))
      if (receipt.chars > 0) head.push(t(receipt.chars === 1 ? 'receiptCharsOne' : 'receiptCharsMany', { n: receipt.chars }))
      lines.push(head.join(t('dotSep')))
      if (receipt.readFiles.length) lines.push(t('receiptRead', { n: receipt.readFiles.length }) + t('listColon') + receipt.readFiles.join(t('listSep')))
      if (receipt.changedFiles.length) lines.push(t('receiptChanged', { n: receipt.changedFiles.length }) + t('listColon') + receipt.changedFiles.join(t('listSep')))
      var tail = []
      if (receipt.commands.length) tail.push(t('receiptCommands', { n: receipt.commands.length }))
      if (receipt.web > 0) tail.push(t('receiptWeb', { n: receipt.web }))
      if (receipt.searches > 0) tail.push(t('receiptSearches', { n: receipt.searches }))
      if (receipt.other > 0) tail.push(t('receiptOther', { n: receipt.other }))
      if (receipt.errors > 0) tail.push(t('receiptErrors', { n: receipt.errors }))
      if (tail.length) lines.push(tail.join(t('dotSep')))
      if (receipt.calls === 0 && receipt.steps === 0 && receipt.chars === 0) lines.push(t('receiptQuiet'))
      return lines.join('\n')
    }

    // ---- handoff note -------------------------------------------------------

    var HANDOFF_KEY = STORAGE_PREFIX + 'last-handoff'
    var HANDOFF_MAX = 20000
    var HANDOFF_NOTE_MAX = 6000
    // A quick handoff is a snapshot, not durable truth. After this window the
    // UI requires an explicit acknowledgement before copying or inserting it.
    var HANDOFF_TTL_MS = 24 * 60 * 60 * 1000
    var HANDOFF_TTL_OPTIONS = [HANDOFF_TTL_MS, 72 * 60 * 60 * 1000, 7 * 24 * 60 * 60 * 1000]
    var HANDOFF_MAX_LIFETIME_MS = 366 * 24 * 60 * 60 * 1000
    var HANDOFF_CLOCK_SKEW_MS = 5 * 60 * 1000
    // The host owns the one carry-over slot. HANDOFF_KEY above is read only
    // for an explicit legacy import; this cache mirrors confirmed host replies.
    var HANDOFF_ROUTE_PATH = '/dsh-shiftnote/handoff'
    var HANDOFF_CACHE_KEY = STORAGE_PREFIX + 'host-handoff.v1'
    var HANDOFF_CACHE_SCHEMA = 1
    var HANDOFF_ID_RE = /^[A-Za-z0-9_-]{16,80}$/
    var HANDOFF_STATUS_STATES = ['active', 'expired', 'clock', 'legacy', 'no-workspace', 'workspace-mismatch', 'workspace-unknown', 'empty']
    var HANDOFF_DELIVERY_STATES = [
      'eligible', 'will-recover', 'delivered', 'hidden', 'not-fresh', 'source-session', 'ineligible-session', 'session-unavailable',
      'state-unavailable', 'empty', 'expired', 'clock', 'legacy', 'no-workspace', 'workspace-mismatch', 'workspace-unknown',
    ]
    var HANDOFF_WORKSPACE_STATES = ['same', 'different', 'unknown']

    /** True when a work slip actually says something about the run. */
    function receiptHasContent(receipt) {
      if (!receipt || typeof receipt !== 'object') return false
      if (receipt.calls > 0 || receipt.steps > 0 || receipt.chars > 0 || receipt.errors > 0) return true
      return false
    }

    /** Trim the note for the handoff but keep its line breaks and paragraphs. */
    function clipNote(value, max) {
      var s = String(value === null || value === undefined ? '' : value).replace(/\r\n?/g, '\n').trim()
      if (s.length <= max) return s
      return s.slice(0, max - 1).replace(/\s+$/, '') + '…'
    }

    /**
     * A cheap change detector for the human-authored source and the displayed
     * run counters. It is not a security signature; it only decides whether a
     * saved handoff should be shown as potentially stale.
     */
    function handoffStamp(text, todos, receipt) {
      var list = Array.isArray(todos) ? todos : []
      var r = receiptHasContent(receipt) ? receipt : null
      var payload = JSON.stringify([
        String(text === null || text === undefined ? '' : text).replace(/\r\n?/g, '\n').trim(),
        list.map(function (item) {
          return [
            String(item && item.id !== undefined ? item.id : ''),
            String(item && item.text !== undefined ? item.text : '').trim(),
            !!(item && item.done),
          ]
        }),
        r ? [
          r.endedAt || r.startedAt || 0, r.durationMs || 0, r.steps || 0, r.calls || 0,
          r.chars || 0, r.readFiles || [], r.changedFiles || [], (r.commands || []).length,
          r.web || 0, r.searches || 0, r.other || 0, r.errors || 0,
        ] : null,
      ])
      var fnv = function (seed) {
        var hash = seed >>> 0
        for (var i = 0; i < payload.length; i++) {
          hash ^= payload.charCodeAt(i)
          hash = Math.imul(hash, 16777619)
        }
        return ('0000000' + (hash >>> 0).toString(16)).slice(-8)
      }
      return 'sn1:' + payload.length + ':' + fnv(2166136261) + fnv(2246822507)
    }

    // ---- hand-written priorities: template, recovery copies and live tabs ---
    // These stores are deliberately separate from the note. A damaged optional
    // feature must never make the main editor unreadable or overwrite its data.

    var HANDOFF_TEMPLATE_KEY = STORAGE_PREFIX + 'handoff-template'
    var HANDOFF_TEMPLATE_MAX = 6000
    var DEFAULT_HANDOFF_TEMPLATE = '{{title}}\n\n{{guard}}\n\n{{todos}}\n\n{{receipt}}\n\n{{note}}'
    var HANDOFF_TEMPLATE_TOKENS = ['title', 'guard', 'todos', 'receipt', 'note']
    var BACKUP_PREFIX = STORAGE_PREFIX + 'backups.'
    var BACKUP_LIMIT = 5
    var BACKUP_AUTO_MS = 30 * 1000

    function normalizeHandoffTemplate(value) {
      return String(value === null || value === undefined ? '' : value).replace(/\r\n?/g, '\n').trim()
    }

    /**
     * Custom layouts keep their order and wording, but the handover rule is
     * appended by the renderer and cannot be removed from the editor.
     */
    function validateHandoffTemplate(value) {
      var normalized = normalizeHandoffTemplate(value)
      if (normalized === '') return { ok: false, reason: 'empty', normalized: normalized }
      if (normalized.length > HANDOFF_TEMPLATE_MAX) return { ok: false, reason: 'long', normalized: normalized }
      var unknown = []
      var content = false
      normalized.replace(/\{\{([^{}]+)\}\}/g, function (match, name) {
        if (HANDOFF_TEMPLATE_TOKENS.indexOf(name) < 0) {
          if (unknown.indexOf(name) < 0) unknown.push(name)
        } else if (name === 'todos' || name === 'receipt' || name === 'note') {
          content = true
        }
        return match
      })
      if (unknown.length > 0) return { ok: false, reason: 'unknown', normalized: normalized, unknown: unknown }
      if (!content) return { ok: false, reason: 'no-content', normalized: normalized }
      return { ok: true, normalized: normalized }
    }

    /** null means the built-in layout; a bad or absent value fails back to it. */
    function readHandoffTemplate() {
      try {
        var raw = window.localStorage.getItem(HANDOFF_TEMPLATE_KEY)
        if (raw === null) return null
        var check = validateHandoffTemplate(raw)
        if (!check.ok || check.normalized === DEFAULT_HANDOFF_TEMPLATE) return null
        return check.normalized
      } catch (error) {
        return null
      }
    }

    function saveHandoffTemplate(value) {
      var check = validateHandoffTemplate(value)
      if (!check.ok) return check
      try {
        if (check.normalized === DEFAULT_HANDOFF_TEMPLATE) window.localStorage.removeItem(HANDOFF_TEMPLATE_KEY)
        else window.localStorage.setItem(HANDOFF_TEMPLATE_KEY, check.normalized)
        return { ok: true, normalized: check.normalized, custom: check.normalized === DEFAULT_HANDOFF_TEMPLATE ? null : check.normalized }
      } catch (error) {
        return { ok: false, reason: 'storage', normalized: check.normalized }
      }
    }

    function resetHandoffTemplate() {
      try {
        window.localStorage.removeItem(HANDOFF_TEMPLATE_KEY)
        return true
      } catch (error) {
        return false
      }
    }

    function backupKey(sessionId) {
      return BACKUP_PREFIX + sessionId
    }

    function backupSignature(text, todos) {
      var payload = JSON.stringify([
        String(text === null || text === undefined ? '' : text).replace(/\r\n?/g, '\n').trim(),
        (Array.isArray(todos) ? todos : []).map(function (item) { return [cleanText(item && item.text), !!(item && item.done)] }),
      ])
      var a = 2166136261
      var b = 2246822507
      for (var i = 0; i < payload.length; i++) {
        a ^= payload.charCodeAt(i); a = Math.imul(a, 16777619)
        b ^= payload.charCodeAt(i); b = Math.imul(b, 2246822507)
      }
      return ('0000000' + (a >>> 0).toString(16)).slice(-8) + ('0000000' + (b >>> 0).toString(16)).slice(-8)
    }

    function readBackups(sessionId) {
      try {
        var data = JSON.parse(window.localStorage.getItem(backupKey(sessionId)) || '[]')
        if (!Array.isArray(data)) return []
        var out = []
        for (var i = 0; i < data.length && out.length < BACKUP_LIMIT; i++) {
          var item = data[i]
          if (!item || typeof item !== 'object' || typeof item.text !== 'string') continue
          var savedAt = Number(item.savedAt) || 0
          if (savedAt <= 0) continue
          out.push({
            id: typeof item.id === 'string' ? item.id.slice(0, 80) : 'backup-' + savedAt,
            savedAt: savedAt,
            reason: typeof item.reason === 'string' ? item.reason.slice(0, 24) : 'auto',
            signature: typeof item.signature === 'string' ? item.signature.slice(0, 32) : backupSignature(item.text, item.todos),
            text: item.text,
            todos: normalizeTodos(item.todos),
          })
        }
        return out
      } catch (error) {
        return []
      }
    }

    function writeBackups(sessionId, list) {
      var candidate = Array.isArray(list) ? list.slice(0, BACKUP_LIMIT) : []
      while (candidate.length > 0) {
        try {
          window.localStorage.setItem(backupKey(sessionId), JSON.stringify(candidate))
          return candidate
        } catch (error) {
          // A large note can hit the browser quota. Give up the oldest copy
          // first and never delete the pre-existing store on failure.
          candidate = candidate.slice(0, -1)
        }
      }
      return null
    }

    /**
     * Save one recoverable, content-addressed copy. Auto copies are taken at
     * most once per window; identical content is never stored twice.
     */
    function addBackup(sessionId, text, todos, reason, now) {
      var normalizedText = String(text === null || text === undefined ? '' : text).replace(/\r\n?/g, '\n')
      var list = normalizeTodos(todos)
      var existing = readBackups(sessionId)
      if (normalizedText.trim() === '' && list.length === 0) return { added: false, empty: true, backups: existing }
      var signature = backupSignature(normalizedText, list)
      if (existing.some(function (item) { return item.signature === signature })) {
        return { added: false, duplicate: true, backups: existing }
      }
      var at = Number.isFinite(Number(now)) && Number(now) > 0 ? Number(now) : Date.now()
      if (reason === 'auto' && existing.length > 0 && at - existing[0].savedAt < BACKUP_AUTO_MS && at >= existing[0].savedAt) {
        return { added: false, throttled: true, backups: existing }
      }
      var entry = {
        id: 'b' + at.toString(36) + '-' + signature.slice(0, 8),
        savedAt: at,
        reason: reason || 'auto',
        signature: signature,
        text: normalizedText,
        todos: list,
      }
      var written = writeBackups(sessionId, [entry].concat(existing).slice(0, BACKUP_LIMIT))
      if (!written) return { added: false, error: true, backups: existing }
      return { added: true, entry: entry, backups: written }
    }

    function todoTextKey(value) {
      return cleanText(value).toLocaleLowerCase()
    }

    function todoHasDuplicate(list, value, exceptId) {
      var key = todoTextKey(value)
      if (key === '') return false
      return (Array.isArray(list) ? list : []).some(function (item) {
        return item && item.id !== exceptId && todoTextKey(item.text) === key
      })
    }

    /**
     * Decide whether a saved handoff is fresh enough to reuse without an extra
     * acknowledgement. Source changes win over the TTL; unknown metadata fails
     * closed as stale. This is a UI guard, not proof that its claims are true.
     */
    function evaluateHandoff(saved, sourceEntry, sourceReceipt, now, sourceAvailable) {
      var at = Number.isFinite(Number(now)) ? Number(now) : Date.now()
      var savedAt = saved ? Number(saved.savedAt) || 0 : 0
      var ttlMs = saved && HANDOFF_TTL_OPTIONS.indexOf(saved.ttlMs) >= 0 ? saved.ttlMs : HANDOFF_TTL_MS
      var renewedAt = saved && Number.isSafeInteger(saved.renewedAt) && saved.renewedAt > 0 ? saved.renewedAt : null
      var anchorAt = renewedAt !== null ? renewedAt : savedAt
      var ageMs = anchorAt > 0 ? Math.max(0, at - anchorAt) : 0
      var reasons = []
      if (anchorAt <= 0 || at - anchorAt < -HANDOFF_CLOCK_SKEW_MS) {
        reasons.push('unknown')
      } else if (at - anchorAt >= ttlMs) {
        reasons.push('expired')
      }
      var validStamp = !!saved && typeof saved.stamp === 'string' && /^sn1:\d+:[0-9a-f]{16}$/.test(saved.stamp)
      if (!validStamp) reasons.push('unknown')
      else if (sourceAvailable === false) reasons.push('unavailable')
      else {
        var expected = handoffStamp(
          sourceEntry && sourceEntry.text,
          sourceEntry && sourceEntry.todos,
          sourceReceipt,
        )
        if (saved.stamp !== expected) reasons.push('changed')
      }
      return { stale: reasons.length > 0, reasons: reasons, ageMs: ageMs, savedAt: savedAt, ttlMs: ttlMs, renewedAt: renewedAt, anchorAt: anchorAt }
    }

    function formatAge(ageMs, t) {
      var ms = Math.max(0, Number(ageMs) || 0)
      if (ms < 60000) return t('handoffAgeNow')
      if (ms < 3600000) return t('handoffAgeMin', { n: Math.floor(ms / 60000) })
      if (ms < 86400000) return t('handoffAgeHour', { n: Math.floor(ms / 3600000) })
      return t('handoffAgeDay', { n: Math.floor(ms / 86400000) })
    }

    function handoffTtlLabel(ms, t) {
      if (ms === HANDOFF_TTL_OPTIONS[2]) return t('handoffTtl168')
      if (ms === HANDOFF_TTL_OPTIONS[1]) return t('handoffTtl72')
      return t('handoffTtl24')
    }

    function formatRemaining(ms, t) {
      var left = Math.max(0, Number(ms) || 0)
      if (left < 60000) return t('handoffLeftNow')
      if (left < 3600000) return t('handoffLeftMin', { n: Math.floor(left / 60000) })
      if (left < 86400000) return t('handoffLeftHour', { n: Math.floor(left / 3600000) })
      return t('handoffLeftDay', { n: Math.floor(left / 86400000) })
    }

    function handoffHostStatusText(status, t) {
      if (!status) return ''
      if (status.state === 'active') return t('handoffStatusActive', { remaining: formatRemaining(status.remainingMs, t) })
      if (status.state === 'expired') return t('handoffStatusExpired')
      if (status.state === 'clock') return t('handoffStatusClock')
      if (status.state === 'legacy') return t('handoffStatusLegacy')
      if (status.state === 'no-workspace') return t('handoffStatusNoWorkspace')
      if (status.state === 'workspace-mismatch') return t('handoffStatusWorkspaceMismatch')
      if (status.state === 'workspace-unknown') return t('handoffStatusWorkspaceUnknown')
      return ''
    }

    function handoffDeliveryText(delivery, t) {
      if (!delivery) return ''
      var keys = {
        'eligible': 'handoffDeliveryEligible', 'will-recover': 'handoffDeliveryWillRecover',
        'delivered': 'handoffDeliveryDelivered', 'hidden': 'handoffDeliveryHidden',
        'not-fresh': 'handoffDeliveryNotFresh', 'source-session': 'handoffDeliverySourceSession',
        'ineligible-session': 'handoffDeliveryIneligibleSession', 'session-unavailable': 'handoffDeliverySessionUnavailable',
        'state-unavailable': 'handoffDeliveryStateUnavailable',
        'empty': 'handoffDeliveryEmpty', 'expired': 'handoffDeliveryExpired', 'clock': 'handoffDeliveryClock',
        'legacy': 'handoffDeliveryLegacy', 'no-workspace': 'handoffDeliveryNoWorkspace',
        'workspace-mismatch': 'handoffDeliveryWorkspaceMismatch', 'workspace-unknown': 'handoffDeliveryWorkspaceUnknown',
      }
      var key = keys[delivery.state]
      return key ? t('handoffDeliveryLine', { text: t(key) }) : ''
    }

    function handoffWorkspaceText(delivery, t) {
      if (!delivery) return ''
      var keys = { same: 'handoffWorkspaceSame', different: 'handoffWorkspaceDifferent', unknown: 'handoffWorkspaceUnknown' }
      var key = keys[delivery.workspace]
      return key ? t('handoffWorkspaceLine', { text: t(key) }) : ''
    }

    function handoffHealthText(health, t) {
      if (!health) return ''
      var age = formatAge(health.ageMs, t)
      if (!health.stale) return t('handoffFresh', { age: age })
      var reasons = health.reasons.map(function (reason) {
        if (reason === 'changed') return t('handoffReasonChanged')
        if (reason === 'expired') return t('handoffReasonExpired', { hours: Math.round((health.ttlMs || HANDOFF_TTL_MS) / 3600000) })
        if (reason === 'unavailable') return t('handoffReasonUnavailable')
        return t('handoffReasonUnknown')
      })
      return t('handoffStaleStatus', { reason: reasons.join(t('listSep')), age: age })
    }

    /**
     * One plain-text handoff: open to-dos, the latest run trace and the note.
     * The text labels each part's evidence boundary; it never claims that a
     * ticked item or a tool count is an acceptance result.
     */
    function buildHandoff(text, todos, receipt, t, generatedAt, customTemplate) {
      var when = Number.isFinite(Number(generatedAt)) && Number(generatedAt) > 0 ? Number(generatedAt) : Date.now()
      var templateCheck = customTemplate === null || customTemplate === undefined
        ? { ok: false }
        : validateHandoffTemplate(customTemplate)
      if (templateCheck.ok) {
        var title = t('handoffHeading', { time: formatDay(when, t) })
        var guard = t('handoffIntro')
        var listForTemplate = Array.isArray(todos) ? todos : []
        var pendingForTemplate = []
        var doneForTemplate = 0
        for (var ti = 0; ti < listForTemplate.length; ti++) {
          if (listForTemplate[ti].done) doneForTemplate++
          else pendingForTemplate.push(listForTemplate[ti])
        }
        var todoBlock = ''
        if (listForTemplate.length > 0) {
          var todoLines = ['## ' + t('handoffTodoHead'), '']
          if (pendingForTemplate.length > 0) {
            for (var tj = 0; tj < pendingForTemplate.length; tj++) todoLines.push(String(tj + 1) + '. ' + pendingForTemplate[tj].text)
            if (doneForTemplate > 0) todoLines.push(t('handoffTodoDone', { done: doneForTemplate, total: listForTemplate.length }))
          } else {
            todoLines.push(t('handoffTodoAllDone', { total: listForTemplate.length }))
          }
          todoBlock = todoLines.join('\n')
        }
        var receiptBlock = receiptHasContent(receipt)
          ? '## ' + t('handoffReceiptHead') + '\n\n' + receiptLogBlock(receipt, t)
          : ''
        var bodyForTemplate = String(text === null || text === undefined ? '' : text).replace(/\r\n?/g, '\n').trim()
        if (receipt && receipt.appendedAt && receipt.appendedText) {
          var atForTemplate = bodyForTemplate.lastIndexOf(receipt.appendedText)
          if (atForTemplate >= 0) bodyForTemplate = (bodyForTemplate.slice(0, atForTemplate) + bodyForTemplate.slice(atForTemplate + receipt.appendedText.length)).replace(/^\s+/, '').replace(/\s+$/, '')
        }
        var noteBlock = bodyForTemplate !== '' ? '## ' + t('handoffNoteHead') + '\n\n' + clipNote(bodyForTemplate, HANDOFF_NOTE_MAX) : ''
        var parts = { title: title, guard: guard, todos: todoBlock, receipt: receiptBlock, note: noteBlock }
        var rendered = templateCheck.normalized.replace(/\{\{(title|guard|todos|receipt|note)\}\}/g, function (match, name) {
          return parts[name] || ''
        })
        rendered = rendered.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
        return (rendered ? rendered + '\n\n' : '') + '---\n' + t('handoffOutro')
      }
      var lines = [t('handoffHeading', { time: formatDay(when, t) }), '', t('handoffIntro'), '']
      var list = Array.isArray(todos) ? todos : []
      var pending = []
      var doneCount = 0
      for (var i = 0; i < list.length; i++) {
        if (list[i].done) doneCount++
        else pending.push(list[i])
      }
      if (list.length > 0) {
        lines.push('## ' + t('handoffTodoHead'))
        lines.push('')
        if (pending.length > 0) {
          for (var j = 0; j < pending.length; j++) lines.push(String(j + 1) + '. ' + pending[j].text)
          if (doneCount > 0) lines.push(t('handoffTodoDone', { done: doneCount, total: list.length }))
        } else {
          lines.push(t('handoffTodoAllDone', { total: list.length }))
        }
        lines.push('')
      }
      if (receiptHasContent(receipt)) {
        lines.push('## ' + t('handoffReceiptHead'))
        lines.push('')
        lines.push(receiptLogBlock(receipt, t))
        lines.push('')
      }
      var body = String(text === null || text === undefined ? '' : text).replace(/\r\n?/g, '\n').trim()
      // If the slip was already logged into the note, it is shown above — do
      // not repeat it in the note section.
      if (receipt && receipt.appendedAt && receipt.appendedText) {
        var at = body.lastIndexOf(receipt.appendedText)
        if (at >= 0) body = (body.slice(0, at) + body.slice(at + receipt.appendedText.length)).replace(/^\s+/, '').replace(/\s+$/, '')
      }
      if (body !== '') {
        lines.push('## ' + t('handoffNoteHead'))
        lines.push('')
        lines.push(clipNote(body, HANDOFF_NOTE_MAX))
        lines.push('')
      }
      lines.push('---')
      lines.push(t('handoffOutro'))
      return lines.join('\n')
    }

    /** The last explicitly saved handoff (one carry-over slot, never auto-sent). */
    function readLastHandoff() {
      try {
        var raw = window.localStorage.getItem(HANDOFF_KEY)
        if (raw === null || raw === '') return null
        var data = JSON.parse(raw)
        if (!data || typeof data.text !== 'string' || data.text.trim() === '') return null
        return {
          text: data.text.slice(0, HANDOFF_MAX),
          fromSessionId: typeof data.fromSessionId === 'string' ? data.fromSessionId : '',
          savedAt: Number(data.savedAt) || 0,
          generatedAt: Number(data.generatedAt) || 0,
          stamp: typeof data.stamp === 'string' ? data.stamp.slice(0, 128) : '',
        }
      } catch (error) {
        return null
      }
    }

    function saveLastHandoff(value) {
      try {
        var text = String(value && value.text || '').slice(0, HANDOFF_MAX)
        if (text.trim() === '') return null
        var saved = {
          text: text,
          fromSessionId: value && typeof value.fromSessionId === 'string' ? value.fromSessionId : '',
          savedAt: Number(value && value.savedAt) || Date.now(),
          generatedAt: Number(value && value.generatedAt) || Number(value && value.savedAt) || Date.now(),
          stamp: value && typeof value.stamp === 'string' ? value.stamp.slice(0, 128) : '',
        }
        window.localStorage.setItem(HANDOFF_KEY, JSON.stringify(saved))
        return saved
      } catch (error) {
        return null
      }
    }

    function clearLastHandoff() {
      try { window.localStorage.removeItem(HANDOFF_KEY) } catch (error) { /* storage unavailable */ }
    }

    function handoffSourceAvailable(sessionId) {
      try {
        return window.localStorage.getItem(storageKey(sessionId)) !== null ||
          window.localStorage.getItem(receiptKey(sessionId)) !== null
      } catch (error) {
        return false
      }
    }

    /**
     * The browser copy is a mirror, never a source of truth. These helpers only
     * validate wire data and maintain that mirror; Note always asks the host
     * first and shows "unavailable" rather than falling back to this cache.
     */
    function normalizeHostSnapshot(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null
      var keys = Object.keys(value)
      var baseKeys = ['id', 'text', 'fromSessionId', 'savedAt', 'generatedAt', 'stamp']
      var legacy = keys.length === 6
      var current = keys.length === 8 || keys.length === 9
      for (var bi = 0; bi < baseKeys.length; bi++) {
        if (!value.hasOwnProperty(baseKeys[bi])) { legacy = false; current = false; break }
      }
      if (current && (!value.hasOwnProperty('ttlMs') || !value.hasOwnProperty('renewedAt'))) current = false
      var extended = current && keys.length === 9
      if (extended && !value.hasOwnProperty('expiresAt')) current = false
      if (!legacy && !current) return null
      if (typeof value.id !== 'string' || !HANDOFF_ID_RE.test(value.id)) return null
      if (typeof value.text !== 'string' || value.text.length === 0 || value.text.length > HANDOFF_MAX) return null
      if (typeof value.fromSessionId !== 'string' || value.fromSessionId.length > 200) return null
      if (!Number.isSafeInteger(value.savedAt) || value.savedAt <= 0) return null
      if (!Number.isSafeInteger(value.generatedAt) || value.generatedAt <= 0) return null
      if (typeof value.stamp !== 'string' || value.stamp.length === 0 || value.stamp.length > 128) return null
      var ttlMs = HANDOFF_TTL_MS
      var renewedAt = null
      var expiresAt = value.savedAt + ttlMs
      if (current) {
        if (HANDOFF_TTL_OPTIONS.indexOf(value.ttlMs) < 0) return null
        if (value.renewedAt !== null && (!Number.isSafeInteger(value.renewedAt) || value.renewedAt <= 0)) return null
        ttlMs = value.ttlMs
        renewedAt = value.renewedAt
        var anchorAt = renewedAt === null ? value.savedAt : renewedAt
        if (extended) {
          if (!Number.isSafeInteger(value.expiresAt) || value.expiresAt <= anchorAt) return null
          if (value.expiresAt - anchorAt > HANDOFF_MAX_LIFETIME_MS) return null
          expiresAt = value.expiresAt
        } else {
          expiresAt = anchorAt + ttlMs
        }
      }
      return {
        id: value.id,
        text: value.text,
        fromSessionId: value.fromSessionId,
        savedAt: value.savedAt,
        generatedAt: value.generatedAt,
        stamp: value.stamp,
        ttlMs: ttlMs,
        renewedAt: renewedAt,
        expiresAt: expiresAt,
      }
    }

    function normalizeHostStatus(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null
      if (HANDOFF_STATUS_STATES.indexOf(value.state) < 0 || typeof value.autoResume !== 'boolean') return null
      if (!Number.isSafeInteger(value.ttlMs) || value.ttlMs < 0) return null
      if (!Number.isSafeInteger(value.savedAt) || value.savedAt < 0) return null
      if (value.renewedAt !== null && (!Number.isSafeInteger(value.renewedAt) || value.renewedAt <= 0)) return null
      if (!Number.isSafeInteger(value.expiresAt) || value.expiresAt < 0) return null
      if (!Number.isSafeInteger(value.remainingMs)) return null
      var delivery = null
      if (value.delivery !== undefined && value.delivery !== null) {
        if (typeof value.delivery !== 'object' || Array.isArray(value.delivery)) return null
        if (HANDOFF_DELIVERY_STATES.indexOf(value.delivery.state) < 0) return null
        if (value.delivery.reason !== value.delivery.state) return null
        if (typeof value.delivery.autoResume !== 'boolean' || value.delivery.autoResume !== value.autoResume) return null
        if (HANDOFF_WORKSPACE_STATES.indexOf(value.delivery.workspace) < 0) return null
        delivery = {
          state: value.delivery.state, autoResume: value.delivery.autoResume,
          reason: value.delivery.reason, workspace: value.delivery.workspace,
        }
      }
      return {
        state: value.state,
        autoResume: value.autoResume,
        ttlMs: value.ttlMs,
        savedAt: value.savedAt,
        renewedAt: value.renewedAt,
        expiresAt: value.expiresAt,
        remainingMs: value.remainingMs,
        delivery: delivery,
      }
    }

    function newHandoffId(now) {
      var random = ''
      try {
        if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') random = crypto.randomUUID()
        else if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
          var bytes = new Uint8Array(16)
          crypto.getRandomValues(bytes)
          for (var bi = 0; bi < bytes.length; bi++) random += ('0' + bytes[bi].toString(16)).slice(-2)
        }
      } catch (error) { random = '' }
      if (random === '') {
        random = (Number(now) || Date.now()).toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
      }
      var id = 'h' + random.replace(/[^A-Za-z0-9_-]/g, '')
      while (id.length < 24) id += Math.random().toString(36).slice(2)
      return id.slice(0, 40)
    }

    function readHandoffCache() {
      try {
        var raw = window.localStorage.getItem(HANDOFF_CACHE_KEY)
        if (raw === null || raw === '') return null
        var data = JSON.parse(raw)
        if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== 3 ||
            data.schema !== HANDOFF_CACHE_SCHEMA || !Number.isSafeInteger(data.revision) || data.revision < 0) return null
        if (data.snapshot === null) return { revision: data.revision, snapshot: null }
        var snapshot = normalizeHostSnapshot(data.snapshot)
        if (!snapshot || data.revision === 0) return null
        return { revision: data.revision, snapshot: snapshot }
      } catch (error) {
        return null
      }
    }

    function writeHandoffCache(revision, snapshot) {
      try {
        if (snapshot === null) window.localStorage.removeItem(HANDOFF_CACHE_KEY)
        else window.localStorage.setItem(HANDOFF_CACHE_KEY, JSON.stringify({ schema: HANDOFF_CACHE_SCHEMA, revision: revision, snapshot: snapshot }))
        return true
      } catch (error) {
        return false
      }
    }

    function parseHostHandoffResponse(response, data) {
      var httpStatus = response && Number.isInteger(response.status) ? response.status : 0
      var validSlot = !!data && typeof data === 'object' && Number.isSafeInteger(data.revision) && data.revision >= 0 &&
        (data.snapshot === null || (data.revision > 0 && !!normalizeHostSnapshot(data.snapshot)))
      var handoffStatus = data && data.ok === true ? normalizeHostStatus(data.status) : null
      if (response && response.ok === true && data && data.ok === true && validSlot) {
        return {
          ok: true, httpStatus: httpStatus, revision: data.revision,
          snapshot: data.snapshot === null ? null : normalizeHostSnapshot(data.snapshot),
          handoffStatus: handoffStatus,
        }
      }
      if (httpStatus === 409 && data && data.ok === false && validSlot && (data.snapshot !== null || data.revision >= 0)) {
        return {
          ok: false, conflict: true, httpStatus: httpStatus, error: typeof data.error === 'string' ? data.error : '',
          revision: data.revision, snapshot: data.snapshot === null ? null : normalizeHostSnapshot(data.snapshot),
          handoffStatus: normalizeHostStatus(data.status),
        }
      }
      return { ok: false, httpStatus: httpStatus, error: data && typeof data.error === 'string' ? data.error : '' }
    }

    /** A receipt is successful only for a real HTTP ok plus a valid slot. */
    function requestHostHandoff(method, payload, targetSessionId) {
      var options = { method: method, credentials: 'same-origin', headers: { Accept: 'application/json' } }
      if (payload !== undefined) {
        options.headers['Content-Type'] = 'application/json'
        options.body = JSON.stringify(payload)
      }
      var url = HANDOFF_ROUTE_PATH
      if (typeof targetSessionId === 'string' && targetSessionId !== '') url += '?sessionId=' + encodeURIComponent(targetSessionId)
      var pending
      try { pending = fetch(url, options) } catch (error) { return Promise.resolve({ ok: false, httpStatus: 0 }) }
      return Promise.resolve(pending).then(function (response) {
        return Promise.resolve(response && typeof response.json === 'function' ? response.json() : null).then(function (data) {
          return parseHostHandoffResponse(response, data)
        }, function () { return { ok: false, httpStatus: response && Number.isInteger(response.status) ? response.status : 0 } })
      }).catch(function () { return { ok: false, httpStatus: 0 } })
    }

    function publishHostHandoff(snapshot, expectedRevision, targetSessionId) {
      return requestHostHandoff('POST', { action: 'publish', expectedRevision: expectedRevision, snapshot: snapshot }, targetSessionId)
    }

    function clearHostHandoff(snapshotId, expectedRevision, targetSessionId) {
      return requestHostHandoff('POST', { action: 'clear', expectedRevision: expectedRevision, snapshotId: snapshotId }, targetSessionId)
    }

    function renewHostHandoff(snapshotId, expectedRevision, targetSessionId) {
      return requestHostHandoff('POST', { action: 'renew', expectedRevision: expectedRevision, snapshotId: snapshotId }, targetSessionId)
    }

    /**
     * Header capsule + popover. Replaces the old floating "what is the agent
     * doing" card: it no longer covers the composer or repeats DSH's own
     * activity narration. When the run stops it briefly shows a check, and the
     * work slip (see `Receipt`) takes over inside the scratchpad sheet.
     */
    function TaskCard(props) {
      var t = typeof props.t === 'function' ? props.t : fallbackT
      var sessionId = props.sessionId || 'default'
      var running = typeof props.useSession === 'function'
        ? props.useSession(function (state) { return !!(state && state.running) })
        : false
      var legacy = typeof props.useChat === 'function'
        ? props.useChat(function (snapshot) { return adaptChatSnapshot(snapshot) })
        : null
      var legacyRef = useRef(legacy)
      legacyRef.current = legacy
      var sessionRef = useRef(sessionId)
      sessionRef.current = sessionId

      var nowState = useState(function () { return Date.now() })
      var now = nowState[0]
      var setNow = nowState[1]
      var openState = useState(false)
      var open = openState[0]
      var setOpen = openState[1]
      var posState = useState(function () { return readDockPos() })
      var pos = posState[0]
      var setPos = posState[1]
      var posRef = useRef(pos)
      posRef.current = pos
      var doneState = useState(null)
      var done = doneState[0]
      var setDone = doneState[1]
      var dragState = useState(false)
      var dragging = dragState[0]
      var setDragging = dragState[1]
      var anchorState = useState({ left: 0, top: 0 })
      var anchor = anchorState[0]
      var setAnchor = anchorState[1]
      var anchorRef = useRef(anchor)
      anchorRef.current = anchor

      var startRef = useRef(0)
      var baseSeqRef = useRef(0)
      var capRef = useRef(null)
      var popRef = useRef(null)
      var dragRef = useRef(null)
      var doneTimerRef = useRef(0)

      var clearDoneTimer = function () {
        if (doneTimerRef.current) {
          clearTimeout(doneTimerRef.current)
          doneTimerRef.current = 0
        }
      }

      // Run lifecycle: start the clock when running flips on; when it flips
      // off, fold the finished run into a work slip and show the brief check.
      useEffect(function () {
        if (running) {
          clearDoneTimer()
          setDone(null)
          if (!startRef.current) {
            startRef.current = Date.now()
            var nodes = legacyRef.current && Array.isArray(legacyRef.current.nodes) ? legacyRef.current.nodes : []
            var maxSeq = 0
            for (var i = 0; i < nodes.length; i++) {
              if (nodes[i] && typeof nodes[i].seq === 'number' && nodes[i].seq > maxSeq) maxSeq = nodes[i].seq
            }
            baseSeqRef.current = maxSeq
            clearReceiptStorage(sessionId)
            emitReceipt(sessionId, null)
          }
          setNow(Date.now())
          var handle = setInterval(function () { setNow(Date.now()) }, 1000)
          return function () { clearInterval(handle) }
        }
        setOpen(false)
        if (startRef.current) {
          var startedAt = startRef.current
          var endedAt = Date.now()
          startRef.current = 0
          var stats = collectRun(legacyRef.current, baseSeqRef.current, false)
          var receipt = buildReceipt(sessionId, startedAt, endedAt, stats)
          if (hasReceiptContent(receipt)) {
            writeReceipt(sessionId, receipt)
            emitReceipt(sessionId, receipt)
            setDone({ durationMs: receipt.durationMs })
            clearDoneTimer()
            doneTimerRef.current = setTimeout(function () {
              doneTimerRef.current = 0
              setDone(null)
            }, DONE_HOLD_MS)
          }
        }
        return undefined
      }, [running, sessionId])

      // Close the popover if the dock goes away while it is open; finalize a
      // run that is cut short by an unmount (session switch / hot reload) into
      // its stored slip so nothing is lost.
      useEffect(function () {
        return function () {
          clearDoneTimer()
          if (startRef.current) {
            var startedAt = startRef.current
            startRef.current = 0
            var endedAt = Date.now()
            var stats = collectRun(legacyRef.current, baseSeqRef.current, false)
            var receipt = buildReceipt(sessionRef.current, startedAt, endedAt, stats)
            if (hasReceiptContent(receipt)) {
              writeReceipt(sessionRef.current, receipt)
              emitReceipt(sessionRef.current, receipt)
            }
          }
        }
      }, [])

      function computeAnchor() {
        var v = viewportSize()
        var w = Math.min(DOCK_W, Math.max(200, v.vw - 2 * DOCK_M))
        var rect = null
        try {
          if (capRef.current && typeof capRef.current.getBoundingClientRect === 'function') rect = capRef.current.getBoundingClientRect()
        } catch (error) { /* fall through */ }
        var left
        var top
        if (rect && rect.width) {
          left = Math.round(rect.right - w)
          top = Math.round(rect.bottom + 8)
        } else {
          left = v.vw - w - 24
          top = 64
        }
        left = Math.min(Math.max(DOCK_M, left), Math.max(DOCK_M, v.vw - w - DOCK_M))
        top = Math.min(Math.max(DOCK_M, top), Math.max(DOCK_M, v.vh - 160))
        return { left: left, top: top }
      }

      var resetDock = function () {
        dragRef.current = null
        setDragging(false)
        posRef.current = null
        setPos(null)
        writeDockPos(null)
        var next = computeAnchor()
        anchorRef.current = next
        setAnchor(next)
      }

      var toggleOpen = function () {
        if (!running) return
        if (open) {
          setOpen(false)
          return
        }
        var v = viewportSize()
        var w = Math.min(DOCK_W, Math.max(200, v.vw - 2 * DOCK_M))
        if (posRef.current) {
          var clamped = clampDock(posRef.current.x, posRef.current.y, w, DOCK_H)
          posRef.current = clamped
          setPos(clamped)
        } else {
          var next = computeAnchor()
          anchorRef.current = next
          setAnchor(next)
        }
        setOpen(true)
      }

      // Keep the popover on screen / under the capsule while it is open.
      useEffect(function () {
        if (!open || !running) return undefined
        var update = function () {
          if (posRef.current) {
            var current = posRef.current
            var next = clampDock(current.x, current.y, DOCK_W, DOCK_H)
            if (next.x !== current.x || next.y !== current.y) {
              posRef.current = next
              setPos(next)
            }
            return
          }
          var anchorNext = computeAnchor()
          var previous = anchorRef.current
          if (!previous || previous.left !== anchorNext.left || previous.top !== anchorNext.top) {
            anchorRef.current = anchorNext
            setAnchor(anchorNext)
          }
        }
        update()
        window.addEventListener('resize', update)
        return function () { window.removeEventListener('resize', update) }
      }, [open, running, pos])

      // Escape closes; a mousedown outside both the popover and the capsule
      // closes. Listening on window keeps this working for the portal.
      useEffect(function () {
        if (!open || !running) return undefined
        var onKey = function (event) {
          if (event.key !== 'Escape') return
          if (typeof event.preventDefault === 'function') event.preventDefault()
          setOpen(false)
          try {
            if (capRef.current && typeof capRef.current.focus === 'function') capRef.current.focus()
          } catch (error) { /* ignore */ }
        }
        var onDown = function (event) {
          var target = event.target
          if (popRef.current && target && (target === popRef.current || (typeof popRef.current.contains === 'function' && popRef.current.contains(target)))) return
          if (capRef.current && target && (target === capRef.current || (typeof capRef.current.contains === 'function' && capRef.current.contains(target)))) return
          setOpen(false)
        }
        window.addEventListener('keydown', onKey)
        window.addEventListener('mousedown', onDown)
        return function () {
          window.removeEventListener('keydown', onKey)
          window.removeEventListener('mousedown', onDown)
        }
      }, [open, running])

      // Drag: live follow while moving, snap to nearest edge / corner on release.
      useEffect(function () {
        if (!dragging) return undefined
        var onMove = function (event) {
          var d = dragRef.current
          if (!d) return
          var dx = (typeof event.clientX === 'number' ? event.clientX : d.startX) - d.startX
          var dy = (typeof event.clientY === 'number' ? event.clientY : d.startY) - d.startY
          var next = clampDock(d.originX + dx, d.originY + dy, d.w, d.h)
          posRef.current = next
          setPos(next)
        }
        var onUp = function () {
          var d = dragRef.current
          dragRef.current = null
          setDragging(false)
          if (!d) return
          var current = posRef.current || { x: d.originX, y: d.originY }
          var target = snapDock(current.x, current.y, d.w, d.h)
          posRef.current = target
          setPos(target)
          writeDockPos(target)
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
        return function () {
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
        }
      }, [dragging])

      var onHeadMouseDown = function (event) {
        if (event.button !== undefined && event.button !== 0) return
        var target = event.target
        if (target && typeof target.closest === 'function' && target.closest('button')) return
        if (typeof event.preventDefault === 'function') event.preventDefault()
        var rect = null
        try {
          if (popRef.current && typeof popRef.current.getBoundingClientRect === 'function') rect = popRef.current.getBoundingClientRect()
        } catch (error) { /* fall through */ }
        var origin = posRef.current || computeAnchor()
        anchorRef.current = origin
        dragRef.current = {
          startX: typeof event.clientX === 'number' ? event.clientX : 0,
          startY: typeof event.clientY === 'number' ? event.clientY : 0,
          originX: origin.x !== undefined ? origin.x : origin.left,
          originY: origin.y !== undefined ? origin.y : origin.top,
          w: rect && rect.width ? rect.width : DOCK_W,
          h: rect && rect.height ? rect.height : DOCK_H,
        }
        setDragging(true)
      }

      if (!running && !done) return null

      var elapsedMs = running ? (startRef.current ? Math.max(0, now - startRef.current) : 0) : done.durationMs
      var elapsedShort = formatDurationShort(elapsedMs)
      var elapsedLong = formatDurationLong(t, elapsedMs)
      var capAria = running ? t('dockAriaBusy', { time: elapsedLong }) : t('dockAriaDone', { time: elapsedLong })

      var capsule
      if (running) {
        capsule = h(
          'button',
          {
            ref: capRef,
            type: 'button',
            className: 'dsh-sp-cap is-running' + (open ? ' is-open' : ''),
            'data-dsh-shiftnote-task-dock': 'running',
            'aria-haspopup': 'dialog',
            'aria-expanded': open ? 'true' : 'false',
            'aria-label': capAria,
            title: capAria,
            onClick: toggleOpen,
          },
          h('span', { className: 'dsh-sp-cap-dot', 'aria-hidden': true }),
          h('span', { className: 'dsh-sp-cap-label' }, t('dockBusy')),
          h('span', { className: 'dsh-sp-cap-time', 'aria-hidden': true }, elapsedShort),
        )
      } else {
        capsule = h(
          'span',
          {
            className: 'dsh-sp-cap is-done',
            role: 'status',
            'aria-live': 'polite',
            'data-dsh-shiftnote-task-dock': 'done',
            'aria-label': capAria,
          },
          h('span', { className: 'dsh-sp-cap-check', 'aria-hidden': true }, h(CheckIcon)),
          h('span', { className: 'dsh-sp-cap-label' }, t('dockDone')),
          h('span', { className: 'dsh-sp-cap-time', 'aria-hidden': true }, elapsedShort),
        )
      }

      var popover = null
      if (running && open && typeof document !== 'undefined' && typeof document.createElement === 'function' && reactDom && typeof reactDom.createPortal === 'function') {
        var v = viewportSize()
        var popWidth = Math.min(DOCK_W, Math.max(200, v.vw - 2 * DOCK_M))
        var popLeft = pos ? pos.x : anchor.left
        var popTop = pos ? pos.y : anchor.top
        var live = collectRun(legacy, baseSeqRef.current, true)
        var tiles = [
          { key: 'elapsed', value: elapsedShort, label: t('dockStatElapsed') },
          { key: 'steps', value: String(live.steps), label: t('dockStatSteps') },
          { key: 'calls', value: String(live.calls), label: t('dockStatCalls') },
          { key: 'chars', value: formatChars(live.chars), label: t('dockStatChars') },
        ]
        var pop = h(
          'div',
          {
            ref: popRef,
            className: 'dsh-sp-pop' + (dragging ? ' is-dragging' : ''),
            role: 'dialog',
            'aria-label': t('dockLabel'),
            'data-dsh-shiftnote-task-dock-pop': '',
            'data-dock-x': String(popLeft),
            'data-dock-y': String(popTop),
            style: { left: popLeft + 'px', top: popTop + 'px', width: popWidth + 'px' },
          },
          h(
            'div',
            {
              className: 'dsh-sp-pop-head',
              title: t('dockDragHint'),
              onMouseDown: onHeadMouseDown,
              onDoubleClick: resetDock,
            },
            h('span', { className: 'dsh-sp-pop-grip', 'aria-hidden': true }, h(GripIcon)),
            h('span', { className: 'dsh-sp-pop-badge', 'aria-hidden': true }, h(SparkIcon)),
            h('span', { className: 'dsh-sp-pop-title' }, t('dockTitle')),
            h('span', { className: 'dsh-sp-pop-spacer' }),
            pos
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-sp-pop-ico',
                    title: t('dockResetTitle'),
                    'aria-label': t('dockReset'),
                    onClick: resetDock,
                  },
                  h(LocateIcon),
                )
              : null,
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-sp-pop-ico',
                title: t('dockClose'),
                'aria-label': t('dockClose'),
                onClick: function () { setOpen(false) },
              },
              h(XIcon),
            ),
          ),
          h(
            'div',
            { className: 'dsh-sp-pop-body' },
            h(
              'div',
              { className: 'dsh-sp-pop-stats' },
              tiles.map(function (tile) {
                return h(
                  'div',
                  { className: 'dsh-sp-pop-stat', key: tile.key, 'data-stat': tile.key },
                  h('span', { className: 'dsh-sp-pop-stat-v' }, tile.value),
                  h('span', { className: 'dsh-sp-pop-stat-l' }, tile.label),
                )
              }),
            ),
            h(
              'p',
              { className: 'dsh-sp-pop-hint' },
              h('span', { className: 'dsh-sp-pop-hint-dot', 'aria-hidden': true }),
              h('span', null, t('dockHint')),
            ),
          ),
          pos ? h('div', { className: 'dsh-sp-pop-foot' }, t('dockDragHint')) : null,
        )
        popover = reactDom.createPortal(pop, document.body)
      }

      return h(
        'span',
        { className: 'dsh-sp-dockwrap', 'data-dsh-shiftnote-task-dock-wrap': '' },
        h('style', { 'data-plugin': 'dsh-shiftnote-task' }, DOCK_CSS),
        capsule,
        popover,
      )
    }

    /**
     * 收工小票 — the work slip left at the top of the scratchpad sheet after a
     * run. DSH's own status line only lives while the run is active; this is
     * the record the scratchpad keeps for you. 记到便签 appends a compact work
     * log to the end of the note; 撤销 removes it; 忽略 / × dismisses the slip.
     */
    function Receipt(props) {
      var t = props.t
      var receipt = props.receipt
      var logged = receipt.appendedAt > 0
      var when = receipt.endedAt || receipt.startedAt
      var chips = []
      if (receipt.steps > 0) chips.push(t(receipt.steps === 1 ? 'receiptStepsOne' : 'receiptStepsMany', { n: receipt.steps }))
      if (receipt.calls > 0) chips.push(t(receipt.calls === 1 ? 'receiptCallsOne' : 'receiptCallsMany', { n: receipt.calls }))
      if (receipt.chars > 0) chips.push(t(receipt.chars === 1 ? 'receiptCharsOne' : 'receiptCharsMany', { n: receipt.chars }))

      var lines = []
      if (receipt.readFiles.length > 0) lines.push({ key: 'read', icon: h(FileIcon), label: t('receiptRead', { n: receipt.readFiles.length }), names: receipt.readFiles.join(t('listSep')) })
      if (receipt.changedFiles.length > 0) lines.push({ key: 'changed', icon: h(EditIcon), label: t('receiptChanged', { n: receipt.changedFiles.length }), names: receipt.changedFiles.join(t('listSep')) })
      if (receipt.commands.length > 0) lines.push({ key: 'commands', icon: h(TerminalIcon), label: t('receiptCommands', { n: receipt.commands.length }), names: '' })
      if (receipt.web > 0) lines.push({ key: 'web', icon: h(GlobeIcon), label: t('receiptWeb', { n: receipt.web }), names: '' })
      if (receipt.searches > 0) lines.push({ key: 'searches', icon: h(SearchIcon), label: t('receiptSearches', { n: receipt.searches }), names: '' })
      if (receipt.other > 0) lines.push({ key: 'other', icon: h(MoreIcon), label: t('receiptOther', { n: receipt.other }), names: '' })
      if (receipt.errors > 0) lines.push({ key: 'errors', icon: h(AlertIcon), label: t('receiptErrors', { n: receipt.errors }), names: '', error: true })

      var actions
      if (logged) {
        actions = [
          h('span', { className: 'dsh-sp-rc-logged', role: 'status', key: 'logged' }, h(CheckIcon), t('receiptLogged')),
          h(
            'button',
            { type: 'button', className: 'dsh-sp-rc-btn is-ghost', key: 'undo', title: t('receiptUndoTitle'), onClick: props.onUndo },
            t('receiptUndo'),
          ),
          h(
            'button',
            { type: 'button', className: 'dsh-sp-rc-btn is-ico', key: 'close', title: t('receiptDismiss'), 'aria-label': t('receiptDismiss'), onClick: props.onDismiss },
            h(XIcon),
          ),
        ]
      } else {
        actions = [
          h(
            'button',
            { type: 'button', className: 'dsh-sp-rc-btn is-primary', key: 'log', title: t('receiptLogTitle'), onClick: props.onLog },
            h(PlusIcon),
            t('receiptLog'),
          ),
          h(
            'button',
            { type: 'button', className: 'dsh-sp-rc-btn is-ghost', key: 'ignore', onClick: props.onDismiss },
            t('receiptIgnore'),
          ),
        ]
      }

      return h(
        'section',
        {
          className: 'dsh-sp-receipt',
          'data-dsh-shiftnote-receipt': '',
          'data-state': logged ? 'logged' : 'pending',
          'aria-label': t('receiptTitle'),
        },
        h(
          'div',
          { className: 'dsh-sp-rc-head' },
          h('span', { className: 'dsh-sp-rc-stamp', 'aria-hidden': true }, h(ReceiptIcon)),
          h(
            'div',
            { className: 'dsh-sp-rc-headtext' },
            h('span', { className: 'dsh-sp-rc-title' }, t('receiptTitle')),
            h('span', { className: 'dsh-sp-rc-date' }, t('receiptMeta', { date: formatDay(when, t) })),
          ),
        ),
        h(
          'div',
          { className: 'dsh-sp-rc-hero' },
          h('div', { className: 'dsh-sp-rc-duration' }, formatDurationLong(t, receipt.durationMs)),
          chips.length > 0 ? h('div', { className: 'dsh-sp-rc-chips' }, chips.map(function (text, index) {
            return h('span', { className: 'dsh-sp-rc-chip', key: String(index) }, text)
          })) : null,
        ),
        h('div', { className: 'dsh-sp-rc-perf', 'aria-hidden': true }),
        lines.length > 0
          ? h(
              'ul',
              { className: 'dsh-sp-rc-lines' },
              lines.map(function (line) {
                return h(
                  'li',
                  { className: 'dsh-sp-rc-line' + (line.error ? ' is-error' : ''), key: line.key },
                  h('span', { className: 'dsh-sp-rc-line-ico', 'aria-hidden': true }, line.icon),
                  h('span', { className: 'dsh-sp-rc-line-label' }, line.label),
                  line.names ? h('span', { className: 'dsh-sp-rc-line-names', title: line.names }, line.names) : null,
                )
              }),
            )
          : h('p', { className: 'dsh-sp-rc-quiet' }, t('receiptQuiet')),
        h('div', { className: 'dsh-sp-rc-actions' }, actions),
      )
    }

    // ------------------------------------------------------------ component --


    /**
     * One note, keyed by session so switching sessions remounts it with the
     * right draft. `props.t` is the framework locale seat; the hooks arrive as
     * standard slot props.
     */
    function Note(props) {
      var t = props.t
      var sessionId = props.sessionId
      var inputActions = props.inputActions
      var info = props.useTabInfo ? props.useTabInfo() : null
      var visible = !!(info && info.tab && info.tab.visible !== false)
      var composerDraft = typeof props.useInput === 'function'
        ? props.useInput(function (state) { return state && state.draft })
        : undefined

      var initial = useState(function () { return readEntry(sessionId) })[0]
      var textState = useState(initial.text)
      var text = textState[0]
      var setText = textState[1]
      var savedState = useState(initial.text)
      var savedText = savedState[0]
      var setSavedText = savedState[1]
      var timeState = useState(initial.updatedAt)
      var savedAt = timeState[0]
      var setSavedAt = timeState[1]
      var okState = useState(true)
      var storageOk = okState[0]
      var setStorageOk = okState[1]
      var copiedState = useState(false)
      var copied = copiedState[0]
      var setCopied = copiedState[1]
      var insertedState = useState(false)
      var inserted = insertedState[0]
      var setInserted = insertedState[1]
      var confirmState = useState(false)
      var confirming = confirmState[0]
      var setConfirming = confirmState[1]
      var todosState = useState(function () { return initial.todos })
      var todos = todosState[0]
      var setTodos = todosState[1]
      var editingState = useState(null)
      var editingId = editingState[0]
      var setEditingId = editingState[1]
      var editingTextState = useState('')
      var editingText = editingTextState[0]
      var setEditingText = editingTextState[1]
      var todoDraftState = useState('')
      var todoDraft = todoDraftState[0]
      var setTodoDraft = todoDraftState[1]
      var receiptState = useState(function () { return readReceipt(sessionId) })
      var receipt = receiptState[0]
      var setReceipt = receiptState[1]
      var receiptRef = useRef(receipt)
      receiptRef.current = receipt
      // Only the host GET may populate the saved slot. The initial state
      // deliberately ignores even a well-formed localStorage cache.
      var handoffSlotState = useState({ phase: 'loading', revision: 0, snapshot: null, status: null })
      var handoffSlot = handoffSlotState[0]
      var setHandoffSlot = handoffSlotState[1]
      var savedHandoff = handoffSlot.phase === 'ready' ? handoffSlot.snapshot : null
      var handoffTtlState = useState(HANDOFF_TTL_MS)
      var handoffTtlMs = handoffTtlState[0]
      var setHandoffTtlMs = handoffTtlState[1]
      var legacyHandoffState = useState(function () { return readLastHandoff() })
      var legacyHandoff = legacyHandoffState[0]
      var setLegacyHandoff = legacyHandoffState[1]
      var handoffState = useState(null)
      var handoff = handoffState[0]
      var setHandoff = handoffState[1]
      var handoffAckState = useState(false)
      var handoffAck = handoffAckState[0]
      var setHandoffAck = handoffAckState[1]
      var handoffCopiedState = useState(false)
      var handoffCopied = handoffCopiedState[0]
      var setHandoffCopied = handoffCopiedState[1]
      var handoffInsertedState = useState(false)
      var handoffInserted = handoffInsertedState[0]
      var setHandoffInserted = handoffInsertedState[1]
      var handoffBusyState = useState(false)
      var handoffBusy = handoffBusyState[0]
      var setHandoffBusy = handoffBusyState[1]
      var handoffConflictState = useState(false)
      var handoffConflict = handoffConflictState[0]
      var setHandoffConflict = handoffConflictState[1]
      var handoffNoticeState = useState(null)
      var handoffNotice = handoffNoticeState[0]
      var setHandoffNotice = handoffNoticeState[1]
      var templateState = useState(function () { return readHandoffTemplate() })
      var handoffTemplate = templateState[0]
      var setHandoffTemplate = templateState[1]
      var templateDraftState = useState(function () { return handoffTemplate || DEFAULT_HANDOFF_TEMPLATE })
      var templateDraft = templateDraftState[0]
      var setTemplateDraft = templateDraftState[1]
      var panelState = useState(null)
      var panel = panelState[0]
      var setPanel = panelState[1]
      var templateNoticeState = useState('')
      var templateNotice = templateNoticeState[0]
      var setTemplateNotice = templateNoticeState[1]
      var backupState = useState(function () { return readBackups(sessionId) })
      var backups = backupState[0]
      var setBackups = backupState[1]
      var backupNoticeState = useState('')
      var backupNotice = backupNoticeState[0]
      var setBackupNotice = backupNoticeState[1]
      var syncNoticeState = useState('')
      var syncNotice = syncNoticeState[0]
      var setSyncNotice = syncNoticeState[1]
      var hostSyncState = useState({ phase: 'local', version: 0, at: 0 })
      var hostSync = hostSyncState[0]
      var setHostSync = hostSyncState[1]
      var dedupeNoticeState = useState('')
      var dedupeNotice = dedupeNoticeState[0]
      var setDedupeNotice = dedupeNoticeState[1]

      var taRef = useRef(null)
      var syncRef = useRef(null)
      var textRef = useRef(text)
      textRef.current = text
      var savedRef = useRef(savedText)
      savedRef.current = savedText
      var savedAtRef = useRef(savedAt)
      savedAtRef.current = savedAt
      var todosRef = useRef(todos)
      todosRef.current = todos
      var timers = useRef({})
      // Every local edit advances the content version. A response may only
      // publish its receipt while it is both the newest request and the newest
      // local content, so a slow old success cannot bless a newer draft.
      var contentVersionRef = useRef(0)
      var syncRequestRef = useRef(0)
      var handoffSlotRef = useRef(handoffSlot)
      var handoffLoadSeqRef = useRef(0)
      var handoffQueueRef = useRef(Promise.resolve())
      var handoffRetryRef = useRef(null)
      var handoffRef = useRef(handoff)
      handoffRef.current = handoff
      var composerDraftRef = useRef(composerDraft)
      composerDraftRef.current = composerDraft

      var pushHost = function (value, list, version) {
        var request = ++syncRequestRef.current
        setHostSync({ phase: 'pending', version: version, at: 0 })
        syncHostState(sessionId, value, list).then(function (result) {
          if (request !== syncRequestRef.current || version !== contentVersionRef.current) return
          setHostSync(result && result.ok
            ? { phase: 'synced', version: version, at: Date.now() }
            : { phase: 'failed', version: version, at: 0 })
        })
      }

      // One write path for both the note and its to-dos: localStorage is the
      // source of truth, the host route is a mirror for the agent's tool.
      var persist = useCallback(function (value, list) {
        var now = Date.now()
        var version = ++contentVersionRef.current
        var nextTodos = Array.isArray(list) ? list : []
        // The outgoing value is still recoverable before the write replaces it.
        // Automatic copies are throttled and content-deduplicated; failure to
        // make a copy never blocks saving the primary note.
        var previous = readEntry(sessionId)
        var backupResult = addBackup(sessionId, previous.text, previous.todos, 'auto', now)
        if (backupResult.added) setBackups(backupResult.backups)
        var ok = writeEntry(sessionId, value, now, nextTodos)
        setStorageOk(ok)
        if (ok) {
          savedRef.current = value
          savedAtRef.current = now
          setSavedText(value)
          setSavedAt(now)
          pushHost(value, nextTodos, version)
          postWindowSync(syncRef.current, {
            type: 'entry',
            origin: WINDOW_ID,
            sessionId: sessionId,
            entry: { text: value, updatedAt: now, todos: nextTodos },
          })
        } else {
          // Nothing reached the host on this failed local write. Invalidate
          // older acknowledgements rather than showing them for newer text.
          syncRequestRef.current++
          setHostSync({ phase: 'failed', version: version, at: 0 })
        }
        return ok
      }, [sessionId])

      // ---- host-owned handoff slot ------------------------------------------
      // Every confirmed reply replaces the whole slot. A generation number
      // makes a delayed read or mutation response unable to overwrite newer
      // state. The browser cache is written only after confirmation and is
      // never read back as authority here.
      var commitHandoffSlot = function (revision, snapshot, status) {
        handoffLoadSeqRef.current++
        var next = { phase: 'ready', revision: revision, snapshot: snapshot, status: status || null }
        handoffSlotRef.current = next
        setHandoffSlot(next)
        writeHandoffCache(revision, snapshot)
        return next
      }

      var noteHandoffConflict = function (result) {
        commitHandoffSlot(result.revision, result.snapshot, result.handoffStatus)
        handoffRetryRef.current = null
        setHandoffConflict(true)
        setHandoffNotice({ kind: 'conflict' })
        setHandoff(null)
        setHandoffAck(false)
      }

      var loadHostHandoff = function () {
        handoffRetryRef.current = null
        setHandoffNotice(null)
        setHandoffConflict(false)
        var ticket = ++handoffLoadSeqRef.current
        var loading = { phase: 'loading', revision: 0, snapshot: null, status: null }
        handoffSlotRef.current = loading
        setHandoffSlot(loading)
        requestHostHandoff('GET', undefined, sessionId).then(function (result) {
          if (ticket !== handoffLoadSeqRef.current) return
          if (result.ok) {
            var next = commitHandoffSlot(result.revision, result.snapshot, result.handoffStatus)
            var open = handoffRef.current
            if (open && open.source === 'saved' && (!next.snapshot || next.snapshot.id !== open.id)) {
              stopHandoffFlash()
              setHandoffConflict(false)
              setHandoffNotice(null)
              setHandoffAck(false)
              setHandoff(null)
            }
          } else {
            // Explicitly do not display readHandoffCache() or legacy data here.
            var unavailable = { phase: 'unavailable', revision: 0, snapshot: null, status: null }
            handoffSlotRef.current = unavailable
            setHandoffSlot(unavailable)
          }
        })
      }

      useEffect(function () {
        if (!visible) return undefined
        var alive = true
        loadHostHandoff()
        return function () {
          if (!alive) return
          alive = false
          handoffLoadSeqRef.current++
        }
      }, [sessionId, visible])

      var scheduleHandoff = function (job) {
        setHandoffBusy(true)
        var run = handoffQueueRef.current.then(job)
        handoffQueueRef.current = run.catch(function () {})
        run.then(function () { setHandoffBusy(false) }, function () { setHandoffBusy(false) })
        return run
      }

      var rememberHandoffFailure = function (kind, retry) {
        handoffRetryRef.current = retry
        setHandoffNotice({ kind: kind, retry: true })
      }

      /**
       * Copy saves a current preview once. A lost acknowledgement is retried
       * with the same id and expected revision, so the host can deduplicate it
       * without ever letting the retry overwrite a different newer snapshot.
       */
      var publishHandoff = async function (snapshot, expectedRevision, onPublished) {
        var result = await publishHostHandoff(snapshot, expectedRevision, sessionId)
        if (result.ok) {
          commitHandoffSlot(result.revision, result.snapshot, result.handoffStatus)
          handoffRetryRef.current = null
          if (onPublished) onPublished(result)
          return { ok: true, revision: result.revision, snapshot: result.snapshot, handoffStatus: result.handoffStatus }
        }
        if (result.conflict) {
          noteHandoffConflict(result)
          return { ok: false, conflict: true }
        }
        rememberHandoffFailure('publish', function () { return publishHandoff(snapshot, expectedRevision, onPublished) })
        return { ok: false }
      }

      var restoreAfterInsertFailure = async function (snapshot, expectedRevision) {
        var result = await publishHostHandoff(snapshot, expectedRevision, sessionId)
        if (result.ok) {
          commitHandoffSlot(result.revision, result.snapshot, result.handoffStatus)
          handoffRetryRef.current = null
          setHandoffNotice({ kind: 'restored' })
          return { ok: true }
        }
        if (result.conflict) {
          noteHandoffConflict(result)
          return { ok: false, conflict: true }
        }
        rememberHandoffFailure('restore', function () { return restoreAfterInsertFailure(snapshot, expectedRevision) })
        return { ok: false }
      }

      /**
       * Consumption is deliberately ordered: confirm the host clear first,
       * then write the composer. If setDraft throws, compensate by restoring
       * the same snapshot; a failed restore keeps a retry without reinserting.
       */
      var insertHostHandoff = async function (snapshot, expectedRevision) {
        var cleared = await clearHostHandoff(snapshot.id, expectedRevision, sessionId)
        if (!cleared.ok) {
          if (cleared.conflict) {
            noteHandoffConflict(cleared)
            return { ok: false, conflict: true }
          }
          rememberHandoffFailure('clear', function () { return insertHostHandoff(snapshot, expectedRevision) })
          return { ok: false }
        }
        commitHandoffSlot(cleared.revision, null, cleared.handoffStatus)
        // The clear request may take a moment; use the latest rendered draft,
        // not the one captured when the click was scheduled.
        var latestDraft = composerDraftRef.current
        var existing = typeof latestDraft === 'string' ? latestDraft : ''
        var next = existing.trim() === '' ? snapshot.text : existing.replace(/\s+$/, '') + '\n\n' + snapshot.text
        try {
          var inserted = inputActions.setDraft(next)
          if (inserted && typeof inserted.then === 'function') await inserted
          if (inserted === false) throw new Error('composer refused draft')
        } catch (error) {
          var restored = await restoreAfterInsertFailure(snapshot, cleared.revision)
          return { ok: false, restored: !!restored.ok }
        }
        handoffRetryRef.current = null
        setHandoffNotice(null)
        setHandoffConflict(false)
        flash('handoffInserted', setHandoffInserted)
        return { ok: true }
      }

      var renewHandoff = async function (snapshotId, expectedRevision) {
        var result = await renewHostHandoff(snapshotId, expectedRevision, sessionId)
        if (result.ok) {
          commitHandoffSlot(result.revision, result.snapshot, result.handoffStatus)
          var current = handoffRef.current
          if (current && current.source === 'saved' && current.id === result.snapshot.id) {
            setHandoff(Object.assign({}, current, {
              ttlMs: result.snapshot.ttlMs,
              renewedAt: result.snapshot.renewedAt,
              expiresAt: result.snapshot.expiresAt,
              savedAt: result.snapshot.savedAt,
              generatedAt: result.snapshot.generatedAt,
              stamp: result.snapshot.stamp,
            }))
          }
          handoffRetryRef.current = null
          setHandoffConflict(false)
          setHandoffNotice(null)
          return { ok: true }
        }
        if (result.conflict) {
          commitHandoffSlot(result.revision, result.snapshot, result.handoffStatus)
          handoffRetryRef.current = null
          if (result.error === 'handoff not renewable') {
            setHandoffConflict(false)
            setHandoffNotice({ kind: 'renewUnavailable' })
          } else {
            setHandoffConflict(true)
            setHandoffNotice({ kind: 'conflict' })
          }
          return { ok: false }
        }
        rememberHandoffFailure('renew', function () { return renewHandoff(snapshotId, expectedRevision) })
        return { ok: false }
      }

      var retryHandoff = function () {
        var retry = handoffRetryRef.current
        if (!retry || handoffBusy) return
        scheduleHandoff(function () { return retry() })
      }

      // Keep the host mirror in step whenever the tab becomes active again
      // (e.g. after an app restart, when the host may have lost its copy).
      useEffect(function () {
        if (visible) pushHost(textRef.current, todosRef.current, contentVersionRef.current)
      }, [sessionId, visible])

      // Work slips are written by the header capsule (another slot occupant)
      // through the module-level receipt store; follow it for this session.
      useEffect(function () {
        return subscribeReceipt(sessionId, function (next) {
          receiptRef.current = next
          setReceipt(next)
        })
      }, [sessionId])

      // Debounced save while typing.
      useEffect(function () {
        if (text === savedRef.current) return undefined
        var handle = setTimeout(function () { persist(textRef.current, todosRef.current) }, SAVE_DELAY)
        timers.current.save = handle
        return function () {
          clearTimeout(handle)
          if (timers.current.save === handle) timers.current.save = undefined
        }
      }, [text, persist])

      // Flush an unsaved tail when the note unmounts (tab closed, session switched).
      useEffect(function () {
        return function () {
          if (textRef.current !== savedRef.current) {
            writeEntry(sessionId, textRef.current, Date.now(), todosRef.current)
          }
        }
      }, [sessionId])

      // Clear pending feedback timers on unmount.
      useEffect(function () {
        return function () {
          var pending = timers.current
          ;['save', 'copied', 'inserted', 'confirm', 'handoffCopied', 'handoffInserted', 'syncNotice', 'templateNotice', 'backupNotice', 'dedupe', 'skeletonCaret'].forEach(function (name) {
            if (pending[name]) clearTimeout(pending[name])
          })
        }
      }, [])

      // Focus the editor whenever the tab becomes the visible one.
      useEffect(function () {
        if (!visible) return undefined
        var handle = setTimeout(function () {
          var el = taRef.current
          if (el && document.activeElement !== el) {
            try { el.focus({ preventScroll: true }) } catch (error) { el.focus() }
          }
        }, 80)
        return function () { clearTimeout(handle) }
      }, [visible])

      var clearTimer = function (name) {
        if (timers.current[name]) clearTimeout(timers.current[name])
        timers.current[name] = undefined
      }

      var flash = function (name, setter) {
        setter(true)
        clearTimer(name)
        timers.current[name] = setTimeout(function () { setter(false) }, FLASH_MS)
      }

      var flashText = function (name, setter, value, holdMs) {
        setter(value)
        clearTimer(name)
        timers.current[name] = setTimeout(function () { setter('') }, holdMs || 3500)
      }

      var flush = function () {
        clearTimer('save')
        if (textRef.current !== savedRef.current) persist(textRef.current, todosRef.current)
      }

      var retryHostSync = function () {
        pushHost(textRef.current, todosRef.current, contentVersionRef.current)
      }

      // Append plain text at the caret (or at the end). A selection is kept:
      // insertion happens after its end, never by replacing the selected text.
      var insertNoteSkeleton = function () {
        var current = textRef.current || ''
        var el = taRef.current
        var at = current.length
        if (el && typeof el.selectionEnd === 'number') {
          at = Math.min(Math.max(el.selectionEnd, 0), current.length)
        }
        var before = current.slice(0, at)
        var after = current.slice(at)
        var lead = before === '' ? '' : before.slice(-2) === '\n\n' ? '' : before.slice(-1) === '\n' ? '\n' : '\n\n'
        var trail = after === '' ? '' : after.slice(0, 2) === '\n\n' ? '' : after.slice(0, 1) === '\n' ? '\n' : '\n\n'
        var leadText = lead + NOTE_SKELETON + trail
        var next = before + leadText + after
        textRef.current = next
        setText(next)
        var version = ++contentVersionRef.current
        setHostSync({ phase: 'pending', version: version, at: 0 })
        var caret = before.length + lead.length + '目标：'.length
        clearTimer('skeletonCaret')
        timers.current.skeletonCaret = setTimeout(function () {
          var target = taRef.current
          if (!target) return
          try { target.focus({ preventScroll: true }) } catch (error) { target.focus() }
          if (typeof target.setSelectionRange === 'function') target.setSelectionRange(caret, caret)
        }, 0)
      }

      // ---- multi-window sync -------------------------------------------------
      // BroadcastChannel is the fast path; the storage event is the fallback.
      // Applying a remote snapshot never writes it back or echoes it. A local
      // dirty draft is never silently overwritten: the other window's copy is
      // archived and the local writer keeps its own text.

      var showSyncNotice = function (message, holdMs) {
        setSyncNotice(message)
        clearTimer('syncNotice')
        timers.current.syncNotice = setTimeout(function () { setSyncNotice('') }, holdMs || 4500)
      }

      var applyRemoteEntry = function (raw) {
        if (!raw || typeof raw !== 'object' || typeof raw.text !== 'string') return false
        var remoteAt = Number(raw.updatedAt) || 0
        if (remoteAt <= 0) return false
        var remoteTodos = normalizeTodos(raw.todos)
        var sameAsSaved = raw.text === savedRef.current && JSON.stringify(remoteTodos) === JSON.stringify(todosRef.current)
        if (remoteAt < savedAtRef.current || (remoteAt === savedAtRef.current && sameAsSaved)) return false
        if (textRef.current !== savedRef.current) {
          var archived = addBackup(sessionId, raw.text, remoteTodos, 'other-window', Date.now())
          if (archived.added) setBackups(archived.backups)
          showSyncNotice(t('syncConflict'), 6000)
          return false
        }
        clearTimer('save')
        textRef.current = raw.text
        setText(raw.text)
        savedRef.current = raw.text
        savedAtRef.current = remoteAt
        setSavedText(raw.text)
        setSavedAt(remoteAt)
        todosRef.current = remoteTodos
        setTodos(remoteTodos)
        setStorageOk(true)
        // An acknowledgement for this window's older write must not mark the
        // adopted remote content as delivered by this window.
        contentVersionRef.current++
        syncRequestRef.current++
        setHostSync({ phase: 'local', version: contentVersionRef.current, at: 0 })
        setEditingId(null)
        setEditingText('')
        showSyncNotice(t('syncApplied'), 2500)
        return true
      }

      useEffect(function () {
        var channel = null
        var onMessage = function (event) {
          var data = event && event.data
          if (!data || data.origin === WINDOW_ID) return
          if (data.type === 'template') {
            setHandoffTemplate(readHandoffTemplate())
            return
          }
          if (data.sessionId !== sessionId) return
          if (data.type === 'entry') applyRemoteEntry(data.entry)
        }
        var onStorage = function (event) {
          if (!event) return
          if (event.key === HANDOFF_TEMPLATE_KEY) {
            setHandoffTemplate(readHandoffTemplate())
          } else if (event.key === backupKey(sessionId)) {
            setBackups(readBackups(sessionId))
          } else if (event.key === storageKey(sessionId)) {
            if (typeof event.newValue === 'string' && event.newValue !== '') {
              try {
                var raw = JSON.parse(event.newValue)
                if (raw && typeof raw.text === 'string') applyRemoteEntry({ text: raw.text, updatedAt: Number(raw.updatedAt) || 0, todos: raw.todos })
              } catch (error) { /* foreign or partial value: leave the editor alone */ }
            } else if (event.newValue === null) {
              applyRemoteEntry({ text: '', updatedAt: Date.now(), todos: [] })
            }
          }
        }
        try {
          if (typeof BroadcastChannel === 'function') {
            channel = new BroadcastChannel('dsh-shiftnote.sync.v1')
            channel.onmessage = onMessage
            syncRef.current = channel
          }
        } catch (error) { channel = null; syncRef.current = null }
        try {
          if (typeof window.addEventListener === 'function') window.addEventListener('storage', onStorage)
        } catch (error) { /* storage events are optional */ }
        return function () {
          try { if (channel) channel.close() } catch (error) { /* already closed */ }
          if (syncRef.current === channel) syncRef.current = null
          try {
            if (typeof window.removeEventListener === 'function') window.removeEventListener('storage', onStorage)
          } catch (error) { /* nothing to remove */ }
        }
      }, [sessionId, t])

      var copy = function () {
        var value = textRef.current
        if (value === '') return
        var done = function () { flash('copied', setCopied) }
        var fallback = function () {
          try {
            var el = taRef.current
            if (!el) return
            var start = el.selectionStart
            var end = el.selectionEnd
            el.focus()
            el.select()
            var ok = document.execCommand('copy')
            try { el.setSelectionRange(start, end) } catch (error) { /* ignore */ }
            if (ok) done()
          } catch (error) { /* nothing else to try */ }
        }
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(value).then(done, fallback)
            return
          }
        } catch (error) { /* fall through */ }
        fallback()
      }

      var insert = function () {
        var value = textRef.current
        if (value.trim() === '' || !inputActions || typeof inputActions.setDraft !== 'function') return
        var existing = typeof composerDraft === 'string' ? composerDraft : ''
        var next = existing.trim() === '' ? value : existing.replace(/\s+$/, '') + '\n\n' + value
        try {
          inputActions.setDraft(next)
          flash('inserted', setInserted)
        } catch (error) { /* composer refused; keep the note untouched */ }
      }

      var askClear = function () {
        setConfirming(true)
        clearTimer('confirm')
        timers.current.confirm = setTimeout(function () { setConfirming(false) }, CONFIRM_MS)
      }

      var clear = function () {
        clearTimer('confirm')
        setConfirming(false)
        clearTimer('save')
        var beforeClear = addBackup(sessionId, textRef.current, todosRef.current, 'clear', Date.now())
        if (beforeClear.added) setBackups(beforeClear.backups)
        setText('')
        persist('', todosRef.current)
        var el = taRef.current
        if (el) {
          try { el.focus({ preventScroll: true }) } catch (error) { el.focus() }
        }
      }

      // ---- to-do list actions -------------------------------------------------

      var saveTodos = function (next, nextText) {
        setTodos(next)
        todosRef.current = next
        persist(typeof nextText === 'string' ? nextText : textRef.current, next)
      }

      var toggleTodo = function (id) {
        var next = todosRef.current.map(function (item) {
          return item.id === id ? { id: item.id, text: item.text, done: !item.done } : item
        })
        saveTodos(next)
      }

      var deleteTodo = function (id) {
        if (editingId === id) {
          setEditingId(null)
          setEditingText('')
        }
        saveTodos(todosRef.current.filter(function (item) { return item.id !== id }))
      }

      var addTodo = function () {
        var value = cleanText(todoDraft).slice(0, 200)
        if (value === '') return
        if (todosRef.current.length >= 300) return
        if (todoHasDuplicate(todosRef.current, value)) {
          flashText('dedupe', setDedupeNotice, t('todoDuplicate'))
          return
        }
        setDedupeNotice('')
        saveTodos(todosRef.current.concat([{ id: makeTodoId(), text: value, done: false }]))
        setTodoDraft('')
      }

      var onTodoDraftKeyDown = function (event) {
        if (event.key !== 'Enter') return
        if (event.nativeEvent && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) return
        event.preventDefault()
        addTodo()
      }

      var startEdit = function (item) {
        setEditingId(item.id)
        setEditingText(item.text)
      }

      var cancelEdit = function () {
        setEditingId(null)
        setEditingText('')
      }

      var commitEdit = function () {
        if (editingId === null) return
        var id = editingId
        var nextText = cleanText(editingText).slice(0, 200)
        var previous = todosRef.current
        var next = previous
        if (nextText !== '' && todoHasDuplicate(previous, nextText, id)) {
          flashText('dedupe', setDedupeNotice, t('todoDuplicate'), 5000)
          return
        }
        if (nextText === '') {
          next = previous.filter(function (item) { return item.id !== id })
        } else {
          var changed = false
          next = previous.map(function (item) {
            if (item.id !== id || item.text === nextText) return item
            changed = true
            return { id: item.id, text: nextText, done: item.done }
          })
          if (!changed) next = previous
        }
        setEditingId(null)
        setEditingText('')
        setDedupeNotice('')
        if (next !== previous) saveTodos(next)
      }

      var onEditKeyDown = function (event) {
        if (event.key === 'Enter') {
          if (event.nativeEvent && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) return
          event.preventDefault()
          commitEdit()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          cancelEdit()
        }
      }

      var onKeyDown = function (event) {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.preventDefault()
          insert()
          return
        }
        if (event.key === 'Escape' && confirming) {
          event.preventDefault()
          clearTimer('confirm')
          setConfirming(false)
        }
      }

      var statusText
      var dotState = ''
      if (!storageOk) {
        statusText = t('storageUnavailable')
        dotState = ' is-warn'
      } else if (text === '') {
        statusText = t('hint')
      } else if (text !== savedText) {
        statusText = t('saving')
        dotState = ' is-saving'
      } else if (savedAt) {
        statusText = t('savedAt', { time: formatTime(savedAt) })
        dotState = ' is-saved'
      } else {
        statusText = t('saved')
        dotState = ' is-saved'
      }
      var statusClass = 'dsh-sp-status' + (storageOk ? '' : ' dsh-sp-warn')
      // A saved handoff must remain insertable into a fresh, empty session.
      var canInsert = !!inputActions && typeof inputActions.setDraft === 'function'
      var clearLabel = confirming ? t('clearConfirm') : t('clear')

      var doneCount = 0
      for (var ti = 0; ti < todos.length; ti++) {
        if (todos[ti].done) doneCount++
      }
      var todoTotal = todos.length
      var allDone = todoTotal > 0 && doneCount === todoTotal
      var handoffReady = text.trim() !== '' || todoTotal > 0 || receiptHasContent(receipt)
      var savedHealth = savedHandoff
        ? evaluateHandoff(savedHandoff, readEntry(savedHandoff.fromSessionId), readReceipt(savedHandoff.fromSessionId), Date.now(),
          handoffSourceAvailable(savedHandoff.fromSessionId))
        : null
      var showResume = !!savedHandoff && savedHandoff.fromSessionId !== sessionId && text.trim() === '' && todoTotal === 0 && !receiptHasContent(receipt)
      var todosSection = h(
        'div',
        { className: 'dsh-sp-todos', 'data-dsh-shiftnote-todos': '' },
        h(
          'div',
          { className: 'dsh-sp-todos-head' },
          h('span', { className: 'dsh-sp-todos-title' }, h(TodoIcon), t('todoTitle')),
          allDone
            ? h('span', { className: 'dsh-sp-todos-all', role: 'status' }, h(CheckIcon), t('todoAllDone'))
            : h('span', { className: 'dsh-sp-todos-count', 'aria-label': String(doneCount) + '/' + String(todoTotal) }, String(doneCount) + '/' + String(todoTotal)),
        ),
        todoTotal === 0
          ? h('div', { className: 'dsh-sp-todos-empty' }, t('todoEmpty'))
          : h(
              'div',
              { className: 'dsh-sp-todos-list', role: 'list' },
              todos.map(function (item) {
                var editing = editingId === item.id
                return h(
                  'div',
                  {
                    key: item.id,
                    className: 'dsh-sp-todo' + (item.done ? ' is-done' : ''),
                    role: 'listitem',
                    'data-todo-id': item.id,
                  },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-sp-todo-check' + (item.done ? ' is-done' : ''),
                      role: 'checkbox',
                      'aria-checked': item.done,
                      'aria-label': t('todoToggle', { text: item.text }),
                      title: t('todoToggle', { text: item.text }),
                      onClick: function () { toggleTodo(item.id) },
                    },
                    item.done ? h(CheckIcon) : null,
                  ),
                  h(
                    'div',
                    { className: 'dsh-sp-todo-main' },
                    editing
                      ? h('input', {
                          type: 'text',
                          className: 'dsh-sp-todo-edit',
                          value: editingText,
                          maxLength: 200,
                          autoFocus: true,
                          spellCheck: false,
                          'aria-label': t('todoEditLabel', { text: item.text }),
                          onChange: function (event) { setEditingText(event.target.value) },
                          onBlur: commitEdit,
                          onKeyDown: onEditKeyDown,
                        })
                      : h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-sp-todo-text',
                            title: item.text,
                            onClick: function () { toggleTodo(item.id) },
                            onDoubleClick: function () { startEdit(item) },
                          },
                          item.text,
                        ),
                  ),
                  editing
                    ? null
                    : h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-sp-todo-editbtn',
                          title: t('todoEditTitle'),
                          'aria-label': t('todoEditLabel', { text: item.text }),
                          onClick: function () { startEdit(item) },
                        },
                        h(EditIcon),
                      ),
                  editing
                    ? null
                    : h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-sp-todo-del',
                          title: t('todoDelete', { text: item.text }),
                          'aria-label': t('todoDelete', { text: item.text }),
                          onClick: function () { deleteTodo(item.id) },
                        },
                        h(XIcon),
                      ),
                )
              }),
            ),
        h(
          'div',
          { className: 'dsh-sp-todo-add' },
          h('span', { className: 'dsh-sp-todo-add-icon', 'aria-hidden': true }, h(PlusIcon)),
          h('input', {
            type: 'text',
            className: 'dsh-sp-todo-input',
            value: todoDraft,
            placeholder: t('todoPlaceholder'),
            'aria-label': t('todoAdd'),
            maxLength: 200,
            spellCheck: false,
            autoComplete: 'off',
            onChange: function (event) {
              setTodoDraft(event.target.value)
              if (dedupeNotice) setDedupeNotice('')
            },
            onKeyDown: onTodoDraftKeyDown,
          }),
          todoDraft.trim() !== ''
            ? h(
                'button',
                { type: 'button', className: 'dsh-sp-todo-addbtn', onClick: addTodo, 'aria-label': t('todoAdd') },
                t('todoAddBtn'),
              )
            : null,
        ),
      )

      // ---- 收工小票 actions ------------------------------------------------
      // 记到便签 appends a compact work log to the end of the note (undoable);
      // 撤销 removes it and puts the slip back into its pending state; 忽略 / ×
      // dismisses the slip without touching the note.
      var logReceipt = function () {
        var current = receiptRef.current
        if (!current) return
        var before = textRef.current
        var block = receiptLogBlock(current, t)
        var next = before === '' ? block : before.replace(/\s+$/, '') + '\n\n' + block
        clearTimer('save')
        textRef.current = next
        setText(next)
        persist(next, todosRef.current)
        var updated = cloneReceipt(current)
        updated.appendedAt = Date.now()
        updated.appendedText = block
        updated.beforeText = before
        receiptRef.current = updated
        setReceipt(updated)
        writeReceipt(sessionId, updated)
        emitReceipt(sessionId, updated)
      }

      var undoReceipt = function () {
        var current = receiptRef.current
        if (!current || !current.appendedText) return
        var block = current.appendedText
        var nowText = textRef.current
        var expected = current.beforeText === '' ? block : current.beforeText.replace(/\s+$/, '') + '\n\n' + block
        var restored = nowText
        if (nowText === expected) {
          restored = current.beforeText
        } else {
          var at = nowText.lastIndexOf(block)
          if (at >= 0) restored = (nowText.slice(0, at) + nowText.slice(at + block.length)).replace(/\s+$/, '')
        }
        clearTimer('save')
        textRef.current = restored
        setText(restored)
        persist(restored, todosRef.current)
        var updated = cloneReceipt(current)
        updated.appendedAt = 0
        updated.appendedText = ''
        updated.beforeText = ''
        receiptRef.current = updated
        setReceipt(updated)
        writeReceipt(sessionId, updated)
        emitReceipt(sessionId, updated)
      }

      var dismissReceipt = function () {
        clearReceiptStorage(sessionId)
        receiptRef.current = null
        setReceipt(null)
        emitReceipt(sessionId, null)
      }

      // ---- optional template and recovery drawers ---------------------------

      var openPanel = function (name) {
        if (panel === name) {
          setPanel(null)
          return
        }
        setPanel(name)
        if (name === 'template') {
          setTemplateDraft(handoffTemplate || DEFAULT_HANDOFF_TEMPLATE)
          setTemplateNotice('')
        } else if (name === 'backup') {
          setBackups(readBackups(sessionId))
          setBackupNotice('')
        }
      }

      var saveTemplate = function () {
        var result = saveHandoffTemplate(templateDraft)
        if (!result.ok) {
          var message = result.reason === 'unknown'
            ? t('templateErrUnknown', { names: (result.unknown || []).join(', ') })
            : result.reason === 'empty' ? t('templateErrEmpty')
              : result.reason === 'long' ? t('templateErrLong', { max: HANDOFF_TEMPLATE_MAX })
                : result.reason === 'no-content' ? t('templateErrNoContent') : t('templateStorageFailed')
          setTemplateNotice(message)
          return
        }
        setHandoffTemplate(result.custom)
        setTemplateDraft(result.normalized)
        setTemplateNotice(result.custom ? t('templateSaved') : t('templateIsDefault'))
        postWindowSync(syncRef.current, { type: 'template', origin: WINDOW_ID })
      }

      var restoreDefaultTemplate = function () {
        if (!resetHandoffTemplate()) {
          setTemplateNotice(t('templateStorageFailed'))
          return
        }
        setHandoffTemplate(null)
        setTemplateDraft(DEFAULT_HANDOFF_TEMPLATE)
        setTemplateNotice(t('templateReset'))
        postWindowSync(syncRef.current, { type: 'template', origin: WINDOW_ID })
      }

      var backupNow = function () {
        var result = addBackup(sessionId, textRef.current, todosRef.current, 'manual', Date.now())
        if (result.error) setBackupNotice(t('backupFailed'))
        else if (result.empty) setBackupNotice(t('backupEmpty'))
        else if (result.duplicate) {
          setBackups(result.backups)
          setBackupNotice(t('backupSame'))
        } else if (result.added) {
          setBackups(result.backups)
          setBackupNotice(t('backupSaved', { time: formatTime(result.entry.savedAt) }))
        }
      }

      var restoreBackup = function (id) {
        var list = readBackups(sessionId)
        var target = null
        for (var bi = 0; bi < list.length; bi++) {
          if (list[bi].id === id) { target = list[bi]; break }
        }
        if (!target) {
          setBackups(list)
          setBackupNotice(t('backupMissing'))
          return
        }
        var safety = addBackup(sessionId, textRef.current, todosRef.current, 'restore', Date.now())
        if (safety.error) {
          setBackupNotice(t('backupFailed'))
          return
        }
        clearTimer('save')
        textRef.current = target.text
        setText(target.text)
        todosRef.current = target.todos
        setTodos(target.todos)
        setEditingId(null)
        setEditingText('')
        var ok = persist(target.text, target.todos)
        setBackups(readBackups(sessionId))
        setBackupNotice(ok ? t('backupRestored', { time: formatDay(target.savedAt, t) }) : t('backupRestoreFailed'))
      }

      // ---- 交班单 actions ----------------------------------------------------
      // Opening only previews. Copying or inserting is the explicit save point;
      // a stale saved copy additionally requires acknowledgement before reuse.

      var handoffCurrent = function () {
        var currentReceipt = receiptHasContent(receiptRef.current) ? receiptRef.current : null
        var now = Date.now()
        return {
          text: buildHandoff(textRef.current, todosRef.current, currentReceipt, t, now, handoffTemplate),
          source: 'current',
          fromSessionId: sessionId,
          savedAt: now,
          generatedAt: now,
          stamp: handoffStamp(textRef.current, todosRef.current, currentReceipt),
        }
      }

      var savedHandoffHealth = function (value) {
        if (!value || value.source !== 'saved') return null
        return evaluateHandoff(
          value,
          readEntry(value.fromSessionId),
          readReceipt(value.fromSessionId),
          Date.now(),
          handoffSourceAvailable(value.fromSessionId),
        )
      }

      var staleUseBlocked = function (value) {
        var health = savedHandoffHealth(value)
        return !!(health && health.stale && !handoffAck)
      }

      var stopHandoffFlash = function () {
        clearTimer('handoffCopied')
        clearTimer('handoffInserted')
        setHandoffCopied(false)
        setHandoffInserted(false)
      }

      var openHandoff = function () {
        if (!handoffReady) return
        var value = handoffCurrent()
        if (value.text.trim() === '') return
        stopHandoffFlash()
        setHandoffAck(false)
        setHandoff(value)
      }

      var openSavedHandoff = function () {
        if (!savedHandoff || savedHandoff.text.trim() === '') return
        stopHandoffFlash()
        setHandoffAck(false)
        setHandoff({
          id: savedHandoff.id,
          text: savedHandoff.text,
          source: 'saved',
          fromSessionId: savedHandoff.fromSessionId,
          savedAt: savedHandoff.savedAt,
          generatedAt: savedHandoff.generatedAt,
          stamp: savedHandoff.stamp,
          ttlMs: savedHandoff.ttlMs,
          renewedAt: savedHandoff.renewedAt,
        })
      }

      var openLegacyHandoff = function () {
        if (!legacyHandoff || legacyHandoff.text.trim() === '') return
        stopHandoffFlash()
        setHandoffAck(false)
        setHandoff({
          text: legacyHandoff.text,
          source: 'legacy',
          fromSessionId: legacyHandoff.fromSessionId,
          savedAt: legacyHandoff.savedAt,
          generatedAt: legacyHandoff.generatedAt,
          stamp: legacyHandoff.stamp,
        })
      }

      var importLegacyHandoff = function () {
        if (handoffBusy || !legacyHandoff) return
        var slot = handoffSlotRef.current
        if (slot.phase !== 'ready' || slot.snapshot) return
        var snapshot = normalizeHostSnapshot({
          id: newHandoffId(Date.now()),
          text: legacyHandoff.text,
          fromSessionId: legacyHandoff.fromSessionId,
          savedAt: legacyHandoff.savedAt,
          generatedAt: legacyHandoff.generatedAt,
          stamp: legacyHandoff.stamp,
          ttlMs: HANDOFF_TTL_MS,
          renewedAt: null,
        })
        if (!snapshot) return
        var importOnce = function () {
          return publishHostHandoff(snapshot, slot.revision, sessionId).then(function (result) {
            if (result.ok) {
              commitHandoffSlot(result.revision, result.snapshot, result.handoffStatus)
              handoffRetryRef.current = null
              clearLastHandoff()
              setLegacyHandoff(null)
              setHandoffNotice({ kind: 'imported' })
              return
            }
            if (result.conflict) {
              noteHandoffConflict(result)
              return
            }
            rememberHandoffFailure('legacyImport', importOnce)
          })
        }
        setHandoffNotice(null)
        scheduleHandoff(importOnce)
      }

      var closeHandoff = function () {
        stopHandoffFlash()
        setHandoffAck(false)
        setHandoff(null)
      }

      var dismissSavedHandoff = function () {
        if (handoffBusy || handoffConflict) return
        var slot = handoffSlotRef.current
        if (slot.phase !== 'ready' || !slot.snapshot) {
          rememberHandoffFailure('dismiss', dismissSavedHandoff)
          return
        }
        var snapshot = slot.snapshot
        var expected = slot.revision
        var run = function () {
          return clearHostHandoff(snapshot.id, expected, sessionId).then(function (result) {
            if (result.ok) {
              commitHandoffSlot(result.revision, result.snapshot, result.handoffStatus)
              handoffRetryRef.current = null
              setHandoffNotice(null)
              setHandoffAck(false)
              setHandoff(null)
              return
            }
            if (result.conflict) {
              noteHandoffConflict(result)
              return
            }
            rememberHandoffFailure('dismiss', run)
          })
        }
        scheduleHandoff(run)
      }

      var renewSavedHandoff = function () {
        if (handoffBusy || handoffConflict) return
        var slot = handoffSlotRef.current
        if (slot.phase !== 'ready' || !slot.snapshot) return
        var snapshotId = slot.snapshot.id
        var expected = slot.revision
        setHandoffConflict(false)
        scheduleHandoff(function () { return renewHandoff(snapshotId, expected) })
      }

      var copyHandoff = function () {
        if (handoffBusy || handoffConflict || !handoff || handoff.source === 'legacy') return
        if (staleUseBlocked(handoff)) return
        var value = handoff && typeof handoff.text === 'string' && handoff.text !== '' ? handoff.text : handoffCurrent().text
        if (value.trim() === '') return
        var done = function () {
          flash('handoffCopied', setHandoffCopied)
          if (handoff && handoff.source === 'current') {
            var preview = handoff
            var snapshot = normalizeHostSnapshot({
              id: newHandoffId(Date.now()),
              text: preview.text,
              fromSessionId: sessionId,
              savedAt: preview.savedAt,
              generatedAt: preview.generatedAt,
              stamp: preview.stamp,
              ttlMs: handoffTtlMs,
              renewedAt: null,
            })
            if (!snapshot) return
            var slot = handoffSlotRef.current
            var expected = slot.phase === 'ready' ? slot.revision : 0
            setHandoffNotice(null)
            setHandoffConflict(false)
            scheduleHandoff(function () {
              return publishHandoff(snapshot, expected, function () {
                // Still the same preview: subsequent Copy no longer creates a
                // new save, and Insert can consume this exact host snapshot.
                setHandoff(function (previous) {
                  return previous && previous.stamp === snapshot.stamp && previous.source === 'current'
                    ? Object.assign({}, previous, { id: snapshot.id, source: 'saved' })
                    : previous
                })
              })
            })
          }
        }
        var fallback = function () {
          try {
            if (typeof document.createElement !== 'function' || !document.body || typeof document.body.appendChild !== 'function') return
            var area = document.createElement('textarea')
            area.value = value
            area.setAttribute('readonly', '')
            area.style.position = 'fixed'
            area.style.top = '-1000px'
            area.style.opacity = '0'
            document.body.appendChild(area)
            if (typeof area.select === 'function') area.select()
            var ok = typeof document.execCommand === 'function' && document.execCommand('copy')
            if (typeof document.body.removeChild === 'function') document.body.removeChild(area)
            if (ok) done()
          } catch (error) { /* nothing else to try */ }
        }
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            var result = navigator.clipboard.writeText(value)
            if (result && typeof result.then === 'function') {
              result.then(done, fallback)
              return
            }
          }
        } catch (error) { /* fall through */ }
        fallback()
      }

      var insertHandoff = function () {
        if (handoffBusy || handoffConflict || staleUseBlocked(handoff)) return
        if (!handoff || typeof handoff.text !== 'string' || handoff.text.trim() === '' ||
            !inputActions || typeof inputActions.setDraft !== 'function') return
        if (handoff.source !== 'saved' && handoff.source !== 'current') return
        var value = handoff
        var slot = handoffSlotRef.current
        if (value.source === 'saved') {
          // A conflict or an unreadable host is not an invitation to retry a
          // destructive clear. The preview must match the confirmed slot.
          if (slot.phase !== 'ready' || !slot.snapshot || slot.snapshot.id !== value.id) {
            if (slot.phase === 'ready') setHandoffConflict(true)
            else rememberHandoffFailure('dismiss', insertHandoff)
            return
          }
          setHandoffNotice(null)
          scheduleHandoff(function () { return insertHostHandoff(slot.snapshot, slot.revision) })
          return
        }
        // Insert is the first explicit save for an unsaved preview. Publish,
        // then clear and only then touch the composer. A failed publish never
        // clears anything; a failed clear leaves the preview available to retry.
        var snapshot = normalizeHostSnapshot({
          id: newHandoffId(Date.now()),
          text: value.text,
          fromSessionId: sessionId,
          savedAt: value.savedAt,
          generatedAt: value.generatedAt,
          stamp: value.stamp,
          ttlMs: handoffTtlMs,
          renewedAt: null,
        })
        if (!snapshot) return
        var expected = slot.phase === 'ready' ? slot.revision : 0
        setHandoffNotice(null)
        setHandoffConflict(false)
        var publishThenConsume = async function () {
          var published = await publishHostHandoff(snapshot, expected, sessionId)
          if (!published.ok) {
            if (published.conflict) noteHandoffConflict(published)
            else rememberHandoffFailure('publish', publishThenConsume)
            return
          }
          var saved = commitHandoffSlot(published.revision, published.snapshot, published.handoffStatus)
          setHandoff(function (previous) {
            return previous && previous.stamp === snapshot.stamp
              ? Object.assign({}, previous, { id: snapshot.id, source: 'saved' })
              : previous
          })
          await insertHostHandoff(saved.snapshot, saved.revision)
        }
        scheduleHandoff(publishThenConsume)
      }

      // Esc closes the handoff dialog (listener only while it is open).
      useEffect(function () {
        if (!handoff) return undefined
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
        var onKey = function (event) {
          if (event && event.key === 'Escape') {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            closeHandoff()
          }
        }
        window.addEventListener('keydown', onKey)
        return function () { window.removeEventListener('keydown', onKey) }
      }, [handoff])

      var receiptSection = receipt
        ? h(Receipt, { t: t, receipt: receipt, onLog: logReceipt, onUndo: undoReceipt, onDismiss: dismissReceipt })
        : null

      // Lightweight, non-modal feedback for host reads and explicit handoff
      // mutations. A failed read never exposes the browser cache as if it
      // came from the host.
      var handoffStatusBar = null
      if (handoffSlot.phase === 'loading') {
        handoffStatusBar = h('div', {
          className: 'dsh-sp-handoff-host is-loading', role: 'status',
          'data-dsh-shiftnote-handoff-slot': 'loading',
        }, t('handoffSlotLoading'))
      } else if (handoffSlot.phase === 'unavailable') {
        handoffStatusBar = h('div', {
          className: 'dsh-sp-handoff-host is-error', role: 'alert',
          'data-dsh-shiftnote-handoff-slot': 'unavailable',
        },
        h('span', null, t('handoffSlotUnavailable')),
        h('button', {
          type: 'button', className: 'dsh-sp-handoff-link', 'data-dsh-shiftnote-handoff-retry-read': '',
          disabled: handoffBusy, onClick: loadHostHandoff,
        }, t('handoffSlotRetry')))
      } else if (handoffNotice) {
        var noticeKind = handoffNotice.kind
        var noticeLabel = noticeKind === 'publish' ? t('handoffLocalOnly')
          : noticeKind === 'clear' ? t('handoffClearRetry')
            : noticeKind === 'restore' ? t('handoffRestoreRetry')
              : noticeKind === 'restored' ? t('handoffRestored')
                : noticeKind === 'imported' ? t('handoffImported')
                  : noticeKind === 'conflict' ? t('handoffConflict')
                    : noticeKind === 'renew' ? t('handoffRenewRetry')
                      : noticeKind === 'renewUnavailable' ? t('handoffRenewUnavailable')
                        : t('handoffHostRequired')
        var needsRetry = noticeKind === 'publish' || noticeKind === 'clear' || noticeKind === 'restore' ||
          noticeKind === 'dismiss' || noticeKind === 'legacyImport' || noticeKind === 'conflict' || noticeKind === 'renew'
        var noticeIsError = needsRetry || noticeKind === 'renewUnavailable'
        handoffStatusBar = h('div', {
          className: 'dsh-sp-handoff-host' + (noticeIsError ? ' is-error' : ' is-ok'),
          role: noticeIsError ? 'alert' : 'status',
          'data-dsh-shiftnote-handoff-slot': noticeKind,
        },
        h('span', null, noticeLabel),
        needsRetry ? h('button', {
          type: 'button', className: 'dsh-sp-handoff-link', 'data-dsh-shiftnote-handoff-retry': noticeKind,
          disabled: handoffBusy,
          onClick: noticeKind === 'conflict' ? loadHostHandoff : retryHandoff,
        }, noticeKind === 'conflict' ? t('handoffSlotRetry') : noticeKind === 'publish' ? t('handoffRetrySave') : t('handoffRetry')) : null)
      } else if (legacyHandoff && !handoffSlot.snapshot) {
        // Legacy data stays where it was until the user explicitly imports it.
        handoffStatusBar = h('div', {
          className: 'dsh-sp-handoff-host is-legacy', role: 'status',
          'data-dsh-shiftnote-handoff-slot': 'legacy',
        },
        h('span', null, t('handoffLegacyFound')),
        h('button', {
          type: 'button', className: 'dsh-sp-handoff-link', 'data-dsh-shiftnote-handoff-legacy-view': '',
          disabled: handoffBusy, onClick: openLegacyHandoff,
        }, t('handoffLegacyView')),
        h('button', {
          type: 'button', className: 'dsh-sp-handoff-link', 'data-dsh-shiftnote-handoff-legacy-import': '',
          disabled: handoffBusy, onClick: importLegacyHandoff,
        }, t('handoffLegacyImport')))
      } else if (handoffSlot.phase === 'ready' && handoffSlot.snapshot && handoffSlot.status && handoffSlot.status.state !== 'empty') {
        var hostHandoffStatus = handoffSlot.status
        var hostStatusActive = hostHandoffStatus.state === 'active'
        var hostDelivery = hostHandoffStatus.delivery || null
        var hostDeliveryText = handoffDeliveryText(hostDelivery, t)
        var hostWorkspaceText = handoffWorkspaceText(hostDelivery, t)
        var hostStatusMeta = ''
        if (hostHandoffStatus.ttlMs > 0 && hostHandoffStatus.expiresAt > 0) {
          hostStatusMeta = t('handoffStatusMeta', {
            ttl: handoffTtlLabel(hostHandoffStatus.ttlMs, t),
            expires: formatDay(hostHandoffStatus.expiresAt, t),
          })
          var hostStatusExtended = hostHandoffStatus.renewedAt !== null &&
            hostHandoffStatus.expiresAt !== hostHandoffStatus.renewedAt + hostHandoffStatus.ttlMs
          if (hostStatusExtended) hostStatusMeta += ' · ' + t('handoffStatusExtended')
          if (hostHandoffStatus.renewedAt) {
            hostStatusMeta += ' · ' + t(hostStatusExtended ? 'handoffStatusRenewedAt' : 'handoffStatusAnchor', {
              time: formatDay(hostHandoffStatus.renewedAt, t),
            })
          }
        }
        handoffStatusBar = h('div', {
          className: 'dsh-sp-handoff-host is-status' + (hostHandoffStatus.autoResume ? ' is-ok' : (hostStatusActive ? '' : ' is-stale')),
          role: 'status',
          'data-dsh-shiftnote-handoff-slot': 'status',
          'data-dsh-shiftnote-handoff-state': hostHandoffStatus.state,
          'data-dsh-shiftnote-handoff-auto': hostHandoffStatus.autoResume ? 'true' : 'false',
          'data-dsh-shiftnote-handoff-delivery': hostDelivery ? hostDelivery.state : '',
          'data-dsh-shiftnote-handoff-workspace': hostDelivery ? hostDelivery.workspace : '',
          'data-dsh-shiftnote-handoff-ttl': String(hostHandoffStatus.ttlMs),
        },
        h('span', { className: 'dsh-sp-handoff-status-main' },
          h('strong', null, t('handoffStatusTitle')),
          ' · ' + handoffHostStatusText(hostHandoffStatus, t)),
        hostWorkspaceText ? h('span', { className: 'dsh-sp-handoff-workspace' }, hostWorkspaceText) : null,
        hostDeliveryText ? h('span', { className: 'dsh-sp-handoff-delivery' }, hostDeliveryText) : null,
        hostStatusMeta ? h('span', { className: 'dsh-sp-handoff-status-meta' }, hostStatusMeta) : null,
        hostStatusActive && hostHandoffStatus.ttlMs > 0 ? h('button', {
          type: 'button', className: 'dsh-sp-handoff-link', 'data-dsh-shiftnote-handoff-renew': '',
          disabled: handoffBusy || handoffConflict, onClick: renewSavedHandoff,
        }, handoffBusy ? t('handoffRenewing') : t('handoffRenew')) : null)
      }

      var resumeBanner = showResume
        ? h(
            'div',
            {
              className: 'dsh-sp-resume' + (savedHealth && savedHealth.stale ? ' is-stale' : ''),
              'data-dsh-shiftnote-handoff-resume': savedHandoff.fromSessionId || '',
              'data-dsh-shiftnote-handoff-health': savedHealth && savedHealth.stale ? 'stale' : 'fresh',
              role: savedHealth && savedHealth.stale ? 'alert' : 'note',
              'aria-label': t('handoffResumeTitle'),
            },
            h('span', { className: 'dsh-sp-resume-ico', 'aria-hidden': true }, h(HandoffIcon)),
            h(
              'div',
              { className: 'dsh-sp-resume-text' },
              h('div', { className: 'dsh-sp-resume-title' }, t('handoffResumeTitle')),
              h('div', { className: 'dsh-sp-resume-sub' }, savedHealth ? handoffHealthText(savedHealth, t) : t('handoffResumeSub')),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-sp-resume-use',
                'data-dsh-shiftnote-handoff-use': '',
                'aria-label': t('handoffResumeUse'),
                onClick: openSavedHandoff,
              },
              t('handoffResumeUse'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-sp-resume-x',
                'data-dsh-shiftnote-handoff-dismiss': '',
                title: t('handoffResumeDismiss'),
                'aria-label': t('handoffResumeDismiss'),
                onClick: dismissSavedHandoff,
              },
              h(XIcon),
            ),
          )
        : null

      var reasonLabels = {
        auto: 'backupReasonAuto', manual: 'backupReasonManual', clear: 'backupReasonClear',
        restore: 'backupReasonRestore', 'other-window': 'backupReasonOther',
      }
      var toolsArea = h(
        'div',
        { className: 'dsh-sp-tools' },
        h(
          'div',
          { className: 'dsh-sp-util-row' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-sp-util-btn' + (panel === 'template' ? ' is-open' : '') + (handoffTemplate ? ' is-custom' : ''),
              'data-dsh-shiftnote-template-open': '',
              'aria-expanded': panel === 'template',
              title: t('templateSub'),
              onClick: function () { openPanel('template') },
            },
            h('span', { className: 'dsh-sp-util-mark', 'aria-hidden': true }, 'Aa'),
            h('span', null, t('templateBtn')),
            handoffTemplate ? h('span', { className: 'dsh-sp-util-tag is-custom' }, t('templateBadgeCustom')) : null,
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-sp-util-btn' + (panel === 'backup' ? ' is-open' : ''),
              'data-dsh-shiftnote-backup-open': '',
              'aria-expanded': panel === 'backup',
              title: t('backupSub'),
              onClick: function () { openPanel('backup') },
            },
            h('span', { className: 'dsh-sp-util-mark', 'aria-hidden': true }, '↺'),
            h('span', null, t('backupBtn')),
            h('span', { className: 'dsh-sp-util-tag' }, String(backups.length)),
          ),
        ),
        panel === 'template'
          ? h(
              'div',
              { className: 'dsh-sp-drawer', 'data-dsh-shiftnote-template-panel': '' },
              h(
                'div',
                { className: 'dsh-sp-drawer-head' },
                h('span', { className: 'dsh-sp-drawer-title' }, t('templateTitle')),
                h('span', { className: 'dsh-sp-drawer-badge' + (handoffTemplate ? ' is-custom' : '') }, handoffTemplate ? t('templateBadgeCustom') : t('templateBadgeDefault')),
              ),
              h('p', { className: 'dsh-sp-drawer-hint' }, t('templateSub')),
              h('textarea', {
                className: 'dsh-sp-template-input',
                'data-dsh-shiftnote-template-input': '',
                value: templateDraft,
                rows: 7,
                maxLength: HANDOFF_TEMPLATE_MAX,
                spellCheck: false,
                'aria-label': t('templateTitle'),
                onChange: function (event) { setTemplateDraft(event.target.value) },
              }),
              h('div', { className: 'dsh-sp-tokens' }, t('templateTokens')),
              h('div', { className: 'dsh-sp-drawer-note' }, t('templateFixed')),
              templateNotice ? h('div', { className: 'dsh-sp-drawer-msg', role: 'status', 'data-dsh-shiftnote-template-notice': '' }, templateNotice) : null,
              h(
                'div',
                { className: 'dsh-sp-drawer-actions' },
                h('button', { type: 'button', className: 'dsh-sp-mini is-primary', 'data-dsh-shiftnote-template-save': '', onClick: saveTemplate }, t('templateSave')),
                h('button', { type: 'button', className: 'dsh-sp-mini', 'data-dsh-shiftnote-template-reset': '', onClick: restoreDefaultTemplate }, t('templateReset')),
                h('button', { type: 'button', className: 'dsh-sp-mini is-quiet', onClick: function () { setPanel(null) } }, t('templateClose')),
              ),
            )
          : null,
        panel === 'backup'
          ? h(
              'div',
              { className: 'dsh-sp-drawer', 'data-dsh-shiftnote-backup-panel': '' },
              h(
                'div',
                { className: 'dsh-sp-drawer-head' },
                h('span', { className: 'dsh-sp-drawer-title' }, t('backupTitle')),
                h('span', { className: 'dsh-sp-drawer-badge' }, String(backups.length) + ' / ' + String(BACKUP_LIMIT)),
              ),
              h('p', { className: 'dsh-sp-drawer-hint' }, t('backupSub')),
              h(
                'div',
                { className: 'dsh-sp-drawer-actions' },
                h('button', { type: 'button', className: 'dsh-sp-mini is-primary', 'data-dsh-shiftnote-backup-now': '', disabled: text.trim() === '' && todoTotal === 0, onClick: backupNow }, t('backupNow')),
                h('button', { type: 'button', className: 'dsh-sp-mini is-quiet', onClick: function () { setPanel(null) } }, t('templateClose')),
              ),
              backupNotice ? h('div', { className: 'dsh-sp-drawer-msg', role: 'status', 'data-dsh-shiftnote-backup-notice': '' }, backupNotice) : null,
              backups.length === 0
                ? h('div', { className: 'dsh-sp-bk-empty' }, h('span', null, t('backupEmptyTitle')), h('small', null, t('backupEmpty')))
                : h(
                    'div',
                    { className: 'dsh-sp-bk-list' },
                    backups.map(function (item) {
                      var preview = cleanText(item.text)
                      if (preview === '') preview = t('backupTodoOnly', { n: item.todos.length })
                      else preview = clipText(preview, 72)
                      return h(
                        'div',
                        { className: 'dsh-sp-bk-row', key: item.id, 'data-dsh-shiftnote-backup-id': item.id },
                        h(
                          'div',
                          { className: 'dsh-sp-bk-body' },
                          h(
                            'div',
                            { className: 'dsh-sp-bk-meta' },
                            h('span', { className: 'dsh-sp-bk-when' }, formatDay(item.savedAt, t)),
                            h('span', { className: 'dsh-sp-bk-reason' }, t(reasonLabels[item.reason] || 'backupReasonAuto')),
                            item.todos.length > 0 ? h('span', { className: 'dsh-sp-bk-todos' }, String(item.todos.length)) : null,
                          ),
                          h('div', { className: 'dsh-sp-bk-preview', title: preview }, preview),
                        ),
                        h('button', { type: 'button', className: 'dsh-sp-mini', 'data-dsh-shiftnote-backup-restore': item.id, onClick: function () { restoreBackup(item.id) } }, t('backupRestore')),
                      )
                    }),
                  ),
            )
          : null,
        syncNotice ? h('div', { className: 'dsh-sp-sync', role: 'status', 'data-dsh-shiftnote-sync': '' }, syncNotice) : null,
        dedupeNotice ? h('div', { className: 'dsh-sp-inline-notice', role: 'status', 'data-dsh-shiftnote-dedupe': '' }, dedupeNotice) : null,
      )

      var handoffStrip = h(
        'div',
        { className: 'dsh-sp-handoff' },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-sp-handoff-btn',
            'data-dsh-shiftnote-handoff-open': '',
            disabled: !handoffReady,
            title: handoffReady ? t('handoffOpenTitle') : t('handoffEmpty'),
            'aria-label': t('handoffOpenTitle'),
            onClick: openHandoff,
          },
          h('span', { className: 'dsh-sp-handoff-ico', 'aria-hidden': true }, h(HandoffIcon)),
          h(
            'span',
            { className: 'dsh-sp-handoff-text' },
            h('span', { className: 'dsh-sp-handoff-title' }, t('handoffButton')),
            h('span', { className: 'dsh-sp-handoff-sub' }, handoffReady ? t('handoffSub') : t('handoffEmpty')),
          ),
          h('span', { className: 'dsh-sp-handoff-go', 'aria-hidden': true }, h(ArrowRightIcon)),
        ),
      )

      var handoffModal = null
      if (handoff) {
        var modalHealth = handoff.source === 'saved' ? savedHandoffHealth(handoff) : null
        var modalStale = !!(modalHealth && modalHealth.stale)
        var modalLegacy = handoff.source === 'legacy'
        var modalBlocked = modalLegacy || (modalStale && !handoffAck)
        var modalNode = h(
          'div',
          {
            className: 'dsh-sp-ho-backdrop',
            'data-dsh-shiftnote-handoff': handoff.source,
            onClick: function (event) {
              if (event && event.target === event.currentTarget) closeHandoff()
            },
          },
          h(
            'div',
            {
              className: 'dsh-sp-ho',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': t('handoffTitle'),
              tabIndex: -1,
              autoFocus: true,
              onClick: function (event) { if (event && typeof event.stopPropagation === 'function') event.stopPropagation() },
            },
            h(
              'div',
              { className: 'dsh-sp-ho-head' },
              h('span', { className: 'dsh-sp-ho-badge', 'aria-hidden': true }, h(HandoffIcon)),
              h(
                'div',
                { className: 'dsh-sp-ho-heading' },
                h('div', { className: 'dsh-sp-ho-title' }, t('handoffTitle')),
                h('div', { className: 'dsh-sp-ho-sub' }, modalLegacy
                  ? t('handoffLegacyNeedsImport')
                  : handoff.source === 'saved'
                  ? t('handoffFromSaved') + (modalHealth ? ' · ' + handoffHealthText(modalHealth, t) : '')
                  : t('handoffDialogSub')),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-sp-ho-x',
                  'data-dsh-shiftnote-handoff-close': '',
                  title: t('handoffClose'),
                  'aria-label': t('handoffClose'),
                  onClick: closeHandoff,
                },
                h(XIcon),
              ),
            ),
            h(
              'div',
              { className: 'dsh-sp-ho-preview', 'data-dsh-shiftnote-handoff-text': '', tabIndex: 0, 'aria-label': t('handoffTitle') },
              handoff.text,
            ),
            modalLegacy
              ? h('div', { className: 'dsh-sp-ho-stale', role: 'alert', 'data-dsh-shiftnote-handoff-legacy-preview': '' },
                h('div', { className: 'dsh-sp-ho-stale-title' }, t('handoffLegacyFound')),
                h('div', { className: 'dsh-sp-ho-stale-body' }, t('handoffLegacyNeedsImport')))
              : modalStale
              ? h(
                  'div',
                  {
                    className: 'dsh-sp-ho-stale',
                    'data-dsh-shiftnote-handoff-stale': modalBlocked ? 'blocked' : 'acknowledged',
                    role: 'alert',
                  },
                  h('div', { className: 'dsh-sp-ho-stale-title' }, t('handoffStaleTitle')),
                  h('div', { className: 'dsh-sp-ho-stale-status' }, handoffHealthText(modalHealth, t)),
                  h('div', { className: 'dsh-sp-ho-stale-body' }, t('handoffStaleBody')),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-sp-ho-stale-ack',
                      'data-dsh-shiftnote-handoff-ack': '',
                      'aria-pressed': handoffAck,
                      disabled: handoffAck,
                      onClick: function () { setHandoffAck(true) },
                    },
                    handoffAck ? t('handoffStaleAcked') : t('handoffStaleAck'),
                  ),
                )
              : null,
            h(
              'div',
              { className: 'dsh-sp-ho-foot' },
              !modalLegacy && handoff.source === 'current' ? h(
                'div',
                { className: 'dsh-sp-ho-ttl', role: 'group', 'aria-label': t('handoffTtlTitle') },
                h('span', { className: 'dsh-sp-ho-ttl-label' }, t('handoffTtlTitle')),
                HANDOFF_TTL_OPTIONS.map(function (ms) {
                  var selected = handoffTtlMs === ms
                  return h('button', {
                    type: 'button',
                    className: 'dsh-sp-ho-ttl-opt' + (selected ? ' is-active' : ''),
                    'data-dsh-shiftnote-handoff-ttl-option': String(ms),
                    'aria-pressed': selected,
                    title: t('handoffTtlHint'),
                    disabled: handoffBusy,
                    onClick: function () { setHandoffTtlMs(ms) },
                  }, handoffTtlLabel(ms, t))
                }),
              ) : null,
              h('p', { className: 'dsh-sp-ho-tip' }, modalLegacy ? t('handoffLegacyNeedsImport') : modalBlocked ? t('handoffStaleRequired') : t('handoffTip')),
              h(
                'div',
                { className: 'dsh-sp-ho-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-sp-ho-btn is-outline',
                    'data-dsh-shiftnote-handoff-copy': '',
                    disabled: modalBlocked || handoffBusy,
                    title: modalLegacy ? t('handoffLegacyNeedsImport') : modalBlocked ? t('handoffStaleRequired') : handoffCopied ? t('handoffCopied') : t('handoffCopy'),
                    'aria-label': handoffCopied ? t('handoffCopied') : t('handoffCopy'),
                    onClick: copyHandoff,
                  },
                  handoffCopied ? h(CheckIcon) : h(CopyIcon),
                  h('span', null, handoffCopied ? t('copied') : t('handoffCopy')),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-sp-ho-btn is-primary',
                    'data-dsh-shiftnote-handoff-insert': '',
                    disabled: modalBlocked || handoffBusy || !canInsert || handoff.text.trim() === '',
                    title: modalLegacy ? t('handoffLegacyNeedsImport') : modalBlocked ? t('handoffStaleRequired') : handoffInserted ? t('handoffInserted') : canInsert ? t('handoffInsert') : t('insertHint'),
                    'aria-label': handoffInserted ? t('handoffInserted') : t('handoffInsert'),
                    onClick: insertHandoff,
                  },
                  handoffInserted ? h(CheckIcon) : h(ReturnIcon),
                  h('span', null, handoffInserted ? t('inserted') : t('handoffInsert')),
                ),
              ),
            ),
          ),
        )
        handoffModal = typeof document !== 'undefined' && document.body && reactDom && typeof reactDom.createPortal === 'function'
          ? reactDom.createPortal(modalNode, document.body)
          : modalNode
      }

      var hostSyncLabel = hostSync.phase === 'pending'
        ? t('syncHostPending')
        : hostSync.phase === 'synced'
          ? t('syncHostDone', { time: formatTime(hostSync.at) })
          : t('syncHostUnsynced')
      var hostSyncDot = hostSync.phase === 'pending' ? ' is-saving' : hostSync.phase === 'synced' ? ' is-saved' : hostSync.phase === 'failed' ? ' is-warn' : ''

      return h(
        'section',
        { className: 'dsh-sp-root', 'data-dsh-shiftnote': sessionId, 'aria-label': t('title') },
        h('style', { 'data-plugin': 'dsh-shiftnote' }, CSS),
        h(
          'div',
          { className: 'dsh-sp-card' },
          handoffStatusBar,
          resumeBanner,
          receiptSection,
          h(
            'div',
            { className: 'dsh-sp-editor' },
            h('textarea', {
              ref: taRef,
              className: 'dsh-sp-textarea',
              value: text,
              placeholder: t('placeholder'),
              'aria-label': t('textareaLabel'),
              spellCheck: false,
              autoCapitalize: 'off',
              autoCorrect: 'off',
              onChange: function (event) {
                var next = event.target.value
                if (next === textRef.current) return
                textRef.current = next
                setText(next)
                setHostSync({ phase: 'pending', version: ++contentVersionRef.current, at: 0 })
              },
              onBlur: flush,
              onKeyDown: onKeyDown,
            }),
            h(
              'div',
              { className: 'dsh-sp-editor-tools' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-sp-skeleton-btn',
                  title: t('noteSkeletonHint'),
                  'aria-label': t('noteSkeletonAria'),
                  'data-dsh-shiftnote-note-skeleton': '',
                  onMouseDown: function (event) { event.preventDefault() },
                  onClick: insertNoteSkeleton,
                },
                h('span', { className: 'dsh-sp-skeleton-plus', 'aria-hidden': true }, '＋'),
                h('span', null, t('noteSkeletonBtn')),
              ),
            ),
            h(
              'div',
              {
                className: 'dsh-sp-sync-state is-' + hostSync.phase,
                'data-dsh-shiftnote-sync-state': hostSync.phase,
                'data-dsh-shiftnote-sync-version': String(hostSync.version),
              },
              h('span', { className: 'dsh-sp-dot' + hostSyncDot, 'aria-hidden': true }),
              h('span', { className: 'dsh-sp-sync-text', role: 'status', 'aria-live': 'polite' }, hostSyncLabel),
              hostSync.phase === 'failed'
                ? h('button', {
                    type: 'button',
                    className: 'dsh-sp-sync-retry',
                    'data-dsh-shiftnote-sync-retry': '',
                    'aria-label': t('syncHostRetry'),
                    onClick: retryHostSync,
                  }, t('syncHostRetry'))
                : null,
            ),
          ),
          todosSection,
          toolsArea,
          handoffStrip,
          h(
            'div',
            { className: 'dsh-sp-bar' },
            h(
              'div',
              { className: 'dsh-sp-meta' },
              h(
                'span',
                { className: statusClass, role: 'status' },
                h('span', { className: 'dsh-sp-dot' + dotState, 'aria-hidden': true }),
                h('span', { className: 'dsh-sp-status-text' }, statusText),
              ),
              h(
                'span',
                { className: 'dsh-sp-count' + (text === '' ? ' is-empty' : '') },
                t('count', { count: text.length }),
              ),
            ),
            h(
              'div',
              { className: 'dsh-sp-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-sp-btn dsh-sp-btn-ghost' + (confirming ? ' dsh-sp-btn-danger' : ''),
                  disabled: text === '' && !confirming,
                  title: confirming ? undefined : t('clear'),
                  'aria-label': clearLabel,
                  onClick: confirming ? clear : askClear,
                },
                h(TrashIcon),
                h('span', { className: 'dsh-sp-btn-text' }, clearLabel),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-sp-btn dsh-sp-btn-outline',
                  disabled: text === '',
                  'aria-label': copied ? t('copied') : t('copy'),
                  onClick: copy,
                },
                copied ? h(CheckIcon) : h(CopyIcon),
                h('span', { className: 'dsh-sp-btn-text' }, copied ? t('copied') : t('copy')),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-sp-btn dsh-sp-btn-primary',
                  disabled: !canInsert,
                  title: t('insertHint'),
                  'aria-label': inserted ? t('inserted') : t('insert'),
                  onClick: insert,
                },
                inserted ? h(CheckIcon) : h(ReturnIcon),
                h('span', { className: 'dsh-sp-btn-text' }, inserted ? t('inserted') : t('insert')),
              ),
            ),
          ),
          handoffModal,
        ),
      )
    }

    /** Slot body wrapper: remount the note per session and bind copy/time hooks. */
    function Body(props) {
      return h(Note, {
        key: props.sessionId || 'default',
        t: typeof props.t === 'function' ? props.t : fallbackT,
        sessionId: props.sessionId || 'default',
        inputActions: props.inputActions,
        useInput: props.useInput,
        useTabInfo: props.useTabInfo,
      })
    }

    /** Tab chip title; follows the active language through the locale seat. */
    function Title(props) {
      if (typeof props.t === 'function') return h(react.Fragment, null, props.t('title'))
      var info = props.useTabInfo ? props.useTabInfo() : null
      var captured = info && info.tab && info.tab.title
      return h(react.Fragment, null, captured || '草稿纸')
    }

    // ---------------------------------------------------------------- apply --

    function apply(ctx) {
      ctx.effect(function () {
        return ctx.locale.register(NS, { zh: zh, en: en })
      }, 'dsh-shiftnote: dictionaries')

      var t = ctx.locale.bind(NS)

      ctx.effect(function () {
        return ctx.sidebarRightTabs.register({
          id: ID,
          kind: KIND,
          priority: 'extension',
          keepMounted: true,
          title: function () { return t('title') },
          guide: [{
            id: 'new',
            order: 40,
            title: function () { return t('guideTitle') },
            description: function () { return t('guideDescription') },
            icon: Artwork,
          }],
        })
      }, 'dsh-shiftnote: sidebar tab type')

      ctx.slots.inject('sidebar.right.pane.tab', function () {
        return ctx.slots.register({ name: 'sidebar.right.pane.tab', key: ID, locale: NS }, Body)
      })

      ctx.slots.inject('sidebar.right.pane.tab.title', function () {
        return ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: ID, locale: NS }, Title)
      })

      // "Agent at work" indicator: a 28px capsule in the header cluster (never
      // over the transcript or composer). Click opens a small draggable
      // popover; when the run ends the capsule checks off and the scratchpad
      // sheet receives the 收工小票 (work slip).
      ctx.slots.inject('conversation.session.header.utilities', function () {
        return ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'dsh-shiftnote-task-card',
          order: -1,
          locale: NS,
        }, TaskCard)
      })
    }

    exports.apply = apply
    exports.inject = ['slots', 'sidebarRightTabs', 'locale']
    // Small, side-effect-free helpers exposed for the offline compatibility
    // tests; they are pure functions over a chat snapshot.
    exports.__compat = { adaptChatSnapshot: adaptChatSnapshot, collectRun: collectRun }
    // Pure handoff helpers used by the local regression tests. They do not
    // expose any browser state or a second write path.
    exports.__test = {
      HANDOFF_TTL_MS: HANDOFF_TTL_MS,
      HANDOFF_TTL_OPTIONS: HANDOFF_TTL_OPTIONS,
      handoffStamp: handoffStamp,
      evaluateHandoff: evaluateHandoff,
      handoffHealthText: handoffHealthText,
      handoffTtlLabel: handoffTtlLabel,
      formatRemaining: formatRemaining,
      handoffHostStatusText: handoffHostStatusText,
      HANDOFF_ROUTE_PATH: HANDOFF_ROUTE_PATH,
      HANDOFF_CACHE_KEY: HANDOFF_CACHE_KEY,
      handoffSourceAvailable: handoffSourceAvailable,
      normalizeHostSnapshot: normalizeHostSnapshot,
      normalizeHostStatus: normalizeHostStatus,
      newHandoffId: newHandoffId,
      readHandoffCache: readHandoffCache,
      writeHandoffCache: writeHandoffCache,
      parseHostHandoffResponse: parseHostHandoffResponse,
      requestHostHandoff: requestHostHandoff,
      publishHostHandoff: publishHostHandoff,
      clearHostHandoff: clearHostHandoff,
      renewHostHandoff: renewHostHandoff,
      buildHandoff: buildHandoff,
      HANDOFF_TEMPLATE_KEY: HANDOFF_TEMPLATE_KEY,
      DEFAULT_HANDOFF_TEMPLATE: DEFAULT_HANDOFF_TEMPLATE,
      validateHandoffTemplate: validateHandoffTemplate,
      readHandoffTemplate: readHandoffTemplate,
      saveHandoffTemplate: saveHandoffTemplate,
      resetHandoffTemplate: resetHandoffTemplate,
      backupKey: backupKey,
      backupSignature: backupSignature,
      readBackups: readBackups,
      addBackup: addBackup,
      todoHasDuplicate: todoHasDuplicate,
    }
    return module.exports
  },
})
