/**
 * One thing at a time per key. Used where a read decides a following write (the next case number in a server), because
 * with a database that answers over the network two such steps can no longer be assumed to run back to back.
 */
const tails = new Map();

function withLock(key, fn) {
  const prev = tails.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  const tail = next.catch(() => {});
  tails.set(key, tail);
  tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
  return next;
}

module.exports = { withLock };
