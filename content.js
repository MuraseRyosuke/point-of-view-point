// Point of View Point
// （旧名 YT History Anchor。Cornelius の楽曲名から命名）
//
// YouTube の視聴履歴ページ (youtube.com/feed/history) で、動画を
// 開いて「戻る」を押したときに、元の位置まで自動で読み込みを進めて
// 戻るための拡張機能。履歴は無限スクロールで DOM が入れ替わるため、
// ピクセル位置ではなく「クリックした動画の次に並んでいた動画 ID の
// 並び」をアンカーにする。
//
// 設計の要点:
//   - 位置記憶は既定で OFF。ON の間だけ保存も復元も行い、OFF に
//     すると保存済みアンカーは消去する。ON にした瞬間も以前の
//     アンカーは消去し、そこからだけを覚える。
//   - 目印は3種類。クリックのチェックポイント (CLICK_KEY) は動画を
//     クリックした瞬間に「次の動画最大6件の並び＋日付セクション＋
//     概算の深さ＋クリックした動画のタイトル」を保存する。前回の位置
//     (STORAGE_KEY) はスクロール中の先頭エントリからの並びを随時
//     保存する。手動チェックポイント (MANUAL_KEY) は右クリックで
//     明示的に置く。キーを分けるのは、スクロール保存がクリック保存を
//     上書きして復元が起動しなくなる事故（v0.12 で確認）への対策。
//   - クリックのチェックポイントにだけ有効期限（2時間）があるのは、
//     役割が「いま開いた動画から戻るための短期の帰り道」だから。
//     期限がないと、古いクリック位置が新しいスクロール位置より
//     優先され続けて、ボタンの行き先が実感とずれる。2時間という
//     数字自体は「同じ作業の続き」とみなせる範囲の目安で、長めの
//     動画を見て戻るには十分で、翌日に持ち越すほどは長くない。
//     長く残したい目印は手動チェックポイント（失効なし）の役割。
//   - ポップアップの「チェックポイントに戻る」の優先順位は
//     手動 → 期限内のクリック → 前回の位置。ポップアップには
//     その行き先のタイトルとサムネイルを表示する（サムネイルは
//     動画 ID から YouTube の画像サーバーで取得する。拡張機能が
//     行う唯一の外部取得）。
//   - 復元はラウンド制（最大3周）: 探索してワープし、着地が約7秒
//     保持されるまで成功としない。YouTube が DOM を作り直して着地が
//     消えたら、現在の DOM から探索し直す。
//   - 自動復元の起動は「同じタブでの戻り」と「破棄されたタブの
//     再読み込み」だけ。新しいタブで開き直した場合や手動リロード
//     では自動復元せず、チェックポイントはポップアップのボタンに
//     残す（v0.22.2）。
//   - タブ破棄への対策: ON の間は background 経由でこのタブを
//     autoDiscardable=false にする。それでも破棄された場合は
//     document.wasDiscarded を検知して復元する。アンカーは
//     chrome.storage.local にあるため破棄されても消えない。
//   - 軽量化（DOM の間引き）は既定で OFF。間引いた範囲はその
//     セッション中ずっと空白になる（YouTube に上方向の再描画が
//     ない）ため、使う場合だけポップアップで opt-in する。
//   - UI はポップアップが担う。ページ内は復元中だけ小さなピルを
//     出し、ツールバーのバッジとツールチップがその代替になる。
//     復元はピルの×、ポップアップの中止ボタン、Esc キーで
//     中止できる（目印は消えず、ボタンから再試行できる）。
//     状態は STATUS_KEY に書き、ポップアップが表示する。
//   - 「新しいタブで開く」(NEWTAB_KEY、任意・既定 OFF): ON の間、
//     履歴での通常クリックは履歴タブを残したまま、動画を
//     バックグラウンドタブで開く（background 経由で開き、切り替える
//     までミュートする）。そもそも履歴タブが遷移しないので、位置を
//     失う事故自体が起きにくくなる。この開き方でドロップした
//     チェックポイント (viaNewTab) は自動復元には使わず、ポップ
//     アップのボタンで戻る専用にする（履歴タブ側で遷移して戻って
//     きても飛ばない）。
//   - 手動チェックポイント (MANUAL_KEY): 履歴エントリの右クリック
//     メニューから明示的にドロップする目印。失効はなく、位置記憶の
//     ON/OFF 切り替えでも消えない（ブックマーク扱い）。自動復元には
//     使わず、ポップアップのボタンからの復元でのみ最優先で使う。
//   - 履歴エントリは yt-lockup-view-model 要素（v0.11 で実測）。
//     日付セクションは ytd-item-section-renderer で、「今日」「昨日」
//     は絶対日付に直してから保存する。
//
// 変更履歴は README.md を参照。


'use strict';

(() => {
  const STORAGE_KEY = 'ythAnchorV1';
  const CLICK_KEY = 'povpClickAnchorV1'; // クリックアンカー専用（v0.12）
  const CLICK_TTL_MS = 2 * 60 * 60 * 1000; // クリックアンカーの有効期限
  const ENABLED_KEY = 'povpEnabledV1';
  const MANUAL_KEY = 'povpManualAnchorV1'; // 手動チェックポイント（失効なし）
  const NEWTAB_KEY = 'povpNewTabV1';       // 動画を新しいタブで開く（既定 OFF）
  const PRUNE_KEY = 'povpPruneModeV1'; // 'off' | 'safe' | 'strong'（既定 'off'。間引きした区間はリロードまで空白になるため）
  const STATUS_KEY = 'povpStatusV1';   // ポップアップ表示用の最新状態 { text, at }
  const STATS_KEY = 'povpStatsV1';     // ポップアップ表示用の件数 { detected, pruned, at }
  const SEQ_LEN = 6;               // アンカーとして覚える連続動画IDの数
  const MAX_LOAD_ATTEMPTS = 200;   // 自動読み込みの安全上限（回）
  const LOAD_WAIT_MS = 650;        // 追加読み込みの待ち間隔 (ms)
  const MAX_RESTORE_ROUNDS = 3;    // 着地が壊れた場合に探索をやり直す上限（周）
  const SETTLE_CHECKS = 12;        // 着地後の見張り回数（600ms 間隔 ≒ 7秒）
  const PRUNE_MIN_ENTRIES = 1500;  // 'safe'：通常の閲覧中に軽量化を始める件数（安全弁）
  const PRUNE_KEEP_ABOVE = 500;    // 'safe'：通常の閲覧中に画面の上に残しておくエントリ数
  const PRUNE_MIN_STRONG = 250;    // 'strong'：軽量化を始める件数
  const PRUNE_KEEP_STRONG = 80;    // 'strong'：画面の上に残しておくエントリ数
  const RESTORE_KEEP_TAIL = 150;   // 復元の探索中に残しておく末尾のエントリ数

  let restoring = false;
  let restoreCancelRequested = false; // 復元の中止依頼（ピル／ポップアップ／Esc）
  let navFinishCount = 0;          // yt-navigate-finish の発火回数（初回は初期表示）
  let enabled = false;             // 既定は OFF。storage から読み込んで確定する
  let openInNewTab = false;        // 既定は OFF。storage から読み込んで確定する
  let lastContextAnchor = null;    // 右クリックされたエントリから作った手動アンカー候補
  let lastShelfHref = null;        // 棚フォールバックで拾った動画リンクの URL
  let lastShelfTitle = null;       // 棚フォールバックで拾った動画タイトル（取れた場合）
  let lastShelfVideoId = null;     // 棚フォールバックで拾った動画 ID
  let pruneMode = 'off';           // 既定は 'off'。storage から読み込んで確定する
  let prunedTotal = 0;             // このページで軽量化した件数
  let pruneStatusShown = false;
  let lastEntryCount = -1;         // 検出エントリ数の前回値（統計の書き込み用）

  const isHistoryPage = () => location.pathname === '/feed/history';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- 履歴エントリの取得 ----------

  // 履歴エントリの要素。現在の履歴ページでは yt-lockup-view-model が
  // 本命（v0.10 のプローブで実測）。旧来の形も候補に残す。
  const ENTRY_SELECTORS =
    'yt-lockup-view-model, ytd-video-renderer, ytd-rich-item-renderer, ytd-playlist-video-renderer';

  function idFromLink(a) {
    try {
      const url = new URL(a.href, location.origin);
      const v = url.searchParams.get('v');
      if (v) return v;
      const m = url.pathname.match(/\/shorts\/([\w-]{6,})/);
      return m ? m[1] : null;
    } catch {
      return null;
    }
  }

  // エントリ要素内にある動画IDを、重複を除いて出現順に返す。
  // 通常のエントリは1つだけだが、ショート棚のように1要素に
  // 複数のショートが並ぶ場合は複数返る。
  function idsOf(entry) {
    const ids = [];
    const seen = new Set();
    for (const a of entry.querySelectorAll(
      'a[href*="watch?v="], a[href*="/shorts/"]'
    )) {
      const id = idFromLink(a);
      if (id && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    return ids;
  }

// ポップアップ表示用の動画タイトル。取れなければ null。
// 長すぎるタイトルは保存時に切り詰める（表示は CSS でも省略する）。
  function cleanTitle(s) {
    if (!s) return null;
    const text = String(s).replace(/\s+/g, ' ').trim();
    return text ? text.slice(0, 120) : null;
  }

  function titleOf(el) {
    if (!el || !el.querySelector) return null;
    const selectors = [
      'a#video-title',
      '#video-title-link',
      '#video-title',
      'h3 a',
      '.yt-lockup-metadata-view-model__title',
    ];
    for (const sel of selectors) {
      const n = el.querySelector(sel);
      if (!n) continue;
      const text =
        cleanTitle(n.getAttribute && n.getAttribute('title')) ||
        cleanTitle(n.textContent);
      if (text) return text;
    }
    return null;
  }

  function getEntries() {
    const out = [];
    for (const el of document.querySelectorAll(ENTRY_SELECTORS)) {
      // 棚のように複数IDを含む要素は、IDごとにエントリとして展開する
      for (const id of idsOf(el)) out.push({ el, id });
    }
    return out;
  }

  // エントリが属する日付セクションのラベル。
  // 同じ並びが複数回現れたときの判別に使う。取れなければ null。
  // 「今日」「昨日」は読んだ時点の日付（○月○日）に正規化して返す。
  // 保存時と復元時で相対ラベルがずれても、絶対日付なら一致させられる。
  function sectionLabelOf(el) {
    const section = el.closest('ytd-item-section-renderer');
    if (!section) return null;
    const title = section.querySelector(
      'ytd-item-section-header-renderer #title, #header #title'
    );
    const text = title ? title.textContent.trim() : '';
    return text ? normalizeSectionLabel(text) : null;
  }

  const MONTH_NAMES = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };

  function normalizeSectionLabel(text) {
    const md = text.match(/(\d{1,2})月(\d{1,2})日/);
    if (md) return `${Number(md[1])}月${Number(md[2])}日`;
    const fmt = (d) => `${d.getMonth() + 1}月${d.getDate()}日`;
    const now = new Date();
    if (text.includes('今日') || /today/i.test(text)) return fmt(now);
    if (text.includes('昨日') || /yesterday/i.test(text)) {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      return fmt(y);
    }
    const en = text.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})/);
    if (en && MONTH_NAMES[en[1].slice(0, 3).toLowerCase()]) {
      return `${MONTH_NAMES[en[1].slice(0, 3).toLowerCase()]}月${Number(en[2])}日`;
    }
    return text;
  }

  // ---------- 保存 / 読み出し ----------

  function save(anchor, key = STORAGE_KEY) {
    try {
      chrome.storage.local.set({ [key]: anchor });
    } catch {
      /* 拡張の再読み込み直後などは黙って諦める */
    }
  }

  function load(key = STORAGE_KEY) {
    return new Promise((res) => {
      try {
        chrome.storage.local.get(key, (r) => res(r[key] || null));
      } catch {
        res(null);
      }
    });
  }

  function clearClickAnchor() {
    try {
      chrome.storage.local.remove(CLICK_KEY);
    } catch {
      /* 同上 */
    }
  }

  // ポップアップ表示用の状態書き込み（旧トーストの代わり）
  // kind はポップアップ側のドット表示用：'searching' | 'restored' |
  // 'failed' | 'saved' | 'info'
  function setStatus(text, kind) {
    try {
      chrome.storage.local.set({
        [STATUS_KEY]: { text, at: Date.now(), kind: kind || 'info' },
      });
    } catch {
      /* 同上 */
    }
  }

  // 多言語対応（_locales）。ブラウザの表示言語に追従する
  function t(key, subs) {
    try {
      return chrome.i18n.getMessage(key, subs) || key;
    } catch {
      return key;
    }
  }

  // 復元中はツールバーアイコンに印を出す（background 経由）。
  function notifyRestoring(active) {
    try {
      chrome.runtime.sendMessage({ type: 'povp-restoring', active: !!active });
    } catch {
      /* 同上 */
    }
  }

  // 復元中だけページ内に出す小さな合図（ピル）。普段はページ内に何も
  // 出さないが、復元中はページが自動でスクロール・ワープするため、
  // その間だけ理由を表示する。シャドウ DOM で周囲のスタイルと隔離し、
  // コスメティックフィルタに隠された場合はツールバーのバッジが受け持つ。
  let pillHost = null;
  let pillTextEl = null;
  function showPill(text) {
    try {
      if (!pillHost) {
        pillHost = document.createElement('div');
        pillHost.style.cssText =
          'position:fixed;top:14px;left:50%;transform:translateX(-50%);' +
          'z-index:2147483647;pointer-events:none;';
        const shadow = pillHost.attachShadow({ mode: 'closed' });
        const style = document.createElement('style');
        style.textContent =
          '.pill{display:flex;align-items:center;gap:8px;' +
          'background:rgba(18,18,20,0.88);color:#fff;' +
          'font:13px/1.4 system-ui,-apple-system,sans-serif;' +
          'padding:8px 8px 8px 14px;border-radius:999px;' +
          'box-shadow:0 4px 16px rgba(0,0,0,0.35);}' +
          '.dot{width:8px;height:8px;border-radius:50%;' +
          'background:#1b7fd4;flex:none;animation:pulse 1.1s ease-in-out infinite;}' +
          '@keyframes pulse{0%,100%{opacity:1}50%{opacity:0.35}}' +
          '.cancel{pointer-events:auto;flex:none;width:24px;height:24px;' +
          'border:0;border-radius:50%;background:rgba(255,255,255,0.14);' +
          'color:#fff;font-size:14px;line-height:1;cursor:pointer;' +
          'display:flex;align-items:center;justify-content:center;padding:0;}' +
          '.cancel:hover{background:rgba(255,255,255,0.28);}';
        const wrap = document.createElement('div');
        wrap.className = 'pill';
        const dot = document.createElement('span');
        dot.className = 'dot';
        pillTextEl = document.createElement('span');
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'cancel';
        cancelBtn.textContent = '×';
        cancelBtn.title = t('popupCancelRestore');
        cancelBtn.setAttribute('aria-label', t('popupCancelRestore'));
        cancelBtn.addEventListener('click', () => {
          restoreCancelRequested = true;
        });
        wrap.append(dot, pillTextEl, cancelBtn);
        shadow.append(style, wrap);
        document.documentElement.appendChild(pillHost);
      }
      pillTextEl.textContent = text;
      pillHost.style.display = '';
    } catch {
      /* 合図が出なくても復元自体は続ける */
    }
  }
  function hidePill() {
    try {
      if (pillHost) pillHost.style.display = 'none';
    } catch {
      /* 同上 */
    }
  }

  // ポップアップ表示用の件数書き込み
  function writeStats(detected) {
    try {
      chrome.storage.local.set({
        [STATS_KEY]: { detected, pruned: prunedTotal, at: Date.now() },
      });
    } catch {
      /* 同上 */
    }
  }

  function loadEnabled() {
    return new Promise((res) => {
      try {
        chrome.storage.local.get(ENABLED_KEY, (r) => res(!!r[ENABLED_KEY]));
      } catch {
        res(false);
      }
    });
  }

  function loadPruneMode() {
    return new Promise((res) => {
      try {
        chrome.storage.local.get(PRUNE_KEY, (r) => {
          const v = r[PRUNE_KEY];
          res(v === 'safe' || v === 'strong' ? v : 'off');
        });
      } catch {
        res('off');
      }
    });
  }

  function loadNewTab() {
    return new Promise((res) => {
      try {
        chrome.storage.local.get(NEWTAB_KEY, (r) => res(!!r[NEWTAB_KEY]));
      } catch {
        res(false);
      }
    });
  }

  // ポップアップや別タブでの切り替えに追従する
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[ENABLED_KEY]) {
        enabled = !!changes[ENABLED_KEY].newValue;
        notifyProtection();
      }
      if (changes[PRUNE_KEY]) {
        const v = changes[PRUNE_KEY].newValue;
        pruneMode = v === 'safe' || v === 'strong' ? v : 'off';
      }
      if (changes[NEWTAB_KEY]) {
        openInNewTab = !!changes[NEWTAB_KEY].newValue;
      }
    });
  } catch {
    /* storage が使えない環境では何もしない */
  }

  // このタブを自動破棄の対象から外すかどうかを background に伝える。
  // 対象にするのは「位置記憶 ON」かつ「履歴ページにいる間」だけ。
  function notifyProtection() {
    try {
      chrome.runtime.sendMessage({
        type: 'povp-protect',
        protect: enabled && isHistoryPage(),
      });
    } catch {
      /* background がいない場合は何もしない（復帰側の対策で拾う） */
    }
  }

  // ---------- ポップアップからの依頼 ----------

  // ページ内には UI を置かない（v0.19）。ON/OFF と設定はポップアップが
  // storage 経由で切り替え、「前回の位置に戻る」だけはメッセージで
  // このスクリプトに依頼する。
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg) return;
      // 右クリックメニューからの手動ドロップ依頼（background 経由）。
      // 直前の contextmenu で控えたエントリを、そのまま手動
      // チェックポイントとして保存する。位置記憶の ON/OFF は問わない
      // （本人が明示的にドロップするブックマーク扱いのため）。
      if (msg.type === 'povp-drop-manual') {
        if (!isHistoryPage() || !lastContextAnchor) {
          sendResponse({ ok: false, reason: 'no-target' });
          return;
        }
        save({ ...lastContextAnchor, savedAt: Date.now() }, MANUAL_KEY);
        setStatus(t('statusManualSaved'), 'saved');
        sendResponse({ ok: true });
        return;
      }
      // ポップアップの中止ボタンからの依頼
      if (msg.type === 'povp-cancel-restore') {
        restoreCancelRequested = true;
        sendResponse({ ok: true });
        return;
      }
      if (msg.type !== 'povp-resume') return;
      (async () => {
        if (!isHistoryPage()) {
          sendResponse({ ok: false, reason: 'not-ready' });
          return;
        }
        // 手動チェックポイントがあれば最優先（明示的にドロップした
        // 目印なので、位置記憶が OFF でもボタンの一押しで戻れる）。
        const manual = await load(MANUAL_KEY);
        if (manual && manual.ids && manual.ids.length) {
          const ok = await restore(manual);
          sendResponse({ ok });
          return;
        }
        if (!enabled) {
          sendResponse({ ok: false, reason: 'not-ready' });
          return;
        }
        // ポップアップのボタンからは、クリックアンカーが新鮮なら
        // そちらを優先する（タブを開き直したケースで使う）。
        // 自動復元と違い、成功してもアンカーは消さない。
        let anchor = await load();
        const clickAnchor = await load(CLICK_KEY);
        if (
          clickAnchor &&
          clickAnchor.ids &&
          clickAnchor.ids.length &&
          Date.now() - (clickAnchor.savedAt || 0) < CLICK_TTL_MS
        ) {
          anchor = clickAnchor;
        }
        if (!anchor || !anchor.ids || !anchor.ids.length) {
          sendResponse({ ok: false, reason: 'no-anchor' });
          return;
        }
        const ok = await restore(anchor);
        sendResponse({ ok });
      })();
      return true; // 非同期で応答する
    });
  } catch {
    /* runtime が使えない環境では何もしない */
  }

  // ---------- アンカーの記録 ----------

  // ショート棚など、既知のエントリ要素の外にある動画クリック用の
  // フォールバック。Shadow DOM の中にある要素は通常の closest では
  // 辿れない（イベントの対象がホストに付け替わる）ため、
  // composedPath から実要素を拾い、「その位置より後ろの最初の
  // エントリ」から始まる並びをアンカーにする。保存できたら true。
  function tryShelfAnchor(ev) {
    let node = null;
    let hasVideoLink = false;
    let crossesShadow = false;
    lastShelfHref = null;
    lastShelfTitle = null;
    lastShelfVideoId = null;
    try {
      const path = ev.composedPath ? ev.composedPath() : [];
      for (const n of path) {
        if (!n || n.nodeType !== 1) continue;
        if (
          n.tagName === 'A' &&
          /watch\?v=|\/shorts\//.test(n.getAttribute('href') || '')
        ) {
          hasVideoLink = true;
          if (!lastShelfHref && n.href) {
            lastShelfHref = n.href;
            lastShelfVideoId = idFromLink(n);
            lastShelfTitle =
              cleanTitle(n.getAttribute('title')) ||
              cleanTitle(n.getAttribute('aria-label'));
          }
        }
        if (n.getRootNode && n.getRootNode() instanceof ShadowRoot) {
          crossesShadow = true;
        }
        // document に属する最初の要素（Shadow DOM ならホスト、
        // 通常ならクリック対象そのもの）を位置の基準にする
        if (!node && n.getRootNode() === document) node = n;
      }
    } catch {
      return false;
    }
    if (!node) node = ev.target;
    if (!node || node.nodeType !== 1) return false;
    // 対象を絞る：動画リンクを含むクリック、Shadow 境界をまたぐ
    // クリック、履歴リストの中でのクリックだけを受け付ける
    const inList = !!node.closest('ytd-section-list-renderer');
    if (!hasVideoLink && !crossesShadow && !inList) return false;

    const entries = getEntries();
    if (!entries.length) return false;
    let idx = entries.findIndex((e) => {
      if (e.el === node || e.el.contains(node)) return true;
      return !!(
        node.compareDocumentPosition(e.el) & Node.DOCUMENT_POSITION_FOLLOWING
      );
    });
    let ids;
    let anchorIdx;
    if (idx >= 0) {
      ids = entries.slice(idx, idx + SEQ_LEN).map((e) => e.id);
      anchorIdx = idx;
    } else {
      // 後ろにエントリが無い場合は手前の並びで代用（末尾クリックと同じ）
      anchorIdx = Math.max(0, entries.length - SEQ_LEN);
      ids = entries.slice(anchorIdx).map((e) => e.id);
    }
    if (!ids.length) return false;
    if (enabled) {
      save(
        {
          ids,
          kind: 'click-shelf',
          section: sectionLabelOf(entries[anchorIdx].el),
          approxIndex: anchorIdx,
          savedAt: Date.now(),
          ...(lastShelfVideoId ? { videoId: lastShelfVideoId } : {}),
          ...(lastShelfTitle ? { title: lastShelfTitle } : {}),
          // 新しいタブで開くクリックなら、ボタンで戻る専用の目印にする
          ...(openInNewTab && isPlainClick(ev) && lastShelfHref
            ? { viaNewTab: true }
            : {}),
        },
        CLICK_KEY
      );
      console.info('[Point of View Point] shelf anchor saved:', ids.length, 'ids');
      setStatus(t('statusSaved'), 'saved');
    }
    return true;
  }

  // 修飾キーなしの通常クリックかどうか。中クリックや Cmd+クリックは
  // ブラウザ標準の「新しいタブで開く」に任せる。
  function isPlainClick(ev) {
    return (
      ev.button === 0 &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.shiftKey &&
      !ev.altKey
    );
  }

  // 動画をバックグラウンドタブで開くよう background に依頼する
  function openVideoInBackground(url) {
    try {
      chrome.runtime.sendMessage({ type: 'povp-open-tab', url });
    } catch {
      /* background がいない場合は何もしない */
    }
  }

  // 動画リンクのクリック（キャプチャ段階で拾うので SPA 遷移前でも記録できる）
  document.addEventListener(
    'click',
    (ev) => {
      if (!isHistoryPage()) return;
      if (!enabled && !openInNewTab) return;
      const link = ev.target.closest(
        'a#thumbnail, a#video-title, a[href*="watch?v="], a[href*="/shorts/"]'
      );
      if (!link) {
        // 棚の中のショート等、通常経路で拾えないクリックの受け皿
        if (tryShelfAnchor(ev)) {
          if (openInNewTab && isPlainClick(ev) && lastShelfHref) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            openVideoInBackground(lastShelfHref);
          }
          return;
        }
        // エントリ要素の中のクリックなのにリンクが取れなかった場合は、
        // 無言で失敗せず知らせる（棚ショート等の構造把握のため）
        if (enabled && ev.target.closest(ENTRY_SELECTORS)) {
          setStatus(t('statusSaveFailed'), 'info');
        }
        return;
      }
      const entries = getEntries();
      const clickedId = idFromLink(link);
      let idx = clickedId
        ? entries.findIndex((e) => e.id === clickedId && e.el.contains(link))
        : -1;
      if (idx < 0) idx = entries.findIndex((e) => e.el.contains(link));
      if (idx < 0) {
        if (tryShelfAnchor(ev)) {
          if (openInNewTab && isPlainClick(ev)) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            openVideoInBackground(link.href);
          }
          return;
        }
        return;
      }

      // このクリックが「新しいタブで開く」に横取りされるかどうか。
      // 横取りされる場合、そのチェックポイントは自動復元の対象から
      // 外し、ポップアップのボタンで戻る専用にする。
      const viaNewTab = openInNewTab && isPlainClick(ev);
      if (enabled) {
        // クリックした動画の「直後」の並びをアンカーにする
        let ids = entries.slice(idx + 1, idx + 1 + SEQ_LEN).map((e) => e.id);
        let kind = 'click';
        let anchorIdx = idx + 1;
        if (ids.length === 0) {
          // 一番最後のエントリをクリックした場合だけ、手前の並びで代用
          ids = entries.slice(Math.max(0, idx - SEQ_LEN), idx).map((e) => e.id);
          kind = 'click-tail';
          anchorIdx = Math.max(0, idx - SEQ_LEN);
        }
        if (ids.length) {
          const clickedTitle = titleOf(entries[idx].el);
          save(
            {
              ids,
              kind,
              section: sectionLabelOf(entries[Math.min(anchorIdx, entries.length - 1)].el),
              approxIndex: anchorIdx,
              savedAt: Date.now(),
              ...(clickedId ? { videoId: clickedId } : {}),
              ...(clickedTitle ? { title: clickedTitle } : {}),
              ...(viaNewTab ? { viaNewTab: true } : {}),
            },
            CLICK_KEY
          );
          // 保存できたことを目に見える形で返す（診断も兼ねる）
          console.info(
            '[Point of View Point] click anchor saved:',
            ids.length,
            'ids / section =',
            sectionLabelOf(entries[Math.min(anchorIdx, entries.length - 1)].el)
          );
          setStatus(t('statusSaved'), 'saved');
        }
      }
      // 「新しいタブで開く」が ON で通常クリックなら、履歴タブは
      // 残して動画をバックグラウンドタブで開く（そもそも遷移しない）
      if (viaNewTab) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        openVideoInBackground(link.href);
      }
    },
    true
  );

  // 右クリックされたエントリを、手動チェックポイントの候補として
  // 控える。実際の保存は、右クリックメニューの項目が選ばれたときに
  // background から届く povp-drop-manual で行う。
  document.addEventListener(
    'contextmenu',
    (ev) => {
      if (!isHistoryPage()) return;
      const entryEl =
        ev.target && ev.target.closest
          ? ev.target.closest(ENTRY_SELECTORS)
          : null;
      if (!entryEl) {
        lastContextAnchor = null;
        return;
      }
      const entries = getEntries();
      const idx = entries.findIndex((e) => e.el === entryEl);
      if (idx < 0) {
        lastContextAnchor = null;
        return;
      }
      const ids = entries.slice(idx, idx + SEQ_LEN).map((e) => e.id);
      if (!ids.length) {
        lastContextAnchor = null;
        return;
      }
      // 手動の目印は「その動画の位置に戻る」ものなので、クリック
      // アンカー（次の並び）と違い、その動画自身から始まる並びにする
      const manualTitle = titleOf(entries[idx].el);
      lastContextAnchor = {
        ids,
        kind: 'manual',
        section: sectionLabelOf(entries[idx].el),
        approxIndex: idx,
        savedAt: Date.now(),
        videoId: ids[0],
        ...(manualTitle ? { title: manualTitle } : {}),
      };
    },
    true
  );

  // スクロール位置の随時記録（「今日はここまで」用）
  let scrollTimer = null;
  window.addEventListener(
    'scroll',
    () => {
      if (!isHistoryPage() || restoring || !enabled) return;
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(async () => {
        // 発火時点で復元中になっていたら、保存も軽量化もしない
        // （復元の自動スクロールに干渉しないため）
        if (restoring || !enabled || !isHistoryPage()) return;
        const entries = getEntries();
        if (entries.length !== lastEntryCount) {
          lastEntryCount = entries.length;
          writeStats(entries.length);
        }
        if (entries.length < 2) return;
        const vh = window.innerHeight;
        const topIdx = entries.findIndex((e) => {
          const r = e.el.getBoundingClientRect();
          return r.bottom > 0 && r.top < vh;
        });
        if (topIdx < 0) return;
        const ids = entries.slice(topIdx, topIdx + SEQ_LEN).map((e) => e.id);
        if (ids.length >= 2) {
          const topTitle = titleOf(entries[topIdx].el);
          save({
            ids,
            kind: 'scroll',
            section: sectionLabelOf(entries[topIdx].el),
            approxIndex: topIdx,
            savedAt: Date.now(),
            videoId: ids[0],
            ...(topTitle ? { title: topTitle } : {}),
          });
        }
        await pruneAbove(topIdx);
      }, 450);
    },
    { passive: true }
  );

  // ---------- このタブの軽量化（DOM の間引き） ----------

  // 画面のはるか上にある過ぎ去ったエントリを DOM から取り除き、
  // 合計の高さが同じスペーサーに置き換える。スクロール位置は保たれる。
  async function pruneAbove(firstVisibleIdx) {
    if (pruneMode === 'off') return;
    const minEntries = pruneMode === 'strong' ? PRUNE_MIN_STRONG : PRUNE_MIN_ENTRIES;
    const keepAbove = pruneMode === 'strong' ? PRUNE_KEEP_STRONG : PRUNE_KEEP_ABOVE;
    const entries = getEntries();
    if (entries.length < minEntries) return;
    const cutoff = firstVisibleIdx - keepAbove;
    if (cutoff <= 0) return;

    const anchor = await load();
    const clickAnchor = await load(CLICK_KEY);
    const manualAnchor = await load(MANUAL_KEY);
    const anchorIds = new Set([
      ...(anchor && anchor.ids ? anchor.ids : []),
      ...(clickAnchor && clickAnchor.ids ? clickAnchor.ids : []),
      ...(manualAnchor && manualAnchor.ids ? manualAnchor.ids : []),
    ]);
    // アンカーに含まれる動画を持つ要素は、他の動画と共有していても
    // 丸ごと残す（棚の一部だけ取り除くことはできないため）
    const exemptEls = new Set();
    for (const e of entries) {
      if (anchorIds.has(e.id)) exemptEls.add(e.el);
    }
    const victimSet = new Set();
    for (let i = 0; i < cutoff && i < entries.length; i++) {
      if (!exemptEls.has(entries[i].el)) victimSet.add(entries[i].el);
    }
    const victims = [...victimSet];
    if (!victims.length) return;

    const removed = replaceWithSpacers(victims);
    if (!removed) return;
    if (!pruneStatusShown) {
      pruneStatusShown = true;
      setStatus(t('statusPruned'), 'info');
    }
  }

  // エントリ要素の集まりを、親要素ごとに同じ高さのスペーサーへ
  // 置き換える。取り除いた件数を返す。
  function replaceWithSpacers(els) {
    const groups = new Map();
    for (const el of els) {
      const parent = el.parentElement;
      if (!parent) continue;
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent).push(el);
    }
    let removed = 0;
    for (const [parent, group] of groups) {
      const h = group.reduce((sum, el) => sum + el.offsetHeight, 0);
      if (h <= 0) continue;
      const spacer = document.createElement('div');
      spacer.className = 'povp-spacer';
      spacer.style.height = h + 'px';
      parent.insertBefore(spacer, group[0]);
      for (const el of group) el.remove();
      removed += group.length;
    }
    if (removed) {
      prunedTotal += removed;
      writeStats(getEntries().length);
    }
    return removed;
  }

  // 復元の探索中に使う間引き。引数のエントリ列は「いま読み込まれて
  // いて、並びの照合を終えた」ものとして、末尾 RESTORE_KEEP_TAIL 件
  // を残して古い方を取り除く。末尾側と要素を共有するもの（棚）は
  // 丸ごと残す。
  function pruneScanned(entries) {
    if (pruneMode === 'off') return;
    if (entries.length <= RESTORE_KEEP_TAIL) return;
    const cut = entries.length - RESTORE_KEEP_TAIL;
    const keepEls = new Set(entries.slice(cut).map((e) => e.el));
    const victimSet = new Set();
    for (let i = 0; i < cut; i++) {
      if (!keepEls.has(entries[i].el)) victimSet.add(entries[i].el);
    }
    if (victimSet.size) replaceWithSpacers([...victimSet]);
  }

  // ---------- 復元 ----------

  // 並びに一致する位置をすべて返す（同じ並びが複数回現れるケース用）
  function findAllMatches(entries, ids) {
    const hits = [];
    outer: for (let i = 0; i + ids.length <= entries.length; i++) {
      for (let j = 0; j < ids.length; j++) {
        if (entries[i + j].id !== ids[j]) continue outer;
      }
      hits.push(i);
    }
    return hits;
  }

  // 候補が複数あったら、日付セクションが一致するものを優先し、
  // 最後に保存時の深さ（approxIndex）に一番近いものを選ぶ。
  // 戻り値の multiple は「同じ並びが複数あって、その中から選んだ」かどうか
  // （状態表示の Another View Point 用）。
  function chooseMatch(entries, anchor) {
    const hits = findAllMatches(entries, anchor.ids);
    if (!hits.length) return { index: -1, multiple: false };
    if (hits.length === 1) return { index: hits[0], multiple: false };
    let pool = hits;
    if (anchor.section) {
      const inSection = hits.filter(
        (i) => sectionLabelOf(entries[i].el) === anchor.section
      );
      if (inSection.length) pool = inSection;
    }
    if (pool.length === 1) return { index: pool[0], multiple: true };
    const target = anchor.approxIndex || 0;
    return {
      index: pool.reduce((best, i) =>
        Math.abs(i - target) < Math.abs(best - target) ? i : best
      ),
      multiple: true,
    };
  }

  async function restore(anchor) {
    if (restoring || !anchor || !anchor.ids || !anchor.ids.length) return false;
    restoring = true;
    restoreCancelRequested = false;
    setStatus(t('statusSearching'), 'searching');
    notifyRestoring(true);
    showPill(t('statusSearching'));
    try {
      // 探索 → ワープ → 着地の見張り、を1周とする。戻る遷移の直後に
      // YouTube がページを作り直すと、見つけたはずの要素ごと DOM が
      // 差し替わって着地が壊れることがある（v0.17 の検証で、成功
      // トーストが出たのに画面が先頭のまま、という形で観測された）。
      // その場合は諦めず、現在の DOM から探索をやり直す。
      for (let round = 0; round < MAX_RESTORE_ROUNDS; round++) {
        // ---- 探索フェーズ ----
        let target = null;
        let foundSection = null;
        let pickedAnother = false;
        let lastCount = -1;
        let stagnant = 0;
        for (let attempt = 0; attempt < MAX_LOAD_ATTEMPTS; attempt++) {
          if (restoreCancelRequested) {
            setStatus(t('statusCancelled'), 'info');
            return false;
          }
          if (!isHistoryPage()) return false;
          const entries = getEntries();
          if (entries.length === lastCount) {
            stagnant++;
          } else {
            stagnant = 0;
            lastCount = entries.length;
          }
          const match = chooseMatch(entries, anchor);
          const idx = match.index;
          if (idx >= 0) {
            target = entries[idx].el;
            pickedAnother = match.multiple;
            foundSection = sectionLabelOf(target);
            console.info(
              '[Point of View Point] anchor found at index',
              idx,
              '/ section =',
              foundSection,
              '/ saved section =',
              anchor.section,
              '/ round =',
              round
            );
            break;
          }
          // 読み込みが止まったままなら、それ以上は見つからない
          if (stagnant >= 12) break;
          // 走査済みの古い部分は間引いて、このタブの肥大化を防ぐ
          pruneScanned(entries);
          // まだ読み込まれていない → 最下部までスクロールして追加読み込みを促す
          window.scrollTo(0, document.documentElement.scrollHeight);
          await sleep(LOAD_WAIT_MS);
        }
        if (!target) {
          setStatus(t('statusNotFound'), 'failed');
          return false;
        }
        // ---- ワープ＋見張りフェーズ ----
        // 成功トーストは、着地が最後まで保たれた場合にだけ出す
        setStatus(t('statusFlying'), 'flying');
        showPill(t('statusFlying'));
        target.scrollIntoView({ block: 'center' });
        let targetEl = target;
        let held = true;
        for (let s = 0; s < SETTLE_CHECKS; s++) {
          await sleep(600);
          if (restoreCancelRequested) {
            setStatus(t('statusCancelled'), 'info');
            return false;
          }
          if (!isHistoryPage()) return false;
          if (!targetEl.isConnected) {
            const now = getEntries();
            const again = chooseMatch(now, anchor).index;
            if (again < 0) {
              // 要素ごと消えた＝ページが作り直された。探索からやり直す
              held = false;
              break;
            }
            targetEl = now[again].el;
          }
          const r = targetEl.getBoundingClientRect();
          if (r.bottom < 0 || r.top > window.innerHeight) {
            targetEl.scrollIntoView({ block: 'center' });
          }
        }
        if (!held) continue;
        setStatus(
          t(pickedAnother ? 'statusRestoredAnother' : 'statusRestored', [
            anchor.section || t('statusUnknown'),
            foundSection || t('statusUnknown'),
          ]),
          'restored'
        );
        return true;
      }
      setStatus(t('statusNotFound'), 'failed');
      return false;
    } finally {
      restoring = false;
      notifyRestoring(false);
      hidePill();
    }
  }

  // ---------- 起動と SPA 遷移への追従 ----------

  async function onHistoryReady(viaNavEvent) {
    notifyProtection();
    if (!isHistoryPage()) return;
    if (!enabled) return;
    let navType = '';
    try {
      navType = (performance.getEntriesByType('navigation')[0] || {}).type || '';
    } catch {
      navType = '';
    }
    // 自動復元してよいのは「同じタブで戻ってきた」場合だけ：
    // SPA 内の戻る遷移（popstate 等）、フルリロードでも戻る/進む遷移、
    // タブが破棄されて再読み込みされた場合。新しいタブで開き直した
    // 場合や手動リロードでは自動で戻らず、ポップアップのボタンで
    // 戻る（上から履歴を確認したいときの邪魔をしないため）。
    const mayAutoRestore =
      !!viaNavEvent || navType === 'back_forward' || document.wasDiscarded;
    // クリックアンカー（専用キー）が新鮮なうちは最優先で自動復元する。
    // スクロール保存とは保存先が別なので、上書きで消えることはない。
    const clickAnchor = await load(CLICK_KEY);
    if (clickAnchor && clickAnchor.ids && clickAnchor.ids.length) {
      if (Date.now() - (clickAnchor.savedAt || 0) < CLICK_TTL_MS) {
        // 「新しいタブで開く」でドロップしたチェックポイントは、
        // 自動では戻らない（履歴タブはそもそも動いていないので、
        // 戻る先は本人がボタンを押したときにだけ使う）。
        if (mayAutoRestore && !clickAnchor.viaNewTab) {
          console.info('[Point of View Point] click anchor found; restoring');
          setTimeout(async () => {
            const ok = await restore(clickAnchor);
            if (ok) clearClickAnchor();
          }, 600);
          return;
        }
        // 開き直しではアンカーを保持したまま通常経路へ
        // （ポップアップのボタンから復元できる）。
      } else {
        clearClickAnchor(); // 期限切れは破棄して通常経路へ
      }
    }
    const anchor = await load();
    console.info(
      '[Point of View Point] history ready. entries =',
      getEntries().length,
      '/ anchor =',
      anchor ? anchor.kind : 'none'
    );
    if (!anchor) return;
    if (navType === 'back_forward' || document.wasDiscarded) {
      // 戻る/進むのフル遷移、タブが破棄されて再読み込みされた、の
      // ケース：本人の操作で離れたわけではないので、無言で自動復元する
      setTimeout(() => {
        void restore(anchor);
      }, 600);
    }
    // それ以外（通常の開き直し）では勝手に飛ばない。続きから戻るのは
    // ポップアップの「前回の位置に戻る」から（ページ内 UI は置かない）。
  }

  async function init() {
    enabled = await loadEnabled();
    pruneMode = await loadPruneMode();
    openInNewTab = await loadNewTab();
    onHistoryReady();
  }

  // yt-navigate-finish は初期表示でも発火する。初回は「開いただけ」と
  // みなし、2回目以降を SPA 内の遷移として扱う（自動復元の条件）。
  document.addEventListener('yt-navigate-finish', () => {
    navFinishCount += 1;
    setTimeout(() => onHistoryReady(navFinishCount > 1), 300);
  });

  // 「戻る」では yt-navigate-finish が発火しない場合があるため、
  // 履歴遷移（popstate）と bfcache 復帰（pageshow）でも同じ確認を行う。
  // pageshow は初期表示でも発火するので、bfcache からの復帰
  // （persisted）のときだけ「戻ってきた」とみなす。
  // 復元中は Esc キーでも中止できる（ピルが隠されている場合の受け皿）
  window.addEventListener('keydown', (ev) => {
    if (restoring && ev.key === 'Escape') restoreCancelRequested = true;
  });

  window.addEventListener('popstate', () => {
    setTimeout(() => onHistoryReady(true), 300);
  });
  window.addEventListener('pageshow', (ev) => {
    setTimeout(() => onHistoryReady(!!ev.persisted), 300);
  });

  if (document.readyState === 'complete') {
    init();
  } else {
    window.addEventListener('load', init);
  }
})();
