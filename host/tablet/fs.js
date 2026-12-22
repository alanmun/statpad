// Stands in for node:fs on the tablet. Files are kept by the kiosk app in its
// private storage, by name only: there are no folders.

const app = () => window.StatpadHost;
const nameOf = (file) => String(file).replace(/^.*\//, '');

export function readFileSync(file) {
  const text = app().read(nameOf(file));
  if (text === null || text === undefined) throw new Error(`No such file: ${file}`);
  return text;
}

export function writeFileSync(file, text) {
  app().write(nameOf(file), String(text));
}

export function renameSync(from, to) {
  app().write(nameOf(to), readFileSync(from));
  app().remove(nameOf(from));
}

export function rmSync(file) {
  app().remove(nameOf(file));
}

export function mkdirSync() {}
export function chmodSync() {}
