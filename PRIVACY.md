# Privacy Policy — Point of View Point

_Last updated: December 12, 2026_

## English

Point of View Point is a Chrome extension that helps you return to your previous position in your YouTube watch history.

**The extension does not collect, transmit, or share any personal data.**

- Everything the extension remembers is stored locally on your own device, in Chrome's local extension storage (`chrome.storage.local`). Nothing is sent to any server, and the extension contains no analytics or tracking of any kind. The only network request the extension makes is loading the checkpoint's thumbnail image from YouTube's image servers (`i.ytimg.com`) when the popup displays it.
- What is stored locally:
  - The sequence of video IDs that followed the video you clicked in your watch history, the date label of that history section, an approximate scroll depth, and the clicked video's title (shown in the popup) — together, these form the "checkpoint" used to find your place again.
  - If you drop a manual checkpoint from the right-click menu, the sequence of video IDs starting at that entry, its date label, its approximate depth, and that video's title.
  - A continuously updated scroll position for the history page, including the title of the entry at the top of the screen.
  - Your settings (position memory on/off, pruning mode, open-in-new-tab) and simple counters shown in the popup (detected entries, pruned entries).
- Turning position memory **off** deletes the automatically saved checkpoints; a manual checkpoint remains until you clear it from the popup. Uninstalling the extension removes all of its stored data.
- Permissions used:
  - `storage` — to save the checkpoint and settings locally, as described above.
  - `tabs` — to keep the watch-history tab from being discarded automatically while position memory is on, and, when the open-in-new-tab option is on, to open videos in background tabs and manage their mute state until you switch to them.
  - `contextMenus` — to show the "Drop a checkpoint here" item in the right-click menu on the watch history page.
- The extension runs only on the YouTube watch history page (`youtube.com/feed/history`).

Questions or issues: https://github.com/MuraseRyosuke/point-of-view-point/issues

## 日本語

Point of View Point は、YouTube の視聴履歴で元の位置に戻るための Chrome 拡張機能です。

**本拡張機能は、個人データを収集・送信・共有しません。**

- 拡張機能が記憶する情報はすべて、利用者自身の端末内（Chrome のローカルストレージ `chrome.storage.local`）にのみ保存されます。サーバーへの送信は一切行わず、アナリティクスやトラッキングも含みません。唯一のネットワーク取得は、ポップアップでチェックポイントのサムネイルを表示するときに、YouTube の画像サーバー（`i.ytimg.com`）からその画像を読み込むことです。
- ローカルに保存されるもの：
  - 視聴履歴でクリックした動画の「次に並んでいた動画の ID 列」、その日付区分のラベル、おおよそのスクロール深度、クリックした動画のタイトル（ポップアップ表示用。元の位置を見つけるための「チェックポイント」です）
  - 右クリックメニューから手動チェックポイントを置いた場合、その動画から始まる動画 ID 列、その日付区分のラベル、おおよそのスクロール深度、その動画のタイトル
  - 視聴履歴ページのスクロール位置（継続的に更新。画面先頭の動画タイトルを含みます）
  - 設定（位置記憶の ON/OFF、軽量化モード、新しいタブで開くかどうか）と、ポップアップに表示する簡易カウンタ（検出したエントリ数、間引いたエントリ数）
- 位置記憶を **OFF** にすると、自動で保存されたチェックポイントは削除されます。手動チェックポイントは、ポップアップから消すまで残ります。拡張機能をアンインストールすると、保存データはすべて消去されます。
- 使用する権限：
  - `storage` — 上記のチェックポイントと設定をローカルに保存するため
  - `tabs` — 位置記憶が ON の間、視聴履歴タブが自動で破棄されないようにするため、および「新しいタブで開く」が ON のとき、動画をバックグラウンドのタブで開き、切り替えるまでミュートを管理するため
  - `contextMenus` — 視聴履歴ページの右クリックメニューに「チェックポイントをドロップ」を表示するため
- 本拡張機能が動作するのは、YouTube の視聴履歴ページ（`youtube.com/feed/history`）のみです。

お問い合わせ・不具合報告： https://github.com/MuraseRyosuke/point-of-view-point/issues
