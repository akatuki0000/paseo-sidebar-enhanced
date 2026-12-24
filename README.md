# Devin Sidebar Enhanced for Paseo

Paseo のサイドバーを、プロジェクト・フォルダ・親子セッションの階層表示に置き換えるプラグインです。

Current release: **0.1.0-alpha.43**. Requires Paseo **>=0.21.6 <0.23.0**. Developed and tested primarily on Windows.

## Install / インストール

Paseo の接続先 daemon を確認してから、実際の Paseo CLI (`paseo.cmd` on Windows) で実行してください。

```sh
paseo plugin install git:akatuki0000/paseo-sidebar-enhanced
paseo plugin ls paseo-sidebar-enhanced
```

Windows の標準インストールで `paseo` が Desktop アプリを起動する場合は、同梱 CLI を直接呼び出します。

```powershell
$cli = Join-Path $env:ProgramFiles 'Paseo\resources\bin\paseo.cmd'
& $cli plugin install git:akatuki0000/paseo-sidebar-enhanced
& $cli plugin ls paseo-sidebar-enhanced
```

以下の更新・登録解除コマンドも同様に `& $cli` で実行できます。
Settings → Sidebar → Sidebar view で Devin Sidebar Enhanced for Paseo を選択します。Safe Tabs と併用しないでください。

以前ディレクトリから導入した場合、同じ ID の Git 版を追加する前に旧版の登録解除が必要です。既存の設定を控え、Default ビューに戻してから `paseo plugin remove paseo-sidebar-enhanced` を実行し、上記の Git 版のインストールへ進んでください。登録解除では Paseo のホスト側プラグイン設定が削除されます。引き継ぎたい設定は解除前に控え、再設定してください。

## Updates / 更新

Git から導入すると、Paseo がリポジトリの既定ブランチの新しいコミットを更新候補として扱います。

```sh
paseo plugin update paseo-sidebar-enhanced --check
paseo plugin update paseo-sidebar-enhanced
```

Paseo の Settings → Plugins からも更新の確認・適用ができます。今後の配布は既定ブランチを更新します。

## Features / 機能

- 状態インジケーター、検索・フィルター、プロジェクト／フォルダ階層、ピンと保護。
- タブの非表示・再表示、会話履歴の検索と Markdown / JSON 保存。
- 開いているセッションの変更（増減行数）・実行中タスク・成果物を、右サイドパネルの「アクティビティ」タブに表示。Devin 系ではルール・スキル・MCP の接続状態も表示（表示のみ）。各欄は折りたたみと高さ調整が可能。
- 子セッションとサブエージェントの作成、Devin 親セッションの要約継承。
- 対象の再検証と入力確認付きアーカイブ・完全削除・復元。
- Devin Desktop のフォルダ・親子関係の読み取り同期。
- アクティビティ: 実行フォルダ、実行中のツール・シェルとその中のプログラム、接続（gh CLI のアカウント、Git リモート、DB 用 MCP）などの表示。トークンやパスワードは表示しません。
- Devin の使用状況（日次・週次の残量）の表示。サイドバー上部の「Devin 残量」は Devin のターン完了ごとに更新されます（Paseo 標準の使用状況は数分ごと）。

Devin Desktop の同期は非公開状態データベースを読み取り専用の一時コピーから参照します。形式変更時は同期が使えなくなることがあります。使用状況は、Devin CLI（「Devin CLI」プラグインで選択中の版。なければ NEXT）が保存したログインキー（`credentials.toml`）を使い、Devin 公式サーバー（`https://server.codeium.com`）へ問い合わせて取得します。問い合わせは最短 30 秒間隔で、それより早く更新ボタンを押した場合は直前の結果を表示します。キーは問い合わせのたびに読み、この宛先以外へは送らず、保存・記録・表示もしません。非公開 API のため使えなくなることがあり、その場合は Devin Desktop の保存値を「保存値」と明示して表示します。要約継承は Devin の ACP セッションを使用し、利用量が発生する場合があります。アーカイブ・削除は対象や関連セッションへの影響を確認して実行してください。

## Development / 開発

Node.js 26, npm 11. Run in a separate source checkout.

```sh
npm ci --ignore-scripts
npm run check
npm test
```

The included automated test uses a synthetic fixture and creates a dedicated `.lab/home` directory. Desktop behavior, multi-device scenarios and live Devin summarization require separate end-to-end verification.

[Changelog](CHANGELOG.md) · [Plugin overview](OVERVIEW.md)
