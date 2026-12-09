const { test } = require('node:test');
const assert = require('node:assert/strict');
const { analyze, ANALYSIS_STATUSES } = require('../src/services/rootCauseAnalyzer');

function evidenceText(result) {
  return (result.evidence || []).join('\n');
}

test('missing dependency: identifies an unresolved package from real log evidence', () => {
  const result = analyze({
    error: { phase: 'build', message: "Cannot find module 'express'", category: 'unknown' },
    logs: [
      { stream: 'stdout', line: 'npm install' },
      { stream: 'stderr', line: "Error: Cannot find module 'express'" },
    ],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /express/i);
  assert.match(result.rootCause, /dependency|package/i);
  assert.match(evidenceText(result), /Cannot find module 'express'/);
  assert.match(result.suggestedFix, /express/i);
  assert.ok(result.confidence > 0 && result.confidence <= 100);
});

test('missing build script: identifies the missing package.json script', () => {
  const result = analyze({
    error: { phase: 'build', message: 'npm run build failed with exit code 1', category: 'build_failure' },
    logs: [
      { stream: 'stderr', line: 'npm ERR! Missing script: "build"' },
      { stream: 'stderr', line: 'npm ERR! To see a list of scripts, run: npm run' },
    ],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /build/i);
  assert.match(result.rootCause, /script/i);
  assert.match(evidenceText(result), /Missing script/);
  assert.match(result.suggestedFix, /build/i);
});

test('missing environment variable: names the variable without exposing a value', () => {
  const result = analyze({
    error: { phase: 'config', message: 'JWT_SECRET is required when NODE_ENV=production', category: 'environment_configuration' },
    logs: [],
    secrets: ['actual-jwt-secret-value'],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /JWT_SECRET/);
  assert.match(result.suggestedFix, /JWT_SECRET/);
  assert.ok(!JSON.stringify(result).includes('actual-jwt-secret-value'));
});

test('distinguishes a configured environment variable from an unconfigured one', () => {
  const result = analyze({
    error: { phase: 'config', message: 'DATABASE_URL is required', category: 'environment_configuration' },
    project: { env: [{ name: 'DATABASE_URL', scope: 'backend' }] },
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /listed in project settings/i);
  assert.match(result.rootCause, /scope/i);
});

test('port/listening failure: identifies the port conflict from EADDRINUSE evidence', () => {
  const result = analyze({
    error: { phase: 'deploying', message: 'listen EADDRINUSE: address already in use :::3000', category: 'container_startup' },
    logs: [
      { stream: 'stdout', line: '[runtime] Error: listen EADDRINUSE: address already in use :::3000' },
    ],
    config: { backend: { port: 3000 } },
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /port 3000/i);
  assert.match(result.rootCause, /already in use/i);
  assert.match(evidenceText(result), /EADDRINUSE/);
});

test('docker build failure: reports the failing image step', () => {
  const result = analyze({
    error: { phase: 'build', message: 'docker build failed', category: 'docker_image_build' },
    logs: [
      { stream: 'stderr', line: 'Step 5/10 : RUN npm install' },
      { stream: 'stderr', line: 'ERROR: failed to solve: process "/bin/sh -c npm install" did not complete successfully: exit code: 1' },
    ],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /docker image build/i);
  assert.match(result.rootCause, /npm install/i);
  assert.match(evidenceText(result), /Step 5\/10/);
  assert.match(result.suggestedFix, /npm install/i);
});

test('health check failure: explains the timeout and points at configuration', () => {
  const result = analyze({
    error: { phase: 'healthcheck', message: 'Health check failed: no response', category: 'health_check' },
    logs: [{ stream: 'stdout', line: '[runtime] Server listening on port 3000' }],
    config: { backend: { port: 3000, healthCheckPath: '/health' } },
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /health check/i);
  assert.match(result.rootCause, /\/health/);
  assert.match(result.rootCause, /port 3000/i);
  assert.match(result.suggestedFix, /health check path/i);
});

test('unknown error: returns an honest unknown state instead of inventing a cause', () => {
  const result = analyze({
    error: { phase: 'build', message: 'something went wrong', category: 'unknown' },
    logs: [{ stream: 'stderr', line: 'something went wrong' }],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.UNKNOWN);
  assert.match(result.rootCause, /could not be determined/i);
  assert.ok(result.confidence < 50);
  assert.ok(Array.isArray(result.evidence));
});

test('insufficient evidence: says so clearly when there is no message or log', () => {
  const result = analyze({});

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.INSUFFICIENT_EVIDENCE);
  assert.equal(result.confidence, 0);
  assert.deepEqual(result.evidence, []);
  assert.match(result.rootCause, /not enough evidence/i);
  assert.ok(result.suggestedFix);
});

test('insufficient evidence: recognises the Stage 1 no-evidence explanation', () => {
  const result = analyze({
    error: {
      phase: null,
      message: 'Deployment failed with insufficient error evidence for classification.',
      category: 'unknown',
    },
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.INSUFFICIENT_EVIDENCE);
  assert.equal(result.confidence, 0);
});

test('secret redaction: removes supplied secrets and credential patterns from all RCA fields', () => {
  const secret = 'super-secret-value-123';
  const token = `ghp_${'a'.repeat(36)}`;
  const result = analyze({
    error: {
      phase: 'build',
      message: `npm ERR! code ERESOLVE with API_SECRET=${secret} and token ${token}`,
      category: 'dependency_install',
    },
    logs: [
      { stream: 'stderr', line: `npm ERR! code ERESOLVE while using API_SECRET=${secret}` },
      { stream: 'stderr', line: `Authorization: Bearer ${token}` },
      { stream: 'stderr', line: 'connecting to postgres://user:password@database.internal/app' },
    ],
    secrets: [secret],
  });

  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes(secret));
  assert.ok(!serialized.includes(token));
  assert.ok(!serialized.includes('password@database.internal'));
  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
});

test('analysis is bounded to a reasonable number of log lines and evidence entries', () => {
  const logs = Array.from({ length: 2000 }, (_, index) => ({
    stream: index % 2 ? 'stderr' : 'stdout',
    line: `line ${index} Cannot find module 'express'`,
  }));
  const result = analyze({
    error: { phase: 'build', message: "Cannot find module 'express'", category: 'dependency_install' },
    logs,
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.ok(result.evidence.length <= 6);
});

test('github clone auth failure: reports rejected credentials without claiming expiry', () => {
  const result = analyze({
    error: { phase: 'clone', message: 'Git clone failed (auth): fatal: Authentication failed', category: 'repository_clone' },
    logs: [
      { stream: 'stderr', line: 'remote: Invalid username or password.' },
      { stream: 'stderr', line: 'fatal: Authentication failed for https://github.com/acme/private-api.git/' },
    ],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /authentication was rejected/i);
  assert.match(result.rootCause, /credential/i);
  assert.match(result.suggestedFix, /reconnect GitHub/i);
  assert.match(evidenceText(result), /Invalid username or password/);
  assert.ok(!/definitely expired|token is expired/i.test(result.rootCause));
});

test('github clone not found: distinguishes missing repository from auth failure', () => {
  const result = analyze({
    error: { phase: 'clone', message: 'Git clone failed (not_found): remote: Repository not found.', category: 'repository_clone' },
    logs: [{ stream: 'stderr', line: 'remote: Repository not found.' }],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /not found|inaccessible/i);
});

test('github clone permission denied: reports insufficient repository access', () => {
  const result = analyze({
    error: { phase: 'clone', message: 'Git clone failed (permission): remote: Permission to acme/api.git denied to bot.', category: 'repository_clone' },
    logs: [{ stream: 'stderr', line: 'remote: Permission to acme/api.git denied to octocat.' }],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /permission/i);
});

test('invalid component root directory: names the component and missing package.json', () => {
  const result = analyze({
    error: { phase: 'config', message: "The selected backend root directory 'server' does not contain a package.json file.", category: 'invalid_project_configuration', component: 'backend' },
    logs: [],
    config: { backend: { rootDir: 'server' } },
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /backend root directory 'server'/i);
  assert.match(result.rootCause, /package\.json/);
  assert.match(result.suggestedFix, /package\.json/);
});

test('missing frontend output directory: explains the configured output problem', () => {
  const result = analyze({
    error: { phase: 'build', message: "The configured build output directory 'dist' was not produced by the frontend build.", category: 'build_failure', component: 'frontend' },
    logs: [{ stream: 'stderr', line: "The configured build output directory 'dist' was not produced by the frontend build." }],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /output directory 'dist'/i);
});

test('git clone timeout is diagnosed as clone timeout, not Docker build', () => {
  const result = analyze({
    error: { phase: 'clone', message: 'Git clone failed (timeout): git timed out after 300s', category: 'repository_clone' },
    logs: [
      { stream: 'system', line: 'Worker worker-1 (docker executor v0.1.0) on host starting build.' },
      { stream: 'stderr', line: 'ERROR: Git clone failed (timeout): git timed out after 300s' },
    ],
    config: { type: 'react', frontend: { rootDir: '.', buildCommand: 'npm run build', outputDir: 'dist' } },
    secrets: [],
  });
  assert.match(result.rootCause, /clone|timed out|time limit/i);
  assert.doesNotMatch(result.rootCause, /Docker image/i);
});

test('old worker full-stack rejection: no recorded version is reported honestly', () => {
  const result = analyze({
    error: {
      phase: 'config',
      message: 'The Docker executor currently deploys frontend-only or backend-only projects. Configure the components separately until full-stack containers land.',
      category: 'invalid_project_configuration',
    },
    logs: [
      { stream: 'system', line: 'Worker worker-1 (docker executor v0.1.0) on host starting build.' },
      { stream: 'stderr', line: 'The Docker executor currently deploys frontend-only or backend-only projects.' },
    ],
    secrets: [],
  });

  // No worker version record: we can identify the old guard from the message,
  // but we must not claim the running worker is outdated as a confirmed fact.
  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.INSUFFICIENT_EVIDENCE);
  assert.match(result.rootCause, /full-stack|frontend and backend/i);
  assert.match(result.rootCause, /cannot be confirmed|no worker version/i);
  assert.match(result.suggestedFix, /restart|latest|redeploy/i);
  assert.ok(result.confidence > 0 && result.confidence < 80);
});

test('old worker full-stack rejection: full-stack containers phrase is also recognized', () => {
  const result = analyze({
    error: {
      phase: 'config',
      message: 'The Docker executor currently deploys frontend-only or backend-only projects. Configure the components separately until full-stack containers land.',
      category: 'invalid_project_configuration',
    },
    logs: [
      { stream: 'stderr', line: 'ERROR: full-stack containers not supported by this executor version.' },
    ],
    secrets: [],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.INSUFFICIENT_EVIDENCE);
  assert.match(result.rootCause, /full-stack|frontend and backend/i);
  assert.match(result.suggestedFix, /restart|latest|redeploy/i);
});

test('old worker full-stack rejection: known old worker version is evidence-based', () => {
  const result = analyze({
    error: {
      phase: 'config',
      message: 'The Docker executor currently deploys frontend-only or backend-only projects.',
      category: 'invalid_project_configuration',
    },
    logs: [],
    worker: { workerId: 'worker-1', version: '0.1.0', executor: 'docker' },
    secrets: [],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /predates|before full-stack support|full-stack/i);
  assert.match(result.rootCause, /0\.1\.0/);
  assert.ok(result.evidence.some((line) => /version 0\.1\.0/.test(line)));
  assert.ok(result.confidence >= 80);
});

test('outdated worker error: current worker version makes evidence contradictory', () => {
  const result = analyze({
    error: {
      phase: 'config',
      message: 'The Docker executor currently deploys frontend-only or backend-only projects.',
      category: 'invalid_project_configuration',
    },
    logs: [],
    worker: { workerId: 'worker-1', version: '0.2.0', executor: 'docker' },
    secrets: [],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.INSUFFICIENT_EVIDENCE);
  assert.match(result.rootCause, /contradictory|could not be confirmed/i);
});
t e s t ( ' n g i n x   p e r m i s s i o n   e r r o r :   c l a s s i f i e s   m k d i r   c l i e n t _ t e m p   P e r m i s s i o n   d e n i e d   a s   c o n t a i n e r _ p e r m i s s i o n s ' ,   ( )   = >   {  
     c o n s t   r e s u l t   =   a n a l y z e ( {  
         e r r o r :   {   p h a s e :   ' h e a l t h c h e c k ' ,   m e s s a g e :   ' n g i n x :   m k d i r ( )   " / v a r / c a c h e / n g i n x / c l i e n t _ t e m p "   f a i l e d   ( 1 3 :   P e r m i s s i o n   d e n i e d ) ' ,   c a t e g o r y :   ' h e a l t h _ c h e c k '   } ,  
         l o g s :   [  
             {   s t r e a m :   ' s t d o u t ' ,   l i n e :   ' n g i n x :   m k d i r ( )   " / v a r / c a c h e / n g i n x / c l i e n t _ t e m p "   f a i l e d   ( 1 3 :   P e r m i s s i o n   d e n i e d ) '   } ,  
         ] ,  
     } ) ;  
  
     a s s e r t . e q u a l ( r e s u l t . a n a l y s i s S t a t u s ,   A N A L Y S I S _ S T A T U S E S . C O M P L E T E D ) ;  
     a s s e r t . m a t c h ( r e s u l t . r o o t C a u s e ,   / N g i n x   c a n n o t   c r e a t e   i t s   t e m p o r a r y   c l i e n t - b o d y   d i r e c t o r y / ) ;  
     a s s e r t . m a t c h ( e v i d e n c e T e x t ( r e s u l t ) ,   / m k d i r . * c l i e n t _ t e m p | P e r m i s s i o n   d e n i e d / ) ;  
     a s s e r t . o k ( r e s u l t . c o n f i d e n c e   >   0   & &   r e s u l t . c o n f i d e n c e   < =   1 0 0 ) ;  
 } ) ;  
  
 t e s t ( ' p e e r   d e p e n d e n c y   c o n f l i c t   r e q u i r e s   E R E S O L V E :   d o e s   n o t   m a t c h   u n r e l a t e d   w a r n i n g s ' ,   ( )   = >   {  
     / /   A   R e a c t   p e e r   d e p e n d e n c y   w a r n i n g   s h o u l d   N O T   t r i g g e r   t h e   p e e r   d e p e n d e n c y   r u l e  
     c o n s t   r e s u l t   =   a n a l y z e ( {  
         e r r o r :   {   p h a s e :   ' b u i l d ' ,   m e s s a g e :   ' R e a c t   p e e r   d e p e n d e n c y   c o n f l i c t :   R e a c t   r e q u i r e s   R e a c t ^ 1 8 . 0 . 0   b u t   y o u   h a v e   R e a c t ^ 1 7 . 0 . 0   i n s t a l l e d ' ,   c a t e g o r y :   ' u n k n o w n '   } ,  
         l o g s :   [  
             {   s t r e a m :   ' s t d e r r ' ,   l i n e :   ' R e a c t   p e e r   d e p e n d e n c y   c o n f l i c t :   R e a c t   r e q u i r e s   R e a c t ^ 1 8 . 0 . 0   b u t   y o u   h a v e   R e a c t ^ 1 7 . 0 . 0   i n s t a l l e d '   } ,  
         ] ,  
     } ) ;  
  
     / /   S h o u l d   n o t   b e   a   c o m p l e t e d   p e e r   d e p e n d e n c y   d i a g n o s i s  
     a s s e r t . n o t E q u a l ( r e s u l t . a n a l y s i s S t a t u s ,   A N A L Y S I S _ S T A T U S E S . C O M P L E T E D ) ;  
     / /   I f   i t   c o m p l e t e s ,   i t   s h o u l d   n o t   c l a i m   p e e r   d e p e n d e n c y   c o n f l i c t  
     i f   ( r e s u l t . a n a l y s i s S t a t u s   = = =   A N A L Y S I S _ S T A T U S E S . C O M P L E T E D )   {  
         a s s e r t . o k ( ! r e s u l t . r o o t C a u s e . i n c l u d e s ( ' p e e r   d e p e n d e n c y   c o n f l i c t ' ) ,   ' E x p e c t e d   n o   p e e r   d e p e n d e n c y   c l a i m   w i t h o u t   E R E S O L V E ' ) ;  
     }  
 } ) ;  
  
 t e s t ( ' p e e r   d e p e n d e n c y   c o n f l i c t   I S   d i a g n o s e d   w h e n   E R E S O L V E   i s   p r e s e n t ' ,   ( )   = >   {  
     c o n s t   r e s u l t   =   a n a l y z e ( {  
         e r r o r :   {   p h a s e :   ' b u i l d ' ,   m e s s a g e :   ' E R E S O L V E   c o u l d   n o t   r e s o l v e   d e p e n d e n c i e s :   p e e r   d e p   c o n f l i c t ' ,   c a t e g o r y :   ' b u i l d _ f a i l u r e '   } ,  
         l o g s :   [  
             {   s t r e a m :   ' s t d e r r ' ,   l i n e :   ' E R E S O L V E   c o u l d   n o t   r e s o l v e   d e p e n d e n c i e s :   p e e r   d e p   c o n f l i c t '   } ,  
         ] ,  
     } ) ;  
  
     a s s e r t . e q u a l ( r e s u l t . a n a l y s i s S t a t u s ,   A N A L Y S I S _ S T A T U S E S . C O M P L E T E D ) ;  
     a s s e r t . m a t c h ( r e s u l t . r o o t C a u s e ,   / p e e r   d e p e n d e n c y | E R E S O L V E / i ) ;  
 } ) ;  
 