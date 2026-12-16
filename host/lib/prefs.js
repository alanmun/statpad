// Settings that are changed on the dashboard and saved on the host. Values from
// the environment (.env) are only the starting defaults: once a setting has
// been changed on the dashboard, the saved value wins.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Every saved setting and the values it may take.
const ALLOWED = {
  units: ['fahrenheit', 'celsius'],
};

// With no file path the settings only live in memory (for tests).
export function createPrefs(file, defaults) {
  const values = { ...defaults };

  if (file) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      for (const key of Object.keys(ALLOWED)) {
        if (ALLOWED[key].includes(saved[key])) values[key] = saved[key];
      }
    } catch {
      // No file yet, or an unreadable one. Keep the defaults.
    }
  }

  return {
    get: (key) => values[key],
    all: () => ({ ...values }),
    // Applies the known keys with allowed values and ignores the rest. Returns
    // the names of the settings that actually changed.
    update(input) {
      const changed = [];
      if (!input || typeof input !== 'object') return changed;
      for (const key of Object.keys(ALLOWED)) {
        if (ALLOWED[key].includes(input[key]) && values[key] !== input[key]) {
          values[key] = input[key];
          changed.push(key);
        }
      }
      if (changed.length && file) {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(`${file}.tmp`, JSON.stringify(values, null, 2));
        renameSync(`${file}.tmp`, file);
      }
      return changed;
    },
  };
}
