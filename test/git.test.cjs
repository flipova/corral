const test = require('node:test');
const assert = require('node:assert/strict');
const { parseStatus, createGit } = require('../core/git.cjs');
const clean = '# branch.head feat/test\0# branch.upstream origin/feat/test\0# branch.ab +0 -0\0';
test('parses paths containing spaces and rename records', () => {
  const s = parseStatus(clean + '1 .M N... 100644 100644 100644 abc abc file name.txt\0' + '2 R. N... 100644 100644 100644 abc abc R100 new name.txt\0old name.txt\0');
  assert.equal(s.branch, 'feat/test'); assert.equal(s.upstream, 'origin/feat/test');
  assert.equal(s.files[0].path, 'file name.txt'); assert.equal(s.files[1].original, 'old name.txt');
});
test('sync keeps local work: it fetches, and git itself refuses a fast-forward that would overwrite it', async () => {
  const calls = []; const g = createGit({ run: async (_b,_d,a) => { calls.push(a); if(a[0]==='status')return clean+'? local.txt\0'; if(a[0]==='fetch')return ''; throw Error('missing ref'); } });
  await g.sync('/repo');
  assert.equal(calls.some(a=>a[0]==='fetch'),true, 'local changes no longer block the sync');
});
test('sync never merges diverged histories', async () => {
  const calls=[]; const g=createGit({run:async(_b,_d,a)=>{calls.push(a);if(a[0]==='status')return clean.replace('+0 -0','+2 -3');if(a[0]==='fetch')return '';throw Error('missing ref');}});
  await assert.rejects(g.sync('/repo'), /diverged/);
  assert.equal(calls.some(a=>a[0]==='merge'),false);
});
test('save rejects an arbitrary path before staging',async()=>{
  const calls=[];const g=createGit({run:async(_b,_d,a)=>{calls.push(a);if(a[0]==='status')return clean+'? file.txt\0';if(a[0]==='symbolic-ref')return 'origin/main';throw Error('missing ref');}});
  await assert.rejects(g.save('/repo','test',['../outside']),/selection changed/);
  assert.equal(calls.some(a=>a.includes('add')),false);
});

test('GitHub reads are explicitly scoped to origin', async () => {
  const calls = [];
  const g = createGit({run: async (bin,dir,args) => {
    calls.push({bin,args});
    if (bin === 'git') return 'git@github.com:flipova/example.git';
    return '[]';
  }});
  await g.issues('/repo');
  assert.deepEqual(calls[1].args.slice(-2), ['--repo','flipova/example']);
});
test('refuses GitHub operations on unsupported remotes', async () => {
  const g = createGit({run: async () => 'https://gitlab.example.com/team/project.git'});
  await assert.rejects(g.issues('/repo'), /needs a github.com origin/);
});

test('publishes a SemVer draft only after checking its state on the origin repository', async () => {
  const calls = [];
  let isDraft = false;
  const g = createGit({ run: async (bin, _dir, args) => {
    if (bin === 'git') return 'git@github.com:flipova/example.git';
    calls.push(args);
    if (args[1] === 'view') return JSON.stringify({ tagName: 'v1.2.3', isDraft });
    return '';
  } });
  await assert.rejects(g.publishRelease('/repo', 'v1.2.3'), /existing draft/);
  assert.equal(calls.length, 1);
  isDraft = true;
  await g.publishRelease('/repo', 'v1.2.3');
  assert.deepEqual(calls.at(-1), ['release', 'edit', 'v1.2.3', '--draft=false', '--repo', 'flipova/example']);
});

test('lists all self-hosted runner pages for the repository associated with origin', async () => {
  const g = createGit({ run: async (bin, _dir, args) => {
    if (bin === 'git') return 'https://github.com/flipova/example.git';
    assert.deepEqual(args, ['api', '--paginate', 'repos/flipova/example/actions/runners', '--jq', '.runners[] | @json']);
    return [
      { id: 101, name: 'first', status: 'online', busy: true, os: 'Linux', labels: [{ name: 'arm64' }] },
      { id: 102, name: 'second', status: 'offline', busy: false, os: 'Windows', labels: [] },
    ].map(runner => JSON.stringify(runner)).join('\n');
  } });
  assert.deepEqual(await g.runners('/repo'), [
    { id: 101, name: 'first', status: 'online', labels: ['arm64'], detail: 'Linux · Busy · arm64' },
    { id: 102, name: 'second', status: 'offline', labels: [], detail: 'Windows · Idle' },
  ]);
});

test('can discover GitHub projects and explicitly create a private repository', async () => {
  const calls = [];
  const g = createGit({ run: async (_bin, _dir, args) => {
    calls.push(args);
    if (args[1] === 'list') return '[{"nameWithOwner":"team/project","visibility":"PRIVATE","url":"https://github.com/team/project"}]';
    return 'https://github.com/team/new-project';
  } });
  assert.equal((await g.remoteProjects(undefined, 'team'))[0].name, 'team/project');
  await assert.rejects(g.createRemoteProject(undefined, '--public'), /owner\/name/);
  assert.equal(await g.createRemoteProject(undefined, 'team/new-project'), 'https://github.com/team/new-project');
  assert.deepEqual(calls.at(-1), ['repo', 'create', 'team/new-project', '--private']);
});

test('sends a GitHub secret on standard input and scopes the command to origin', async () => {
  const g = createGit({ run: async (bin, _dir, args, stdin) => {
    if (bin === 'git') return 'git@github.com:flipova/example.git';
    assert.deepEqual(args, ['secret', 'set', 'TEST_KEY', '--repo', 'flipova/example', '--env', 'prod']);
    assert.equal(stdin, 'fixture-value');
  } });
  await g.setGithubSecret('/repo', 'TEST_KEY', 'fixture-value', 'prod');
});

test('recovers releases only for existing origin tags and after a confirmed missing release', async () => {
  const calls = [];
  let tagExists = false;
  let lookupError = 'HTTP 403';
  const git = createGit({ run: async (_bin, _dir, args) => {
    calls.push(args);
    if (args[0] === 'ls-remote') return tagExists ? 'abcd\trefs/tags/v1.2.3' : '';
    if (args[0] === 'remote') return 'git@github.com:flipova/example.git';
    if (args[1] === 'view' && lookupError) throw Error(lookupError);
    if (args[1] === 'view') return '{"tagName":"v1.2.3","isDraft":true}';
    return 'https://github.com/flipova/example/releases/tag/v1.2.3';
  } });
  await assert.rejects(git.recoverRelease('/repo', 'v1.2.3', 'notes'), /does not exist on origin/);
  tagExists = true;
  await assert.rejects(git.recoverRelease('/repo', 'v1.2.3', 'notes'), /HTTP 403/);
  assert.equal(calls.some(args => args[1] === 'create'), false);
  lookupError = 'release not found';
  assert.equal((await git.recoverRelease('/repo', 'v1.2.3', 'notes')).created, true);
  assert.ok(calls.at(-1).includes('--verify-tag'));
  assert.ok(calls.at(-1).includes('--draft'));
  lookupError = '';
  assert.equal((await git.recoverRelease('/repo', 'v1.2.3', 'notes')).created, false);
});

test('preserves inherited Git configuration when an extension host omits a blank value', () => {
  const { commandEnvironment } = require('../core/git.cjs');
  const complete = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: '' };
  assert.equal(commandEnvironment(complete).GIT_CONFIG_COUNT, '1');
  const { GIT_CONFIG_VALUE_0, ...incomplete } = complete;
  assert.deepEqual(commandEnvironment(incomplete), { ...complete, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' });
});

test('verifies a bundle before publishing it and preserves a pre-existing destination', async t => {
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-backup-test-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const target = path.join(root, 'backup.bundle');
  let verified = false;
  const g = createGit({ run: async (_bin, _dir, args) => {
    if (args[1] === 'create') {
      assert.deepEqual(args.slice(0, 2), ['bundle', 'create']);
      await fs.writeFile(args[2], 'bundle fixture');
    } else {
      verified = true;
      assert.deepEqual(args.slice(0, 2), ['bundle', 'verify']);
      await assert.rejects(fs.access(target), /ENOENT/);
    }
    return '';
  } });
  await g.createBackup(root, target);
  assert.equal(verified, true);
  assert.equal(await fs.readFile(target, 'utf8'), 'bundle fixture');
  assert.deepEqual(await fs.readdir(root), ['backup.bundle']);
  const existing = createGit({ run: async (_bin, _dir, args) => {
    if (args[1] === 'create') await fs.writeFile(args[2], 'different');
    return '';
  } });
  await assert.rejects(existing.createBackup(root, target), /EEXIST/);
  assert.equal(await fs.readFile(target, 'utf8'), 'bundle fixture');
});
