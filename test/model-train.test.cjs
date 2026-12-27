'use strict';
// ci/lib/model-train: one training, four places. The commands are run for real; ssh, colab and kaggle are stood in for
// by programs that keep the same words (the real ssh when CORRAL_TEST_SSHD=1).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const SCRIPT = path.join(__dirname, '..', 'data', 'ci-lib', 'model-train', 'train.sh');
const skip = process.platform === 'win32' || (spawnSync('python3', ['--version']).status !== 0 && 'no python3');

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-train-')), dir = path.join(root, 'ml'), bin = path.join(root, 'bin'), home = path.join(root, 'home');
  for (const d of [dir, bin, home]) fs.mkdirSync(d); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'train.sh'), 'mkdir -p runs/$TRAIN_MODEL; echo "learning $TRAIN_MODEL for ${TRAIN_MINUTES:-ever} at $TRAIN_WHERE"; if [ "${HF_TOKEN:-}${MT_HF:-}" ] && [ "$TRAIN_WHERE" != runner ]; then echo LEAK; fi; [ "$TRAIN_MODEL" != broken ] || exit 1; sleep ${SLOW:-0}; echo weights > runs/$TRAIN_MODEL/model.bin; echo "# good" > runs/$TRAIN_MODEL/report.md\n');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'secret.txt\n'); fs.writeFileSync(path.join(dir, 'secret.txt'), 'never sent');
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' }); git('init', '-q'); git('add', '.'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one');
  const defaults = { MT_RUN: 'bash train.sh', MT_SETUP: 'echo installed', MT_OUTPUT: 'runs', MT_PUBLISH: 'echo "published $TRAIN_MODEL $TRAIN_PUBLISH ${#HF_TOKEN}" > ../published', MT_PUBLISH_SETUP: 'echo ready', MT_REPORT: 'runs/{model}/report.md', MT_MODEL: '', MT_WHERE: 'runner', MT_MINUTES: '', MT_HOURS: '6', MT_HF: 'hf_x', MT_SSH_HOST: '', MT_SSH_KEY: '', MT_SSH_KNOWN: '', MT_SSH_PORT: '22', MT_SSH_FOLDER: 'corral-training', MT_COLAB: '', MT_GPU: 'T4', MT_COLAB_VERSION: '0.8.1', MT_KAGGLE_USER: '', MT_KAGGLE: '', MT_KAGGLE_VERSION: '2.2.6', MT_EVERY: '0.2' };
  const run = (env = {}) => { const summary = path.join(root, 'summary'); fs.writeFileSync(summary, '');
    const r = spawnSync('bash', [SCRIPT], { cwd: dir, encoding: 'utf8', env: { PATH: bin + ':' + process.env.PATH, HOME: home, TMPDIR: root, GITHUB_STEP_SUMMARY: summary, GITHUB_REPOSITORY: 'o/ml', ...defaults, TRAIN_MODEL: 'volte-1.0', ...env } });
    return { code: r.status, out: r.stdout + r.stderr, summary: fs.readFileSync(summary, 'utf8') }; };
  const tool = (name, text) => fs.writeFileSync(path.join(bin, name), text, { mode: 0o755 });
  // python3 -m venv: a folder whose pip installs nothing, the tools are the ones of the test
  const real = execFileSync('bash', ['-c', 'command -v python3'], { encoding: 'utf8' }).trim();
  tool('python3', `#!/bin/bash\nif [ "$1 $2" = "-m venv" ]; then d="\${@: -1}"; mkdir -p "$d/bin"; printf '#!/bin/sh\\n' > "$d/bin/pip"; printf 'true\\n' > "$d/bin/activate"; chmod +x "$d/bin/pip"; for x in colab kaggle; do [ -f "${bin}/$x" ] && cp "${bin}/$x" "$d/bin/$x"; done; exit 0; fi\nexec "${real}" "$@"\n`);
  return { root, dir, bin, home, run, tool, made: f => fs.existsSync(path.join(dir, f)), published: () => { try { return fs.readFileSync(path.join(root, 'published'), 'utf8').trim(); } catch { return ''; } } };
}

test('on the runner: trained, shown, published only when asked', { skip }, t => {
  const p = project(t); let r = p.run({ TRAIN_MINUTES: '5' });
  assert.equal(r.code, 0, r.out); assert.match(r.out, /learning volte-1\.0 for 5 at runner/); assert.ok(p.made('runs/volte-1.0/model.bin')); assert.match(r.summary, /# good/); assert.equal(p.published(), '');
  r = p.run({ TRAIN_PUBLISH: 'private' }); assert.equal(r.code, 0, r.out); assert.equal(p.published(), 'published volte-1.0 private 4');
  r = p.run({ TRAIN_WHERE: '$where', TRAIN_MINUTES: '$minutes', TRAIN_PUBLISH: '$publish' }); assert.equal(r.code, 0, 'GitLab leaves the name of a variable nobody gave: ' + r.out);
  for (const [env, why] of [[{ TRAIN_MODEL: 'broken' }, null], [{ TRAIN_MODEL: 'a; rm -rf /' }, /the name of the model/], [{ TRAIN_MINUTES: '1h' }, /whole number/], [{ TRAIN_WHERE: 'moon' }, /where: runner/], [{ TRAIN_PUBLISH: 'public', MT_HF: '' }, /HF_TOKEN is missing/], [{ MT_OUTPUT: 'nothing' }, /does not exist/]]) { r = p.run(env); assert.notEqual(r.code, 0); if (why) assert.match(r.out, why); }
});

/** ssh, run on this machine: the last argument is the command, in the home of the server. */
const SSH = root => `#!/bin/bash\necho "$*" >> "${root}/ssh.log"\nfor last; do :; done\ncd "${root}/server" || exit 255\nexec env -i HOME="${root}/server" PATH="$PATH" bash -c "$last"\n`;
const server = p => { fs.mkdirSync(path.join(p.root, 'server')); p.tool('ssh', SSH(p.root)); return { TRAIN_WHERE: 'server', MT_SSH_HOST: 'ml@gpu.example.org', MT_SSH_KEY: '-----KEY', MT_SSH_KNOWN: 'gpu.example.org ssh-ed25519 AAAA' }; };

test('on a server: the project goes, the training outlives the job, the model comes back', { skip }, t => {
  const p = project(t), env = server(p), there = () => fs.readdirSync(path.join(p.root, 'server', 'corral-training'));
  let r = p.run({ ...env, TRAIN_PUBLISH: 'public' });
  assert.equal(r.code, 0, r.out); assert.match(r.out, /learning volte-1\.0 for ever at server/); assert.doesNotMatch(r.out, /LEAK/); assert.ok(p.made('runs/volte-1.0/model.bin')); assert.equal(p.published(), 'published volte-1.0 public 4'); assert.deepEqual(there(), [], 'nothing is left on the server');
  assert.match(fs.readFileSync(path.join(p.root, 'ssh.log'), 'utf8'), /StrictHostKeyChecking=yes/); assert.doesNotMatch(fs.readFileSync(path.join(p.root, 'ssh.log'), 'utf8'), /hf_x|-----KEY/);
  // the job ends before the training: said, nothing published; started again, it takes it up and brings the model back
  fs.rmSync(path.join(p.dir, 'runs'), { recursive: true }); fs.rmSync(path.join(p.root, 'published')); fs.writeFileSync(path.join(p.dir, 'train.sh'), 'sleep 3\n' + fs.readFileSync(path.join(p.dir, 'train.sh'), 'utf8')); execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'two'], { cwd: p.dir });
  r = p.run({ ...env, TRAIN_PUBLISH: 'public', MT_HOURS: '0' }); assert.equal(r.code, 0, r.out); assert.match(r.out, /goes on, on the server/); assert.equal(p.published(), ''); assert.equal(there().length, 1); assert.ok(!fs.existsSync(path.join(p.root, 'server', 'corral-training', there()[0], 'project', 'secret.txt')), 'only the committed files');
  r = p.run({ ...env, TRAIN_PUBLISH: 'public' }); assert.equal(r.code, 0, r.out); assert.match(r.out, /already there/); assert.equal(p.published(), 'published volte-1.0 public 4');
  r = p.run({ ...env, TRAIN_MODEL: 'broken' }); assert.notEqual(r.code, 0); assert.match(r.out, /failed on the server \(code 1\), its folder is kept/);
  for (const [k, why] of [['MT_SSH_KNOWN', /TRAIN_SSH_KNOWN_HOSTS/], ['MT_SSH_KEY', /TRAIN_SSH_KEY/]]) assert.match(p.run({ ...env, [k]: '' }).out, why);
  assert.equal(p.run({ ...env, MT_SSH_KEY: Buffer.from('-----KEY').toString('base64') }).code, 0, 'in base64 too'); assert.match(p.run({ ...env, MT_SSH_KEY: '%%' }).out, /neither a private key/);
  assert.match(p.run({ ...env, MT_SSH_HOST: 'ml@x -oProxyCommand=evil' }).out, /user@machine/);
});

test('an archive that leaves its folder is refused', { skip }, t => {
  const p = project(t), env = server(p); fs.writeFileSync(path.join(p.dir, 'train.sh'), 'mkdir -p runs; echo x > ../evil; tar -czf ../output.tar.gz -P ../evil; exit 0\n'); execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'evil'], { cwd: p.dir });
  // the archive is made after the training: its command is replaced on the way
  p.tool('ssh', SSH(p.root).replace('exec env', 'case "$last" in cat*output*) mkdir -p "$TMPDIR/e/d"; echo x > "$TMPDIR/e/evil"; cd "$TMPDIR/e/d"; exec tar -czP ../evil;; esac\nexec env'));
  const r = p.run(env); assert.notEqual(r.code, 0); assert.match(r.out, /leaves the project/);
});

test('on Colab and on Kaggle: the words of their own programs, no secret of the project, the machine given back', { skip }, t => {
  const p = project(t); fs.mkdirSync(path.join(p.root, 'content'));
  p.tool('colab', `#!/bin/bash\necho "$*" >> "${p.root}/colab.log"\n[ "$1 $2" = "--auth adc" ] || exit 2\n[ -s "$GOOGLE_APPLICATION_CREDENTIALS" ] || exit 3\nshift 4; c="$1"; shift\nm() { echo "\${1/#\\/content/${p.root}/content}"; }\ncase "$c" in\n new|stop) ;;\n upload) cp "$3" "$(m "$4")" ;;\n exec) sed "s#/content#${p.root}/content#g" "$4" > "${p.root}/x.py"; env -u HF_TOKEN -u MT_HF python3 "${p.root}/x.py" ;;\n download) cp "$(m "$3")" "$4" ;;\nesac\n`);
  let r = p.run({ TRAIN_WHERE: 'colab', MT_COLAB: '{"type":"authorized_user"}', TRAIN_PUBLISH: 'private' });
  assert.equal(r.code, 0, r.out); assert.match(r.out, /at colab/); assert.ok(p.made('runs/volte-1.0/model.bin')); assert.equal(p.published(), 'published volte-1.0 private 4');
  const log = fs.readFileSync(path.join(p.root, 'colab.log'), 'utf8'); assert.match(log, /new -s corral --gpu T4/); assert.match(log.trim().split('\n').at(-1), /stop -s corral$/); assert.doesNotMatch(log, /hf_x|authorized_user/);
  r = p.run({ TRAIN_WHERE: 'colab', MT_COLAB: '{"type":"authorized_user"}', TRAIN_MODEL: 'broken' }); assert.notEqual(r.code, 0); assert.match(r.out, /failed on Colab/); assert.match(fs.readFileSync(path.join(p.root, 'colab.log'), 'utf8').trim().split('\n').at(-1), /stop/, 'given back after a failure too');
  assert.match(p.run({ TRAIN_WHERE: 'colab' }).out, /connect Colab once/);

  p.tool('kaggle', `#!/bin/bash\necho "$*" >> "${p.root}/kaggle.log"\n[ -n "$KAGGLE_API_TOKEN" ] || exit 3\nk="${p.root}/k"; mkdir -p "$k/working"\ncase "$2" in\n push) cp "$4"/* "$k/"; echo "Kernel version 1 successfully pushed" ;;\n status) if [ ! -f "$k/ran" ]; then touch "$k/ran"; echo 'has status "KernelWorkerStatus.RUNNING"'; else sed "s#/kaggle/working#$k/working#g; s#/tmp/job#$k/job#g" "$k/train.py" > "$k/t.py"; if env -u HF_TOKEN -u MT_HF python3 "$k/t.py" > "$k/run.log" 2>&1; then echo 'has status "KernelWorkerStatus.COMPLETE"'; else echo 'has status "KernelWorkerStatus.ERROR"'; fi; fi ;;\n output) mkdir -p "$5"; case "$*" in *pattern*) cp "$k/run.log" "$5/" ;; *) cp "$k/working/output.tar.gz" "$5/" ;; esac ;;\nesac\n`);
  const env = { TRAIN_WHERE: 'kaggle', MT_KAGGLE_USER: 'ana', MT_KAGGLE: 'KGAT_x' }; fs.rmSync(path.join(p.dir, 'runs'), { recursive: true });
  r = p.run(env); assert.equal(r.code, 0, r.out); assert.ok(p.made('runs/volte-1.0/model.bin')); const meta = JSON.parse(fs.readFileSync(path.join(p.root, 'k', 'kernel-metadata.json'), 'utf8')); assert.equal(meta.id, 'ana/corral-volte-1-0'); assert.equal(meta.title, 'corral-volte-1-0'); assert.equal(meta.is_private, 'true'); assert.doesNotMatch(fs.readFileSync(path.join(p.root, 'kaggle.log'), 'utf8'), /KGAT_x|hf_x/);
  r = p.run({ ...env, TRAIN_MODEL: 'broken' }); assert.notEqual(r.code, 0); assert.match(r.out, /learning broken/); assert.match(r.out, /failed on Kaggle/);
});

test('the pipeline: a job of its own, started with the name of a model, that a second run does not stop', async () => {
  const m = await import('../services/pipeline-model.mjs'), c = await import('../services/ci-contract.mjs'), l = await import('../services/ci-lib.mjs');
  const text = train => 'version: 3\nkind: python\ntracks:\n  main:\n    steps:\n      install: { run: pip install -e . }\n      test: { run: pytest }\n      deliver: { skip: nothing }\n' + (train ? '      train:\n        use: ci/lib/model-train\n        with:\n          run: go "$TRAIN_MODEL"\n          hours: 48\n' : '') + '  second:\n    steps:\n      test: { run: "true" }\n      deliver: { skip: nothing }\n';
  const without = m.renderPipeline('python', c.parseContract(text(false))), gh = m.renderPipeline('python', c.parseContract(text(true)));
  assert.doesNotMatch(without, /train/i, 'a repository without a model keeps the pipeline it had');
  const job = gh.slice(gh.indexOf('\n  train:'), gh.indexOf('\n  summary:')); assert.match(job, /needs: \[integrity, verify-main, verify-second\]/); assert.match(job, /if: github\.event_name == 'workflow_dispatch' && inputs\.train != ''/); assert.match(job, /timeout-minutes: 2880/); assert.match(job, /CORRAL_TRAIN_RUNS_ON \|\| vars\.CORRAL_RUNS_ON/); assert.match(job, /setup-python/); assert.equal(gh.split('uses: ./ci/lib/model-train').length, 2, 'once, whatever the tracks');
  assert.match(gh, /cancel-in-progress: \$\{\{ !startsWith\(github\.ref, 'refs\/tags\/'\) && !inputs\.train \}\}/); assert.match(gh, /-train-\{0\}/); assert.match(gh, /options: \["runner", "server", "colab", "kaggle"\]/);
  const gt = m.renderGiteaPipeline('forgejo')('python', c.parseContract(text(true))); assert.match(gt, /CORRAL_TRAIN_RUNS_ON \|\| vars\.CORRAL_RUNS_ON \|\| '"docker"'/);
  const gl = m.renderGitlabPipeline('python', c.parseContract(text(true))); assert.match(gl, /\ntrain:\n[\s\S]*needs: \[verify-main, verify-second\][\s\S]*timeout: 48 hours[\s\S]*TRAIN_MODEL: \$train/);
  for (const id of ['model-train', 'hf-publish']) for (const forge of ['github', 'gitlab', 'gitea', 'forgejo']) assert.doesNotMatch(l.renderLib(id, forge), /#@include/);
  assert.throws(() => c.parseContract(text(true).replace('      test: { run: "true" }', '      train: { use: ci/lib/model-train }')), /train steps run once/);
});
