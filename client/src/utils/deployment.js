export function verifiedUrl(item) {
  if (!item || item.simulated || item.status !== 'ready' || item.publicVerified !== true) return null;
  return /^https:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(item.url || '') ? item.url : null;
}
export function mergeLines(previous, incoming) {
  const last = previous.at(-1)?.seq || 0;
  return [...previous, ...incoming.filter(line => line.seq > last)].slice(-3000);
}
