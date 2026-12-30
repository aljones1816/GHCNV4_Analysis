// Where the review's feedback is kept.
//
// The browser's localStorage is the working copy: it is read before the first
// paint and written on every change. Where the tool runs as a Claude artifact
// that has been given the `db` and `user` capabilities, the same state is also
// kept in the reviewer's private document there, so that it survives a
// cleared browser and follows them to another device. Where neither works the
// state lives in memory and the shell says so.
//
// None of this is reachable from the public site: the tool is not part of it.

const CLOUD_DOCUMENT = 'simpletemp-review';
// Documents in the artifact database are capped; a review this large should be exported instead.
const CLOUD_LIMIT = 700000;

export function createStorage(key, { onRemote = () => {}, onStatus = () => {} } = {}) {
  let local = true;
  let cloud = 'none';        // 'none' | 'connecting' | 'on' | 'failed' | 'too-large'
  let cloudDocument = null;
  let cloudRead = false;     // nothing is written until the stored copy has been read
  let writing = false;
  let queued = null;
  let timer = null;

  const status = () => ({ local, cloud });
  const report = () => onStatus(status());

  function load() {
    try {
      const text = window.localStorage.getItem(key);
      // A write test: storage that reads but cannot write (private modes) is no storage.
      window.localStorage.setItem(`${key}:probe`, '1');
      window.localStorage.removeItem(`${key}:probe`);
      return text ? JSON.parse(text) : null;
    } catch (error) {
      local = false;
      return null;
    }
  }

  async function writeCloud() {
    if (!cloudDocument || !cloudRead || writing || queued === null) return;
    const json = queued;
    queued = null;
    if (json.length > CLOUD_LIMIT) {
      cloud = 'too-large';
      report();
      return;
    }
    writing = true;
    try {
      await cloudDocument.set({ json, updatedAt: new Date().toISOString() });
      if (cloud !== 'on') {
        cloud = 'on';
        report();
      }
    } catch (error) {
      cloud = 'failed';
      report();
    }
    writing = false;
    if (queued !== null) writeCloud();
  }

  function save(state) {
    const json = JSON.stringify(state);
    try {
      window.localStorage.setItem(key, json);
      if (!local) {
        local = true;
        report();
      }
    } catch (error) {
      if (local) {
        local = false;
        report();
      }
    }
    queued = json;
    clearTimeout(timer);
    timer = setTimeout(writeCloud, 1200);
  }

  /** Look for the artifact's database. Resolves quietly to nothing outside an artifact. */
  async function connect() {
    const claude = window.claude;
    if (!claude || typeof claude.use !== 'function') return;
    cloud = 'connecting';
    report();
    try {
      const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
      if (!db || !user) throw new Error('unavailable');
      const id = await user.id();
      if (!id) throw new Error('signed out');
      cloudDocument = db.doc(`data/users/${id}/${CLOUD_DOCUMENT}`);
      const snapshot = await cloudDocument.get();
      const fromCache = Boolean(snapshot.metadata && snapshot.metadata.fromCache);
      if (snapshot.exists) {
        const data = snapshot.data();
        if (data && typeof data.json === 'string') onRemote(JSON.parse(data.json));
      }
      // Only an answer from the server says what is really stored; a cached one could be
      // older, and writing on the strength of it could overwrite newer work.
      cloudRead = !fromCache;
      cloud = cloudRead ? 'on' : 'failed';
      report();
      writeCloud();
    } catch (error) {
      cloud = 'failed';
      cloudDocument = null;
      report();
    }
  }

  /** Offer a file to the reviewer. True if a way to do it was found; the browser may still decline. */
  async function download(filename, text, type) {
    const claude = window.claude;
    if (claude && typeof claude.use === 'function') {
      try {
        const downloads = await claude.use('downloads');
        if (!downloads) return false;
        await downloads.save({ filename, data: text });
        return true;
      } catch (error) {
        return false;
      }
    }
    try {
      const url = URL.createObjectURL(new Blob([text], { type }));
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      return true;
    } catch (error) {
      return false;
    }
  }

  /** Whether offering a download is worth a button: always outside an artifact, and inside one only with the capability. */
  async function canDownload() {
    const claude = window.claude;
    if (!claude || typeof claude.use !== 'function') return true;
    try {
      return Boolean(await Promise.race([claude.use('downloads'), new Promise((resolve) => setTimeout(() => resolve(null), 8000))]));
    } catch (error) {
      return false;
    }
  }

  return { load, save, connect, status, download, canDownload };
}
