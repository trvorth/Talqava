// A brake on guessing the one password. A wrong try already waits a second, but that does not slow a guesser who
// sends many tries at once; this counts wrong tries per address and refuses further ones from that address for a
// minute after ten. It is per address, so nobody can keep everyone else, the owner included, from signing in by
// sending wrong passwords (finding F83). People who are already signed in are not affected.
const WINDOW_MS = 60_000;
const MOST = 10;
const wrong = new Map<string, number[]>();

const recent = (now: number, from: string) => {
  const list = wrong.get(from);
  if (!list) return 0;
  while (list.length && now - list[0] > WINDOW_MS) list.shift();
  if (!list.length) wrong.delete(from);
  return list.length;
};

/** Whether sign-in from this address is refused for now: ten wrong passwords from it in the last minute. */
export const tooManyTries = (now = Date.now(), from = ""): boolean => recent(now, from) >= MOST;
/** Records a wrong password from an address. */
export const wrongTry = (now = Date.now(), from = ""): void => {
  // Addresses are forgotten oldest first past 10,000, so the list itself cannot grow without limit.
  if (!wrong.has(from) && wrong.size >= 10_000) wrong.delete(wrong.keys().next().value!);
  (wrong.get(from) ?? wrong.set(from, []).get(from)!).push(now);
};
/** A right password clears the count for that address. */
export const rightTry = (from = ""): void => void wrong.delete(from);
