// Point of View Point — background service worker
//
// 役割は2つ：
// 1. 履歴タブの「自動破棄（タブのメモリ解放）」を防ぐ。
//    コンテンツスクリプトからは chrome.tabs を触れないため、
//    「このタブを破棄しないで」という依頼だけをここで受けて実行する。
//    実際の切り替えは chrome.tabs.update(tabId, { autoDiscardable })。
//    ブラウザ側の都合で最終的に破棄される可能性は残るため、
//    復帰側の対策（document.wasDiscarded 検知による自動復元）と二段構えにする。
// 2. 復元中はツールバーアイコンにバッジとツールチップで印を出す。
//    ページ内には何も表示しない方針なので、「いま戻している途中」を
//    伝える表示はここが唯一の置き場所になる。

'use strict';

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg) return;
  const tabId = sender && sender.tab && sender.tab.id;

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
