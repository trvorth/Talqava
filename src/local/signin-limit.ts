// A brake on guessing the one password. A wrong try already waits a second, but that does not slow a guesser who
// sends many tries at once; this counts wrong tries from everyone and refuses further ones for a minute after ten.
// People who are already signed in are not affected.
const WINDOW_MS = 60_000;
const MOST = 10;
const wrong: number[] = [];

const recent = (now: number) => {
  while (wrong.length && now - wrong[0] > WINDOW_MS) wrong.shift();
  return wrong.length;
};

/** Whether sign-in is refused for now: ten wrong passwords in the last minute. */
export const tooManyTries = (now = Date.now()): boolean => recent(now) >= MOST;
/** Records a wrong password. */
export const wrongTry = (now = Date.now()): void => void wrong.push(now);
/** A right password clears the count. */
export const rightTry = (): void => void (wrong.length = 0);
