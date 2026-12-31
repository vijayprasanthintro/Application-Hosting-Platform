const fs = require('fs');
const path = require('path');
const { runProcess } = require('./process');

function assertSafeRepoUrl(repoUrl) {
  if (!/^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\.git)?$/.test(repoUrl)) {
    throw new Error('Only https://github.com/owner/repo repository URLs are supported.');
  }
}

async function cloneRepository({repoUrl,branch,token,destDir,onLog=()=>{},signal,run=runProcess}) {
  assertSafeRepoUrl(repoUrl);
  if(!/^[\w][\w./-]{0,199}$/.test(branch) || branch.includes('..') || !path.isAbsolute(destDir))
    throw Error('Invalid clone parameters.');
  await fs.promises.mkdir(destDir,{mode:0o700});
  const env={GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:require('os').devNull,
    GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',GIT_CONFIG_COUNT:'3',
    GIT_CONFIG_KEY_0:'credential.helper',GIT_CONFIG_VALUE_0:'',
    GIT_CONFIG_KEY_1:'http.followRedirects',GIT_CONFIG_VALUE_1:'false',
    GIT_CONFIG_KEY_2:'core.hooksPath',GIT_CONFIG_VALUE_2:require('os').devNull};
  const basic=token && Buffer.from('x-access-token:'+token).toString('base64');
  const auth=basic?{GIT_CONFIG_COUNT:'4',GIT_CONFIG_KEY_3:'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_3:'Authorization: Basic '+basic}:{};
  const args=['clone','--depth','1','--branch',branch,'--single-branch','--no-recurse-submodules','--',repoUrl,destDir];
  try {
    await run('git',args,{env:{...env,...auth},signal,timeoutMs:300000,secrets:[basic,token]});
    const {stdout}=await run('git',['-C',destDir,'log','-1','--format=%H%n%s%n%an'],{env,signal,timeoutMs:15000});
    const [sha,message,author]=stdout.split('\n');
    if(!/^[a-f0-9]{40}$/.test(sha))throw Error('Invalid commit');
    onLog('system','Checked out '+sha.slice(0,12));
    return {dir:destDir,commit:{sha,message:message?.slice(0,256),author:author?.slice(0,120)}};
  } catch(err) {
    const kind=/branch .*not found/i.test(err.message)?'branch missing':
      /authentication|credentials|403|401|username/i.test(err.message)?'authentication failed':
      /not found/i.test(err.message)?'repository unavailable':/timed out/i.test(err.message)?'timeout':'checkout failed';
    throw Object.assign(Error('GitHub clone '+kind),{phase:'clone',cloneKind:kind});
  }
}

function detectPackageManager(rootDir) {
  if (fs.existsSync(path.join(rootDir, 'pnpm-lock.yaml'))) return { install: 'pnpm install --frozen-lockfile || pnpm install', run: 'pnpm' };
  if (fs.existsSync(path.join(rootDir, 'yarn.lock'))) return { install: 'yarn install --frozen-lockfile || yarn install', run: 'yarn' };
  if (fs.existsSync(path.join(rootDir, 'package-lock.json'))) return { install: 'npm ci || npm install', run: 'npm run' };
  return { install: 'npm install', run: 'npm run' };
}

function detectFrontendOutput(rootDir, configured) {
  if (configured === '.') return '.';
  if (configured) {
    // Return the requested directory when it was not produced so callers can
    // report the exact missing output instead of accidentally serving the repo.
    return configured;
  }
  for (const candidate of ['dist', 'build', 'out', 'public']) {
    if (fs.existsSync(path.join(rootDir, candidate))) return candidate;
  }
  if (fs.existsSync(path.join(rootDir, 'index.html'))) return '.';
  return 'dist';
}

module.exports = { cloneRepository, detectPackageManager, detectFrontendOutput, assertSafeRepoUrl };
