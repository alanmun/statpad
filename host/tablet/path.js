// Stands in for node:path on the tablet, where files have names but no folders.
export default {
  dirname: () => '',
  join: (...parts) => parts.filter(Boolean).join('/'),
};
