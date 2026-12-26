# Changelog

## 0.1.0-alpha.51

- Fix: a new session or Devin child session created in another workspace than the one on screen was not shown; its tab opened out of sight. Its workspace is now shown too.

## 0.1.0-alpha.50

- Fix: the confirmation for archiving a session with sub-agents said that they remain. Paseo archives everything below a session with it; the confirmation now says so, with their number.
- Fix: a sub-agent created after the confirmation was shown was archived along with its parent, or lost it, without having been named. The operation is now refused and has to be confirmed again.

## 0.1.0-alpha.49

- Fix: the 成果物 section of the activity tab kept files that were deleted or moved, and paths an answer named that never existed. Only files the host has are listed now; they are checked when the history changes and every 15 seconds while the section is open. A file that comes back is listed again.
- A file that cannot be checked (no permission, a drive that does not answer, a network path) stays in the list.

## 0.1.0-alpha.48

- Sessions of the "Devin Codemap" provider (`devin-cli-codemap`) of the "Devin CLI" plugin get the Devin features of the sidebar too.

## 0.1.0-alpha.47

- Sessions of the "Devin CLI" plugin (`devin-cli`, `devin-cli-swe-check`) get every Devin feature of the sidebar. Lists, summaries and native forks use the CLI of the channel (NEXT or stable) the session was created with.
- The Devin executable inside Devin Desktop is no longer the default. Without a `devin-acp` command or a Devin ACP Bridge configuration, the installed Devin CLI is used.
- The Devin quota is asked for the login of the channel selected in the "Devin CLI" plugin (NEXT without it).
- Native fork shows the command with the full path of the Devin CLI, for PowerShell.

## 0.1.0-alpha.46

- Fix: background sessions (made by another session and hidden from Paseo's own lists) could not be archived or deleted, and a click on one opened its menu instead of the conversation. They now work like the others; the confirmation says that the session is a background one. Paseo's internal sessions stay excluded.
- The bulk confirmation shows the same notes per session as the single one, such as a running turn that would be stopped.

## 0.1.0-alpha.45

- Fix: with several sessions selected, the bulk archive and delete confirmation pushed its text field and run button out of view. It now opens over the list, only the session names scroll, and it can be cancelled.
- Bulk operations with more than 10 sessions selected say why they do not start; before, the buttons did nothing.

## 0.1.0-alpha.44

- Fix: after a Devin session was closed and opened again, its shell commands could stay missing when Windows had given the old Devin's process id to another program. The session's log is now looked up again every 30 seconds.
- Fix: a command a Devin session is running was not listed at all when its shell could not be found. It is now listed as a running call at once, and as its shell as soon as that is found. Logins are hidden in it too.
- Not confirmed yet with a real Devin command: watching the open sessions for 39 minutes on 2026-12-23 saw none run one.

## 0.1.0-alpha.43

- Activity tab: the session's folder is always shown at the top; press it to copy the path.
- Activity tab: the running tasks include the tool calls that have not finished (read, edit, search, fetch, MCP). Press a shell of a Devin session for its whole command and the programs running inside it (Windows).
- Activity tab: new section "接続": the accounts the `gh` CLI is logged in to, the folder's Git remotes and branch, and the MCP servers that are for a database, with their address and state. Tokens, passwords and the options of addresses are left out. A database a program connects to by itself cannot be seen.
- Logins in the usual spellings (`--token x`, `PASSWORD=x`, `user:password@`) are hidden in the shell commands shown.
- Fix: sessions of `devin-acp` and Devin ACP Bridge showed the generic robot. Paseo has Devin's icon under the id `devin` only; the sidebar and the activity tab now ask for that one.

## 0.1.0-alpha.42

- What is left of the Devin quota is shown at the top of the sidebar ("Devin 残量 日 88% 週 94%"). It is read again after each turn of a Devin session (`devin-acp` and Devin ACP Bridge), while the sidebar is open; press it to read it now.
- The 30-second minimum is shared with Paseo's usage list. Turns that end within it are followed by one read when it is over.
- Paseo's own usage list still changes every few minutes: Paseo offers plugins no way to push a value into it, so the two can differ for a while.

## 0.1.0-alpha.41

- Fix: the Devin usage stayed at an old value until Devin Desktop was started, and Refresh did not change it. Only Devin Desktop's saved copy was read, which changes only while Desktop runs. The current quota is now asked from Devin's own server (`GetUserStatus`, the request the `devin` CLI makes at every start).
- This needs the login key Devin Next saved in `credentials.toml`. It is read for each request, sent only to the fixed address `https://server.codeium.com` (redirects are refused), and never stored, logged or shown. A login for another server is not used.
- The server is asked at most once every 30 seconds; pressing Refresh more often shows the previous result.
- When the server cannot be asked, the saved values are shown, marked "保存値" with the reason. The API is not public and may change.

## 0.1.0-alpha.40

- The checkbox of a session with sessions under it has one more step: everything under it, the session only, only those under it, nothing.

## 0.1.0-alpha.39

- The checkbox of a session with sessions under it goes through three steps: everything under it, the session only, nothing. After a change below it, the next click checks everything again. Folded sessions open when they are checked this way; sessions left out by the search or the state filter are not checked.
- Bulk archive and delete handle children before their parents.

## 0.1.0-alpha.38

- The activity tab lists the shell commands a Devin session is running, in the foreground or the background. Devin does not report them to Paseo, so the host reads them from Devin's own log and processes, without changing anything. Each command has its own process, and a command is listed only while that process exists, so an ended one leaves the list within a few seconds. Windows only. Devin has no way to stop them from here.
- New section, closed at first: the files the session wrote or edited, with added and removed lines in the header and per file. It is counted from the session's history, so it works outside Git, but a file changed by a shell command is not in it.
- New sections for Devin sessions, closed at first: rules, skills and MCP servers, with the ones the session used first. MCP servers show whether the running session is connected to them. Read only; the commands and addresses of MCP servers are not sent to the app.
- Any two open sections can be resized with the divider between them. A height set in alpha.37 is not carried over.

## 0.1.0-alpha.37

- The activity panel moved from the bottom of the session list to a tab of the right side panel, beside Files and Changes. Open it with the アクティビティ button above the session list, the panel's + menu, or the Command Center. The setting that turned the old panel off is gone: close the tab instead.
- Its text size, row height, spacing, and file icons match Paseo's Files tab.
- 実行中のタスク and 成果物 fold on their own, and dragging the line between them resizes them. Both are remembered on this device.
- Outputs open beside the conversation even when another pane, such as a terminal, has the focus. Files with the same name show their folder.
- Fix: sessions whose provider does not report its shells (Devin) showed Paseo's raw "Background work inventory is unavailable". The panel now explains that those shells are not listed.

## 0.1.0-alpha.36

- New "アクティビティ" panel under the session list: the running tasks and the outputs of the open session. It folds, and Settings → 表示 can turn it off.
- Outputs follow the rule Claude's desktop app uses rather than listing every touched file: documents the session created, and local files its answers point to (Markdown links, or a path in code marks), newest first, one row per file, at most 50. Files that were only edited, source code, and internal folders are left out. Pressing one opens it in a Paseo file tab. Only the latest 800 history rows are read, then only what is new.
- Tasks: running child sessions, running sub-agent calls, and the shells and monitors Paseo reports, with a two-step stop where the provider allows it. Devin providers are plugins and have no way to report their shells to Paseo, so those are not listed.
- Session rows start with the provider's icon ("[D]" marks a Devin ACP Bridge session), and sessions shown in a pane of the active workspace are highlighted.

## 0.1.0-alpha.35

- Fix: the parent summary of a Devin child session failed with "Session '…' is already open in another process" whenever Paseo itself had the parent open (an idle parent, or a parent whose chat was just opened). Devin allows one process per session, and the summary read the parent with `session/load` in a second one. In that case the conversation is now read from Paseo's own history (`server/timeline-transcript.ts`, read only) and summarized as before; the parent still receives no prompt. Stopped parents keep using `session/load`.

## 0.1.0-alpha.34

- Devin ACP Bridge (DAB, `devin-dab` / `devin-dab-review`) support. Every Devin feature used to check for the provider id `devin-acp` exactly, so sessions of a profile switched to `devin-dab` lost the Devin folder/parent import, the parent summary, Devin child sessions and the "Devin 子セッションを作成" menu item. A shared list (`DEVIN_PROVIDER_IDS` in `shared/devin.ts`: `devin-acp`, `devin-dab`, `devin-dab-review`) now decides what counts as Devin; the persisted provider must still equal the agent's own provider.
- The parent summary finds the real `devin` executable from the bridge's own `dab.json` (`agent.exe`, in `DAB_STATE_DIR` or `~/.devin-acp-bridge`) when no `devin-acp` provider command is configured; the bridge's provider command itself is a node proxy and cannot be used. `devinCommand` moved to `server/devin-command.ts`.
- The legacy native-fork import passes the parent's own provider instead of a fixed `devin-acp`.
- The profile-instruction injection (alpha.31/32) stays limited to `devin-acp` by default, so a bridge provider, which delivers the profile itself, never gets it twice. If the bridge runs with `deliveryOwner: "external"`, add `devin-dab` to the setting "指示を付けるプロバイダー".
- Tests: the isolated scenarios can run as a bridge provider (`LAB_DEVIN_PROVIDER=devin-dab node tests/isolated.mjs --native-fork-ui --profile`, also `--native-fork`); a unit test covers the provider list, the three session-id forms and the executable lookup. Not verified against a real bridge: the stored form of a `devin-dab` agent (`persistence`) is assumed to be the same as `devin-acp`.

## 0.1.0-alpha.33

- Fix: the new-session composer button (alpha.32) disappeared a moment after it was pressed. Paseo's composer toolbar measures its items and hides one that changes size; the popup list and the changing label did exactly that. There is now one fixed-size pill per profile ("指示: <name>", profiles matching the current model, mode and thinking first); pressing it puts that profile's instructions at the start of the prompt, and the pill of the profile already in the prompt is filled with the accent colour. Pressing another pill replaces the block. The SDK gives composer items no popover (only agent-tab pills have one), so a list cannot be shown from here.

## 0.1.0-alpha.32

- New-session composer button "プロファイル指示を入れる": Paseo's own model picker copies a profile's settings, but a provider without a system-prompt field (Devin over ACP) never receives the profile's system prompt, and the SDK offers no hook to change the first message. When the screen's provider is one of the listed providers, the button lists that provider's profiles that have a system prompt (profiles matching the current model, mode and thinking first) and puts the chosen profile's instructions, in the same `<system_prompt>` block the child-session dialog uses, at the start of the prompt, where it can be read and edited. Choosing again replaces the block instead of stacking it. Plugins cannot read which profile was picked in the model picker, so the profile is chosen again here.
- New setting (Settings → Sidebar Enhanced → プロファイルの指示): the providers that get profile instructions in the first message, comma separated; default `devin-acp`. It drives both the composer button and the child-session / new-session dialog. Paseo's `supportsAppendSystemPrompt` capability flag is not used: plugin ACP providers report it as true without delivering the prompt.

## 0.1.0-alpha.31

- Devin child sessions and new sessions created with a Paseo agent profile now deliver the profile's system prompt. Paseo stores `systemPrompt`, but `devin-acp` (an ACP provider) has no instruction field, so the model never saw it. For `devin-acp` the instructions are placed at the start of the first message as a `<system_prompt>` block (`withProfileInstructions`, client/operations.ts); other providers are untouched, and the profile card says so. An empty task still starts one wait-for-instructions turn. Sessions started from Paseo's own model picker are not affected by this plugin.

## 0.1.0-alpha.30

- Fixed "親の Devin セッションIDを特定できません" when creating a Devin child session or reading Devin classification. Older Devin agents have no `nativeHandle` and store the plain Devin session name as `persistence.sessionId`; only the handle and the plugin-wrapped form were recognized. A new `devinSessionIdOf` accepts all three forms and is used by both the summary handler and the Devin annotation lookup. Unit test added; nothing different is sent to Devin.

## 0.1.0-alpha.29

- Session rename now updates the Paseo agent title through the verified host CLI, so the session tree and existing chat tab show the same name. Saving a legacy device-only alias applies it to the host title and clears the alias after confirmation. Group display names remain device-local.

## 0.1.0-alpha.28

- Added a Paseo agent-profile option to the provider picker for Devin child sessions and independent session creation. Select a saved host profile to automatically apply its provider, model, mode, thinking depth, provider options and system prompt. If the profile has no model, use its provider’s listed default (or first selectable model).
- Manual provider/model selection and the parent settings for Paseo sub-agents remain available.

## 0.1.0-alpha.27

- Successful batch archive and permanent deletion now clear the selection, return to the session tree, and show a completion message; interrupted operations retain their review and results.
- Folder rows use a distinct theme-tinted background and left boundary. Operation pages launched from context menus use a contrasting, theme-tinted surface, with adjusted secondary text colors and visible input fields.

## 0.1.0-alpha.26

- The name editor opens adjacent to the selected session or group, below the row when space permits and above it near the bottom. The editor stays within the sidebar and preserves keyboard focus, Enter to save and Escape to cancel.

## 0.1.0-alpha.25

- Fixed left-click opening for surviving sub-agents whose parent is missing. The hierarchy warning remains visible; the existing child conversation opens normally.
- Preserved conflict and unknown-membership warnings when the parent is also missing, so unresolved session identities remain guarded.

## 0.1.0-alpha.24

- Restored the understated context menu with hover highlighting and destructive-action text color, keeping the confirmation form visually distinct.
- Restored color-coded status-filter labels using the theme state hues, adjusted for legibility against each button background.

## 0.1.0-alpha.23

- Removed the extra button background and outline around session selection checkboxes, retaining the selection mark.
- Reduced expand/collapse and ellipsis row controls to compact 16 px widths (20 px in large-text mode), preserving separate borders and the original actions.

## 0.1.0-alpha.22

- Refreshed the plugin icon with an original navy, cyan, teal and violet branching-session mark. The 256×256 transparent PNG is optimized for small application-icon sizes.

## 0.1.0-alpha.21

- Unified plugin button, menu, checkbox, settings switch and input field appearance with distinct theme-adaptive surfaces and visible borders; improved text contrast in light and dark themes.
- Added a labeled, bordered DELETE / ARCHIVE input and distinct destructive action buttons in the batch review.
- Verified actual batch deletion and control boundaries in isolated light and dark Paseo web UI sessions.

## 0.1.0-alpha.20

- Fixed Git-source installation on Paseo Desktop by deriving API types from the host SDK instead of directly importing the development-only client package. No dependency installation is required by the plugin at runtime.
- Renamed the display name to Devin Sidebar Enhanced for Paseo to reflect its Devin Desktop integration. The plugin ID and Git source are retained for updates and settings continuity.

## 0.1.0-alpha.19 · 2026-12-20

- Devin's quota in the sidebar footer "使用状況": the plugin registers a usage source (server.registerUsageSource, id devin-desktop) that reads the plan cache Devin Desktop keeps in its state database (key windsurf.reactSettings.cachedPlanInfoData:*): daily and weekly remaining %, their reset times, the plan name and the overage balance. Read-only, from a private copy (server/devin-usage.ts). It is as fresh as Devin Desktop's last refresh; no credentials are read or used. The usage panel's own Refresh re-reads the cache.
- A usage source may not name a provider it does not register, so no provider hint is given.
- One-line rows are more compact when the information badge is off (minHeight 27 instead of 34; two-line rows unchanged).

## 0.1.0-alpha.18 · 2026-12-20

- Devin child session: the parent's summary is requested automatically as soon as the page opens (it never overwrites text typed meanwhile; closing the page drops a late answer). "親の要約を作成" makes a new one.
- "親の要約を作成" is a filled accent button (new "primary" tone of the button helper) so it no longer blends into the surroundings.

## 0.1.0-alpha.17 · 2026-12-20

- Devin child session summary now works the way Devin Desktop does it, with standard ACP only (server/devin-summary.ts): the parent's transcript is read through session/load in a `devin acp` process, then handed to a separate `devin acp --agent-type summarizer` session ("Output a summary from the following messages:" + "=== MESSAGE N - Role ===" blocks, 8 KB per message, 200 KB total, summary cut at 16 KB). The parent receives no prompt and gets no extra turn; it can be idle, closed or in error (not running). The button is "親の要約を作成". Cost: one summarizer prompt.
- The `devin` command comes from the Paseo provider config (agents.providers["devin-acp"].command), or PASEO_SBE_DEVIN_CMD (JSON array, used by the tests with tests/fake-devin.mjs).
- Verified with a synthetic ACP agent; against the real devin.exe only `initialize` was checked (loadSession: true, protocol 1). The real session/load and summarizer run are not verified.

## 0.1.0-alpha.16 · 2026-12-20

- Closing the details page (or any page's back/close button) now closes the right-click menu instead of showing it again.
- Archive and permanent delete no longer refuse for reasons other than a deliberate pin / terminal protection, an unknown or conflicting target, or an internal/background session. An open tab, a running turn, a parent, sub-agents that remain, or a session not yet stopped or archived are shown as red notes on the confirmation page instead ("このセッションのタブが開いています", "実行中の処理があります。中断されます", "サブエージェントN件が残ります", "保管前のまま完全に削除します"). The typed confirmation (ARCHIVE / DELETE) is still required. Delete works on a session that is not archived yet.
- Do NOT close an agent's tab to "make room" for archive/delete: Paseo archives an agent when its tab is closed. The plugin leaves tabs alone.
- Devin child session: an empty summary is no longer sent silently. The first press of "新規作成を確定" warns; a second press creates without a summary. The block now starts with "親セッション: <name>（Paseo ID: …）" so the child can name its parent.

## 0.1.0-alpha.15 · 2026-12-20

- Paseo 0.22.1 compatibility: the manifest required exactly Paseo 0.21.6, so the auto-updated 0.22.1 refused to load the plugin. It now requires ">=0.21.6 <0.23.0". All isolated scenarios pass against the installed 0.22.1; the SDK types still come from 0.21.6.
- "＋" no longer sends a keyboard shortcut. It calls the public navigation.openProject(ProjectRef), the same call Atrium's "start chat" row uses, and shows Paseo's own new-chat screen for the project. This is the project's "新しいワークスペース" screen, not the Ctrl+Shift+A new-agent tab of the current workspace.
- Permanent delete / archive of a sub-agent: a finished sub-agent can be archived and deleted on its own. Before, the parent had to be closed and archived (an idle parent blocked everything), and an archived sub-agent whose parent was not archived got a "親不明" warning that blocked delete. Now only a parent that is still working (turn, permission, background work) protects it; "親不明" is informational. The open-tab message names the remedy.
- Details / dialog pages float over the list at full size instead of being squeezed above it; labels are larger.

## 0.1.0-alpha.14 · 2026-12-20

- Sub-agents and Devin child sessions are now told apart. A session row counts only real Paseo sub-agents (sessions Paseo reports with a parent); Devin child sessions (and manually set parents) are plain hierarchy and are not counted. Group rows still count everything below them.
- Row indicator: [main state dot] [running/total] [combined sub-agent state dot]. The words "サブ 稼働" / "INPUT n" / "ERR n" follow the "状態文字" display setting; with it off only "n/m" remains.
- "＋" now opens Paseo's own new-agent screen (the Ctrl+Shift+A one: profile, model, thinking) for that project: it opens the project's workspace and then presses the Paseo shortcut. The simple built-in dialog stays in the right-click menu ("新規セッション（簡易ダイアログ）").
- "Native Fork" is replaced by "Devin 子セッションを作成": an independent session (not a sub-agent) whose first message carries the parent's summary in Devin's own <parent_session_context> format. The summary is requested from the parent (one extra turn in the parent, only while it is idle) via RPC devin.summarize, or typed by hand; it can be edited before creating. The child is shown below its parent.
- Rows of a child session show the badge "子" (sub-agent: "サブ").

## 0.1.0-alpha.13 · 2026-12-20

- Devin Desktop sync: the sidebar now reads Devin Desktop's own per-session folder and parent (fork) classification (a read-only snapshot copy of its app state; the original is never opened) and shows the same folders and the same hierarchy. Paseo sub-agents keep their Paseo parent; local folder/parent settings still override. Tools → "Devin 同期" reloads it.
- New "＋" button on project / group / folder / host rows opens a new empty agent in that project's working folder, with Provider, Model, thinking depth and mode to choose (like Paseo's own new-agent screen). Leave the instruction empty to get only the chat screen; the new tab opens.
- Sessions of the same level are ordered by last activity, newest first (setting "最終実行順", on by default; off restores the saved manual order).
- Rows show "稼働 running/total" for everything below them, plus INPUT / ERR counts when present.
- Details and the new-session dialog show the working folder again (the folder field had been dropped from the projection).

## 0.1.0-alpha.12 · 2026-12-19

- Resume now works for sessions whose provider status is "error" (shown as CLOSED), which is what stopped Devin sessions report. It closes the menu at once and shows the result (green on success, red with the reason otherwise).
- Right-click menu closes after every action (up/down excepted so you can repeat).
- "子セッション" is now "サブエージェント" everywhere (menu, dialogs, badges, settings).
- Native Fork accepts a stopped ("closed" or "error") Devin parent and explains the real reason when it refuses (running, archived, busy, …).
- Folders: classify any session into a plugin-side folder (right-click → フォルダへ移動; applies to the whole selection when several are selected). Sub-agents follow their parent into the folder. Folders are per device and do not change Paseo.
- Parent assignment: right-click → 親（分岐元）を設定 puts a session under any other session of the same host, so Devin forks that Paseo lists as siblings can be shown as a hierarchy.

## 0.1.0-alpha.11 · 2026-12-19

- Rename → Cancel (or Escape) now closes the menu instead of returning to it.
- Hover a row for one second to see the full session name in a tooltip.
- Details: the full session name wraps (no truncation) and the project folder is shown.
- New right-click items: "セッションを再開" for stopped sessions (reopens the provider session) and "新規セッションを開始" on group, project and workspace rows (a new top-level session in the workspace of the most recently active session below that row, using its provider, model and mode; confirm dialog first).
- Reorder rows by drag and drop (onto a sibling, before it) as well as 上へ/下へ.
- While tab-order sync is on, tabs decide the order of rows that have a tab; a tree move then explains this instead of doing nothing. (The plugin SDK cannot place a tab at an index, so tree → tab reordering is not possible.)

## 0.1.0-alpha.10 · 2026-12-19

- The floating menu (right-click and ⋯) closes on a click anywhere outside it, including outside the sidebar, and on Escape. Clicking ⋯ again toggles it.
- Rename: a single text box prefilled with the current name and fully selected (type to replace, or click to edit part). Enter saves, Escape cancels. Text boxes now have a contrasting background and accent border everywhere.
- Sessions never opened since install are no longer shown as ERROR: ERROR now means an unread error (same rule as Paseo's own sidebar); a stored error that was already seen is CLOSED.

## 0.1.0-alpha.9 · 2026-12-19

- Right-click a session row for the floating session menu (the ⋯ button opens the same menu). Sessions can now be renamed (display name, this device only).
- Filter and tool buttons are smaller and tinted by state.
- Child summaries use RUN / INPUT / ERR / BG / DONE instead of single kanji.
- Permanent delete and archive now say exactly why they were refused (pinned, protected, tab still open, conflict). A hidden tab counts as open; archived sessions can close it from the dialog and re-check.
- Settings → Plugins → Sidebar Enhanced screen; plugin page gets screenshots, an overview and this changelog.

# 0.1.0-alpha.2 · 2026-12-19 隔離試験追補

[最新の比較結果と試験手順](SAFE_TABS_REPORT.md) を優先。alpha.1 は src/ 配置で公式コンパイル不可。alpha.2 は client/ に修正し、Windows で公式ホストのコンパイル・登録・Web 表示・Default 復帰・無効化を実証。Safe Tabs 1.0.5 の非表示印を読み取るフィルターを追加。既定キーの競合を再現。F20 単独は BLOCKED。本番未変更。

以下は初回調査時点の記録。
# 0.1.0-alpha.1 · 2026-12-19

- 公式 0.21.6 SDK の独立 sidebar view を追加。
- PJ / WS ツリー、状態集計、検索、ピン、選択確認と実行禁止ポリシーを追加。
- Safe Tabs、履歴操作、子生成は BLOCKED。実機未導入。



# 0.1.0-alpha.3

- 単体でのタブ非表示・通常行からの再表示を追加。
- 公式SDKのフォーカス・パネル・ショートカット機能と、0.21.6 固定のWebイベント処理を使用。
- 非表示状態を端末別に保存。Agentのメタデータへ書き込みなし。

# 0.1.0-alpha.4

- 三点リーダーから選択対象の操作メニューを表示。内部IDは詳細ページへ整理。
- RUN / INPUT / ERROR / TURN END / CLOSED / UNKNOWN などに色・形を伴う状態インジケーターを追加。
- 公式 SDK の親指定・既存 Workspace 指定での子セッション生成を実装。Provider/Model/Mode/Thinking を事前確認し、明示的な確定で作成。
- アーカイブ・完全削除は別々のプレビューを用意。対象IDと状態を表示し、安全性未保証の実行を拒否。
- プラグインアイコン PNG と説明文を追加。

# 0.1.0-alpha.5
- 個別の葉のアーカイブと保管済み葉の完全削除を追加。
- 保管一覧、明示確認、サーバ側再検証、使い捨てトークン、公式CLI経由の削除を追加。

# 0.1.0-alpha.6

- 保管セッションから本体のアーカイブ解除画面を開く。
- Ctrl/Shift選択、一括確認・順次操作・失敗中止を追加。
- 公式新規子作成イベントからの背景タブ生成、タブ順からツリーへの同期。
- ホスト共有保護、任意グループ、表示名、手動順序、情報バッジ・インデント・状態文字設定。
- 本文検索とテキストMD/JSONエクスポート。
- Native Forkの対応調査を記録。公開APIが確認できないため無効。

# 0.1.0-alpha.7

- F18: Devin Native Fork（半手動）。Devin CLI の /fork で作った新IDを入力し、公式CLI agent import で同一Workspaceの子として登録。未保管・停止済みの親のみ、確認トークン60秒、FORK入力、実行後に親の不変を検証。
- index.client.tsx の JSX 閉じタグ不整合を修正。
- 合成Providerの隔離試験のみ PASS。実Devin・Windows Desktop実機は未検証。

# 0.1.0-alpha.8

- デザイン刷新（機能・保存形式は alpha.7 と同一）。文字階層、枠付きチップ、見出し付きの区分（状態フィルタ／ツール／表示設定）、表示設定パネルの表示・動作分割、破壊的操作の赤枠分離、選択行の強調線、警告・エラー帯、セッション一覧パネル・復元画面のカード化、アイコン刷新、プラグイン説明文の更新。
- 全隔離試験 PASS（型検査・npm test・isolated 既定・fork・fork UI）。
