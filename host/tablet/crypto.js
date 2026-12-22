// Stands in for node:crypto on the tablet. It is only used to start a Google
// sign-in, and that is done in a browser on a PC, never on the tablet.
const no = () => {
  throw new Error('The Google sign-in is done on a PC, then copied to the tablet.');
};
export const createHash = no;
export const randomBytes = no;
