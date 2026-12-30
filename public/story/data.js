// Fetch the site's data files, each once.

export function loader(base) {
  const pending = new Map();
  return function load(name) {
    if (!pending.has(name)) {
      pending.set(name, fetch(`${base}${name}.json`).then((response) => {
        if (!response.ok) throw new Error(`${name}.json: ${response.status}`);
        return response.json();
      }).catch((error) => {
        pending.delete(name);
        throw error;
      }));
    }
    return pending.get(name);
  };
}
