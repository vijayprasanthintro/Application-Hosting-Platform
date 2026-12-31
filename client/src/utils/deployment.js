export function verifiedUrl(item) {
  if (!item || item.simulated || item.status !== 'ready' || item.publicVerified !== true) return null;
  return /^https:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(item.url || '') ? item.url : null;
}
export function mergeLines(previous, incoming) {
  const last = previous.at(-1)?.seq || 0;
  return [...previous, ...incoming.filter(line => line.seq > last)].slice(-3000);
}

export function frontendDefaults(frontend, before, after) {
  const install=frontend.installCommand, build=frontend.buildCommand;
  if (after==='static' && install==='npm install' && build==='npm run build' && frontend.outputDir==='dist')
    return {...frontend,installCommand:'',buildCommand:'',outputDir:'.'};
  if (before==='static' && !install && !build && frontend.outputDir==='.' && after!=='static')
    return {...frontend,installCommand:'npm install',buildCommand:'npm run build',outputDir:'dist'};
  return frontend;
}
