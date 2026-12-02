import { restoreGame } from './game.mjs';

// One transaction covers reading the current revision, applying a turn, and saving it.
// A second tab must refresh before it can act on a revision that has already changed.
export async function openCamp(slot = 'active') {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('echo-wilds', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('camp');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.onversionchange = () => db.close();
  return function transact(expected, change) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('camp', 'readwrite');
      const store = tx.objectStore('camp');
      const read = store.get(slot);
      let record, failure;
      read.onsuccess = () => {
        try {
          const revision = read.result?.revision ?? 0;
          if (expected !== null && expected !== revision) throw new Error('另一窗口已更新营地，请刷新后重试。');
          const stored = read.result;
          if (stored && stored.state == null) throw new Error('营地存档缺少状态数据。');
          const state = restoreGame(stored?.state);
          if (change) change(state);
          const shouldWrite = change || stored?.state.version !== state.version;
          record = {revision: revision + (shouldWrite ? 1 : 0), state};
          if (shouldWrite) store.put(record, slot);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(record);
      tx.onabort = () => reject(failure || tx.error || new Error('营地存档写入失败，请检查可用空间。'));
    });
  };
}
