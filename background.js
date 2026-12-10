// Point of View Point — background service worker
//
// 役割：
// 1. 履歴タブの「自動破棄（タブのメモリ解放）」を防ぐ。
//    コンテンツスクリプトからは chrome.tabs を触れないため、
//    「このタブを破棄しないで」という依頼だけをここで受けて実行する。
//    実際の切り替えは chrome.tabs.update(tabId, { autoDiscardable })。
//    ブラウザ側の都合で最終的に破棄される可能性は残るため、
//    復帰側の対策（document.wasDiscarded 検知による自動復元）と二段構えにする。
// 2. 復元中はツールバーアイコンにバッジとツールチップで印を出す。
//    ページ内には何も表示しない方針なので、「いま戻している途中」を
//    伝える表示はここが唯一の置き場所になる。
// 3. 「新しいタブで開く」：履歴ページからの依頼で動画をバック
//    グラウンドタブに開き、開いたタブは利用者が切り替えるまで
//    ミュートしておく（自動再生の音が重なるのを防ぐ）。切り替えを
//    検知したらミュートを解除し、管理対象から外す。
// 4. 右クリックメニュー「チェックポイントをドロップ」の登録と
//    受け渡し。メニューは履歴ページでのみ表示し、選ばれたら対象
//    タブのコンテンツスクリプトへ保存を依頼する。

'use strict';

// ---------- 3. 新しいタブで開く（ミュート管理つき） ----------

const MUTED_TABS_KEY = 'povpMutedTabsV1'; // chrome.storage.session に置く
const mutedMem = new Set(); // session storage が使えない場合の受け皿

async function mutedAdd(tabId) {
  try {
    const r = await chrome.storage.session.get(MUTED_TABS_KEY);
    const set = new Set(r[MUTED_TABS_KEY] || []);
    set.add(tabId);
    await chrome.storage.session.set({ [MUTED_TABS_KEY]: [...set] });
  } catch {
    mutedMem.add(tabId);
  }
}

async function mutedHas(tabId) {
  try {
    const r = await chrome.storage.session.get(MUTED_TABS_KEY);
    return (r[MUTED_TABS_KEY] || []).includes(tabId);
  } catch {
    return mutedMem.has(tabId);
  }
}

async function mutedDel(tabId) {
  try {
    const r = await chrome.storage.session.get(MUTED_TABS_KEY);
    const set = new Set(r[MUTED_TABS_KEY] || []);
    set.delete(tabId);
    await chrome.storage.session.set({ [MUTED_TABS_KEY]: [...set] });
  } catch {
    mutedMem.delete(tabId);
  }
}

async function openVideoTab(url) {
  // 受け付けるのは YouTube の動画 URL だけ（履歴ページのコンテンツ
  // スクリプトからの依頼だが、形はここでも確かめる）
  if (!/^https:\/\/www\.youtube\.com\/(watch\?|shorts\/)/.test(url || '')) return;
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    if (tab && tab.id != null) {
      await mutedAdd(tab.id);
      const p = chrome.tabs.update(tab.id, { muted: true });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
  } catch {
    /* タブが開けなかった場合は何もしない */
  }
}

// 自分がミュートしたタブへ切り替わったら、ミュートを解除する
try {
  chrome.tabs.onActivated.addListener(async ({ tabId }) => {
    if (await mutedHas(tabId)) {
      await mutedDel(tabId);
      try {
        const p = chrome.tabs.update(tabId, { muted: false });
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        /* タブが既に閉じられている等は黙って諦める */
      }
    }
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    void mutedDel(tabId);
  });
} catch {
  /* tabs イベントが使えない環境では何もしない */
}

// ---------- 4. 右クリックメニュー ----------

const MENU_ID = 'povp-drop-checkpoint';

function ensureContextMenu() {
  try {
    chrome.contextMenus.create(
      {
        id: MENU_ID,
        title:
          chrome.i18n.getMessage('menuDropCheckpoint') ||
          'Drop a checkpoint here',
        contexts: ['all'],
        documentUrlPatterns: ['https://www.youtube.com/feed/history*'],
      },
      () => void chrome.runtime.lastError // 既に登録済みなら黙って流す
    );
  } catch {
    /* contextMenus が使えない環境では何もしない */
  }
}

try {
  chrome.runtime.onInstalled.addListener(ensureContextMenu);
} catch {
  /* 同上 */
}
ensureContextMenu();

try {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (!info || info.menuItemId !== MENU_ID) return;
    if (!tab || tab.id == null) return;
    try {
      chrome.tabs.sendMessage(tab.id, { type: 'povp-drop-manual' }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      /* コンテンツスクリプトがいない場合は何もしない */
    }
  });
} catch {
  /* 同上 */
}

// ---------- 1・2. 破棄防止とバッジ ----------

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg) return;
  const tabId = sender && sender.tab && sender.tab.id;

  if (msg.type === 'povp-open-tab') {
    void openVideoTab(msg.url);
    return;
  }

  if (msg.type === 'povp-protect') {
    if (tabId == null) return;
    try {
      const p = chrome.tabs.update(tabId, { autoDiscardable: !msg.protect });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* タブが既に閉じられている等は黙って諦める */
    }
    return;
  }

  if (msg.type === 'povp-restoring') {
    if (tabId == null) return;
    try {
      if (msg.active) {
        const b = chrome.action.setBadgeText({ tabId, text: '…' });
        if (b && typeof b.catch === 'function') b.catch(() => {});
        const bg = chrome.action.setBadgeBackgroundColor({
          tabId,
          color: '#1b7fd4',
        });
        if (bg && typeof bg.catch === 'function') bg.catch(() => {});
        const ti = chrome.action.setTitle({
          tabId,
          title: chrome.i18n.getMessage('actionRestoring') || 'Point of View Point',
        });
        if (ti && typeof ti.catch === 'function') ti.catch(() => {});
      } else {
        const b = chrome.action.setBadgeText({ tabId, text: '' });
        if (b && typeof b.catch === 'function') b.catch(() => {});
        const ti = chrome.action.setTitle({
          tabId,
          title: chrome.i18n.getMessage('extName') || 'Point of View Point',
        });
        if (ti && typeof ti.catch === 'function') ti.catch(() => {});
      }
    } catch {
      /* 同上 */
    }
  }
});
