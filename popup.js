// Point of View Point — ポップアップ（v0.20）
//
// ページ内には UI を置かない方針のため、対話はすべてここに集約する。
// 状態のやり取りは chrome.storage.local 経由：
//   povpEnabledV1   … ON/OFF
//   povpPruneModeV1 … 'off' | 'safe' | 'strong'
//   ythAnchorV1     … スクロールアンカー（「前回の位置」）
//   povpClickAnchorV1 … クリックアンカー
//   povpManualAnchorV1 … 手動チェックポイント（右クリックでドロップ。
//     失効なし、ON/OFF でも消えない）
//   povpNewTabV1    … 動画を新しいタブで開くかどうか
//   povpStatusV1    … コンテンツスクリプトからの最新状態 { text, at, kind }
//   povpStatsV1     … 件数 { detected, pruned, at }
// 「前回の位置に戻る」だけは、履歴タブのコンテンツスクリプトへ
// メッセージで依頼する。
// 表示言語はブラウザの UI 言語に追従する（_locales の chrome.i18n）。

'use strict';

const ENABLED_KEY = 'povpEnabledV1';
const PRUNE_KEY = 'povpPruneModeV1';
const STATUS_KEY = 'povpStatusV1';
const STATS_KEY = 'povpStatsV1';
const STORAGE_KEY = 'ythAnchorV1';
const CLICK_KEY = 'povpClickAnchorV1';
const MANUAL_KEY = 'povpManualAnchorV1';
const NEWTAB_KEY = 'povpNewTabV1';
const TAB_KEY = 'povpPopupTabV1';
const CLICK_TTL_MS = 2 * 60 * 60 * 1000;

let currentEnabled = false;
let currentOnHistory = false;
let currentRestoring = false;

const $ = (id) => document.getElementById(id);
const t = (key, subs) => chrome.i18n.getMessage(key, subs) || key;

function fmtTime(ts) {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

function applyI18n() {
  for (const el of document.querySelectorAll('[data-i18n]')) {
    const msg = chrome.i18n.getMessage(el.dataset.i18n);
    if (msg) el.textContent = msg;
  }
}

function setStatusLocal(text) {
  const payload = { text, at: Date.now(), kind: 'info' };
  renderStatus(payload);
  chrome.storage.local.set({ [STATUS_KEY]: payload });
}

function renderStatus(st) {
  currentRestoring = !!(
    st && (st.kind === 'searching' || st.kind === 'flying')
  );
  const dot = $('status-dot');
  if (st && st.text) {
    $('status').textContent = st.text;
    $('status-at').textContent = fmtTime(st.at);
    dot.className = 'state-dot ' + (st.kind || 'info');
  } else {
    $('status').textContent = t('popupNoRecord');
    $('status-at').textContent = '';
    dot.className = 'state-dot';
  }
}

function renderStats(stats) {
  if (stats && typeof stats.detected === 'number') {
    $('stats').textContent =
      t('popupStatsLine', [String(stats.detected)]) +
      (stats.pruned ? t('popupStatsPruned', [String(stats.pruned)]) : '');
  } else {
    $('stats').textContent = '';
  }
}

let lastThumbId = null;

function renderSaved(anchor, manual) {
// 行き先の動画（タイトルとサムネイル）。ボタンの戻り先と一致させる。
  const row = $('cp-row');
  const thumb = $('cp-thumb');
  const title = anchor && anchor.title ? anchor.title : '';
  const videoId = anchor && anchor.videoId ? anchor.videoId : null;
  if (title || videoId) {
    row.hidden = false;
    $('cp-title').textContent = title;
    if (videoId) {
      if (videoId !== lastThumbId) {
        lastThumbId = videoId;
        thumb.hidden = false;
        thumb.onerror = () => {
          thumb.hidden = true;
        };
        thumb.src = `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
      }
    } else {
      thumb.hidden = true;
      lastThumbId = null;
    }
  } else {
    row.hidden = true;
    lastThumbId = null;
  }

  if (anchor && anchor.savedAt) {
    const kind = manual
      ? 'Manual'
      : anchor.kind && anchor.kind.startsWith('click')
        ? 'Click'
        : 'Scroll';
    $('saved').textContent = anchor.section
      ? t(`popupSaved${kind}`, [fmtTime(anchor.savedAt), anchor.section])
      : t(`popupSaved${kind}NoSection`, [fmtTime(anchor.savedAt)]);
  } else {
    $('saved').textContent = t('popupNoSaved');
  }
}

// ボタンで戻る先は、コンテンツスクリプト側の優先順位に合わせる：
// 新鮮なクリックアンカーがあればそちら、なければスクロールアンカー。
function effectiveAnchor(scrollAnchor, clickAnchor) {
  if (
    clickAnchor &&
    clickAnchor.ids &&
    clickAnchor.ids.length &&
    Date.now() - (clickAnchor.savedAt || 0) < CLICK_TTL_MS
  ) {
    return clickAnchor;
  }
  return scrollAnchor;
}

function manualOf(r) {
  const m = r[MANUAL_KEY];
  return m && m.ids && m.ids.length ? m : null;
}

// 保存位置の表示と「戻る」ボタンの可否はここに集約する。
// 戻る先の優先順位はコンテンツスクリプト側と一致させる：
// 手動チェックポイント → 新鮮なクリックアンカー → スクロールアンカー。
// 手動チェックポイントは本人が明示的にドロップした目印なので、
// 位置記憶が OFF でもボタンから戻れる。
async function refreshSaved() {
  const r = await chrome.storage.local.get([STORAGE_KEY, CLICK_KEY, MANUAL_KEY]);
  const manual = manualOf(r);
  const anchor = manual || effectiveAnchor(r[STORAGE_KEY], r[CLICK_KEY]);
  renderSaved(anchor, !!manual);
  $('clear-manual').hidden = !manual;
  const resumeBtn = $('resume');
  const resumeWrap = $('resume-wrap');
  // 復元中は、戻るボタンを中止ボタンに切り替える
  if (currentRestoring) {
    resumeBtn.disabled = false;
    resumeBtn.textContent = t('popupCancelRestore');
    resumeBtn.classList.add('cancel');
    resumeWrap.title = '';
    return;
  }
  resumeBtn.textContent = t('popupResume');
  resumeBtn.classList.remove('cancel');
// 押せない理由は注記行ではなく、ボタンのホバーで出す。
// disabled なボタン自体はホバーを受けないため、包む要素に付ける。
  if (!anchor) {
    resumeBtn.disabled = true;
    resumeWrap.title = '';
  } else if (!currentEnabled && !manual) {
    resumeBtn.disabled = true;
    resumeWrap.title = t('popupResumeOff');
  } else if (!currentOnHistory) {
    resumeBtn.disabled = true;
    resumeWrap.title = t('popupResumeNeedHistory');
  } else {
    resumeBtn.disabled = false;
    resumeWrap.title = '';
  }
  if (!currentRestoring) $('resume-note').textContent = '';
}

async function refreshDynamic() {
  const r = await chrome.storage.local.get([STATUS_KEY, STATS_KEY]);
  renderStatus(r[STATUS_KEY]);
  renderStats(r[STATS_KEY]);
  await refreshSaved();
}

async function init() {
  applyI18n();
  $('ver').textContent = 'v' + chrome.runtime.getManifest().version;

  const r = await chrome.storage.local.get([
    ENABLED_KEY,
    PRUNE_KEY,
    STATUS_KEY,
    STATS_KEY,
    STORAGE_KEY,
    CLICK_KEY,
    MANUAL_KEY,
    NEWTAB_KEY,
  ]);

  // ON/OFF
  const enabled = !!r[ENABLED_KEY];
  currentEnabled = enabled;
  $('enabled').checked = enabled;

  // 「新しいタブで開く」（説明はホバーのツールチップで出す）
  $('newtab').checked = !!r[NEWTAB_KEY];
  $('newtab-label').title = t('popupNewTabDesc');

  // 状態・件数
  renderStatus(r[STATUS_KEY]);
  renderStats(r[STATS_KEY]);

  // ポップアップを開いている間のライブ更新（復元中の脈動表示など）
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[STATUS_KEY]) {
      renderStatus(changes[STATUS_KEY].newValue);
      // 状態が変わったらボタンの表示も合わせる（復元中は中止ボタン、
      // 終わったら「飛んでいます…」の注記を消して通常に戻す）
      refreshSaved();
    }
    if (changes[STATS_KEY]) renderStats(changes[STATS_KEY].newValue);
    if (changes[STORAGE_KEY] || changes[CLICK_KEY] || changes[MANUAL_KEY]) {
      refreshSaved();
    }
    if (changes[NEWTAB_KEY]) $('newtab').checked = !!changes[NEWTAB_KEY].newValue;
  });

  // 「チェックポイントに戻る」の可否（表示とあわせて refreshSaved が担う）
  const resumeBtn = $('resume');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentOnHistory = !!(
    tab && tab.url && tab.url.startsWith('https://www.youtube.com/feed/history')
  );
  await refreshSaved();
  resumeBtn.addEventListener('click', async () => {
    if (currentRestoring) {
      // 中止は履歴タブすべてへ送る（復元中のタブがどれでも届くように）
      try {
        const tabs = await chrome.tabs.query({
          url: 'https://www.youtube.com/feed/history*',
        });
        for (const tb of tabs) {
          chrome.tabs.sendMessage(
            tb.id,
            { type: 'povp-cancel-restore' },
            () => void chrome.runtime.lastError
          );
        }
      } catch {
        /* 届かなくても状態表示の更新で追従する */
      }
      return;
    }
    resumeBtn.disabled = true;
    $('resume-note').textContent = t('popupResuming');
    try {
      // 応答は復元の完了まで返らないことがある。閉じても処理は続く。
      // 応答が返った時点でも、注記とボタンの状態を終わった状態に戻す。
      chrome.tabs.sendMessage(tab.id, { type: 'povp-resume' }, () => {
        void chrome.runtime.lastError;
        refreshSaved();
      });
    } catch {
      $('resume-note').textContent = t('popupResumeFailed');
    }
  });

  // 軽量化セグメント（強さの3段切り替え。説明文はホバーのツールチップで出す）
  const descKeys = {
    off: 'popupPruneOffDesc',
    safe: 'popupPruneSafeDesc',
    strong: 'popupPruneStrongDesc',
  };
  const segBtns = [...document.querySelectorAll('#prune-seg .seg-btn')];
  const paintSeg = (mode) => {
    for (const b of segBtns) b.classList.toggle('active', b.dataset.value === mode);
  };
  for (const b of segBtns) {
    b.title = t(descKeys[b.dataset.value]);
    b.addEventListener('click', () => {
      paintSeg(b.dataset.value);
      chrome.storage.local.set({ [PRUNE_KEY]: b.dataset.value });
    });
  }
  const mode = r[PRUNE_KEY] === 'safe' || r[PRUNE_KEY] === 'strong' ? r[PRUNE_KEY] : 'off';
  paintSeg(mode);

  // タブ切り替え（チェックポイント / 軽量化）。前回のタブを覚える。
  const showTab = (name) => {
    const prune = name === 'prune';
    $('panel-checkpoint').hidden = prune;
    $('panel-prune').hidden = !prune;
    $('tab-checkpoint').classList.toggle('active', !prune);
    $('tab-prune').classList.toggle('active', prune);
    chrome.storage.local.set({ [TAB_KEY]: prune ? 'prune' : 'checkpoint' });
  };
  $('tab-checkpoint').addEventListener('click', () => showTab('checkpoint'));
  $('tab-prune').addEventListener('click', () => showTab('prune'));
  const savedTab = await chrome.storage.local.get(TAB_KEY);
  if (savedTab[TAB_KEY] === 'prune') showTab('prune');

  // ON/OFF スイッチ
  // 切り替え時は自動のアンカーを持ち越さない（ON はその瞬間から、
  // OFF は保存済みの位置も消す）— 旧ページ内トグルと同じ意味づけ。
  // 手動チェックポイントは本人が明示的にドロップした目印なので、
  // ON/OFF の切り替えでは消さない（消すのは下のボタンから）。
  $('enabled').addEventListener('change', (ev) => {
    const v = ev.target.checked;
    currentEnabled = v;
    chrome.storage.local.remove([STORAGE_KEY, CLICK_KEY]);
    chrome.storage.local.set({ [ENABLED_KEY]: v });
    refreshSaved();
    setStatusLocal(v ? t('popupTurnedOn') : t('popupTurnedOff'));
  });

  // 「新しいタブで開く」スイッチ
  $('newtab').addEventListener('change', (ev) => {
    chrome.storage.local.set({ [NEWTAB_KEY]: ev.target.checked });
  });

  // 手動チェックポイントの消去
  $('clear-manual').addEventListener('click', async () => {
    await chrome.storage.local.remove(MANUAL_KEY);
    refreshSaved();
  });
}

document.addEventListener('DOMContentLoaded', init);
