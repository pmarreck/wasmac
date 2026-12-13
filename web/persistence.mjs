// Asks the browser to keep this site's storage (the disks, the games saved
// on them, the preferences and settings) until the player clears it.
// Otherwise a browser running short of space may delete all of it at once,
// and Firefox counts it against one cap shared by every page of the same
// site. Firefox puts the question to the player; Chrome and Safari decide
// for themselves. Firefox's answer waits for the player, for as long as
// they leave the question open, so nothing should wait for it.
//
// `storage` is navigator.storage, or any object with persisted() and
// persist(). Resolves to 'kept' (it already was), 'granted', 'refused',
// 'unsupported' or 'failed'; never rejects. While one request waits for
// its answer, another gets the same one, so the player is asked once.

const asking = new WeakMap();

export function requestPersistence(storage = globalThis.navigator?.storage) {
  if (typeof storage?.persisted !== 'function' || typeof storage?.persist !== 'function')
    return Promise.resolve('unsupported');
  let request = asking.get(storage);
  if (!request) {
    request = (async () => {
      if (await storage.persisted()) return 'kept';
      return (await storage.persist()) ? 'granted' : 'refused';
    })().catch(() => 'failed').finally(() => asking.delete(storage));
    asking.set(storage, request);
  }
  return request;
}
