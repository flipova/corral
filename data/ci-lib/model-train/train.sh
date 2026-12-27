set -euo pipefail
# where the training runs is chosen when it is started (TRAIN_WHERE, given by the pipeline), the input is the default
# GitLab leaves the name of a variable nobody gave
for v in TRAIN_WHERE TRAIN_MODEL TRAIN_MINUTES TRAIN_PUBLISH; do case "${!v:-}" in '$'*) printf -v "$v" '' ;; esac; done
where="${TRAIN_WHERE:-$MT_WHERE}"; model="${TRAIN_MODEL:-$MT_MODEL}"; minutes="${TRAIN_MINUTES:-$MT_MINUTES}"; keep="${TRAIN_PUBLISH:-no}"
say() { echo "[$where] $*"; }
stop() { echo "::error title=model-train::$*"; exit 1; }
[[ "$model" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$ ]] || stop "the name of the model: letters, digits, . _ - (given: ${model:-none})"
[[ -z "$minutes" || "$minutes" =~ ^[0-9]{1,5}$ ]] || stop "minutes: a whole number"
[ -n "$MT_RUN" ] || stop "with: { run: <the command that trains> } is missing in ci/ci.yml"
root="$PWD"; work="$(mktemp -d)"; closing=':'
trap 'rc=$?; eval "$closing" || true; rm -rf "$work"; exit $rc' EXIT
started=$SECONDS; last=$(( MT_HOURS * 3600 - 1200 )) # twenty minutes left to bring the model back and publish it
short="$(git rev-parse --short=12 HEAD)"; name="$(basename "${GITHUB_REPOSITORY:-${CI_PROJECT_PATH:-$root}}")-$model-$short"

# what leaves for another machine: the committed files, and the two commands. No secret: they stay on this runner
pack() {
  mkdir -p "$work/job/project"
  git archive --format=tar HEAD | tar -x -C "$work/job/project"
  {
    echo '#!/usr/bin/env bash'
    echo 'set -eo pipefail'
    echo 'cd "$(dirname "$0")/project"'
    printf 'export TRAIN_MODEL=%q TRAIN_MINUTES=%q TRAIN_WHERE=%q TRAIN_PUBLISH=no\n' "$model" "$minutes" "$where"
    if [ "$1" = venv ]; then
      echo '[ -d ../venv ] || python3 -m venv --system-site-packages ../venv'
      echo '. ../venv/bin/activate'
    fi
    printf '%s\n' "$MT_SETUP" "$MT_RUN"
    printf 'tar -czf ../output.tar.gz -- %q\n' "$MT_OUTPUT"
  } > "$work/job/job.sh"
  tar -czf "$work/job.tar.gz" -C "$work/job" .
  say "$(du -h "$work/job.tar.gz" | cut -f1) to send: the files of the commit ${short:0:7}"
}
# the archive comes from a machine that ran our own code, but nothing in it may land outside the folder of the result
unpack() {
  tar -tzf "$1" > "$work/list" || stop "what came back is not a complete archive"
  if grep -qE '(^/|(^|/)\.\.(/|$))' "$work/list"; then stop "a path of the archive leaves the project"; fi
  tar -xzf "$1" -C "$root" --no-same-owner
  say "back: $(grep -vc '/$' "$work/list") file(s) in $MT_OUTPUT"
}

on_runner() {
  say "training on this runner: $(command -v nvidia-smi >/dev/null && nvidia-smi --query-gpu=name --format=csv,noheader | head -1 || echo 'no graphics card')"
  export TRAIN_MODEL="$model" TRAIN_MINUTES="$minutes" TRAIN_WHERE=runner TRAIN_PUBLISH=no
  bash -eo pipefail -c "$MT_SETUP"
  bash -eo pipefail -c "$MT_RUN"
}

on_server() {
  [ -n "$MT_SSH_HOST" ] && [ -n "$MT_SSH_KEY" ] || stop "TRAIN_SSH_HOST (user@machine) and TRAIN_SSH_KEY are missing: vault, then Publish (docs: Models)"
  [[ "$MT_SSH_HOST" =~ ^[A-Za-z0-9_.-]+@[A-Za-z0-9_.:-]+$ ]] || stop "TRAIN_SSH_HOST: user@machine"
  MT_SSH_PORT="${MT_SSH_PORT:-22}"
  [[ "$MT_SSH_PORT" =~ ^[0-9]+$ ]] || stop "the port of the server: a number"
  [[ "$MT_SSH_FOLDER" =~ ^[A-Za-z0-9_./-]+$ ]] || stop "the folder of the server: letters, digits, . _ - /"
  [ -n "$MT_SSH_KNOWN" ] || stop "TRAIN_SSH_KNOWN_HOSTS is missing: the line that proves the server is yours (ssh-keyscan -p $MT_SSH_PORT <machine>)"
  umask 077
  # as it is, or in base64 on one line (what the plugin Models keeps in the vault: some forges only mask one line)
  case "$MT_SSH_KEY" in -----*) ;; *) MT_SSH_KEY="$(printf '%s' "$MT_SSH_KEY" | base64 -d 2>/dev/null)" || stop "TRAIN_SSH_KEY is neither a private key nor its base64" ;; esac
  printf '%s\n' "$MT_SSH_KEY" | tr -d '\r' > "$work/key"; printf '%s\n' "$MT_SSH_KNOWN" | tr -d '\r' > "$work/known"
  remote() { ssh -T -i "$work/key" -p "$MT_SSH_PORT" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$work/known" -o ServerAliveInterval=30 -o ServerAliveCountMax=6 -o ConnectTimeout=20 "$MT_SSH_HOST" "$@"; }
  dir="$MT_SSH_FOLDER/$name"
  # the training belongs to the server: a runner that stops, or the six hours of a job, do not stop it
  state="$(remote "if [ -f '$dir/exit' ]; then echo finished; elif [ -f '$dir/pid' ] && kill -0 \$(cat '$dir/pid') 2>/dev/null; then echo running; else echo none; fi")" || stop "the server does not answer, or refuses the key"
  if [ "$state" = none ]; then
    pack venv
    remote "rm -rf '$dir' && mkdir -p '$dir' && tar -xz -C '$dir'" < "$work/job.tar.gz"
    # every output closed: ssh would wait for the end of the training otherwise
    remote "cd '$dir' || exit 1; nohup setsid bash -c 'bash job.sh > log 2>&1; echo \$? > exit.part; mv exit.part exit' > /dev/null 2>&1 < /dev/null & echo \$! > pid"
    say "started in $dir"
  else say "already there ($state): taken up again"; fi
  read_from=0
  while :; do
    done_="$(remote "[ -f '$dir/exit' ] && echo yes || true" || echo lost)"
    # the log since the last time; a connection that drops is tried again at the next turn
    if remote "tail -c +$((read_from + 1)) '$dir/log' 2>/dev/null" > "$work/part"; then cat "$work/part"; read_from=$((read_from + $(wc -c < "$work/part"))); fi
    [ "$done_" = yes ] && break
    if [ $((SECONDS - started)) -gt "$last" ]; then
      echo "::warning title=model-train::the training goes on, on the server. Start the same training again to follow it and bring the model back."
      echo "**$model** is still training on the server. Start it again from the same commit to bring it back." >> "$GITHUB_STEP_SUMMARY"
      touch "$work/later"; return 0
    fi
    sleep "${MT_EVERY:-20}"
  done
  code="$(remote "cat '$dir/exit'")"
  if [ "$code" != 0 ]; then remote "rm -f '$dir/exit' '$dir/pid'" || true; stop "the training failed on the server (code $code), its folder is kept: $dir"; fi
  remote "cat '$dir/output.tar.gz'" > "$work/output.tar.gz"; unpack "$work/output.tar.gz"
  remote "rm -rf '$dir'"
}

python_tool() { python3 -m venv "$work/tool" && "$work/tool/bin/pip" install --quiet "$1" || stop "$1 could not be installed"; export PATH="$work/tool/bin:$PATH"; }

on_colab() {
  [ -n "$MT_COLAB" ] || stop "COLAB_CREDENTIALS is missing: connect Colab once (docs: Models)"
  (umask 077; printf '%s' "$MT_COLAB" > "$work/google.json"); export GOOGLE_APPLICATION_CREDENTIALS="$work/google.json"
  python_tool "google-colab-cli==$MT_COLAB_VERSION"
  local c=(colab --auth adc --config "$work/sessions.json")
  "${c[@]}" new -s corral --gpu "$MT_GPU" || stop "Colab gave no $MT_GPU machine: none is free now, or the connection expired (connect Colab again)"
  closing='"$work/tool/bin/colab" --auth adc --config "$work/sessions.json" stop -s corral >/dev/null 2>&1'
  pack system
  "${c[@]}" upload -s corral "$work/job.tar.gz" /content/job.tar.gz
  cat > "$work/colab.py" <<'PY'
import os, pathlib, subprocess
os.makedirs('/content/job', exist_ok=True)
subprocess.run(['tar', '-xzf', '/content/job.tar.gz', '-C', '/content/job'], check=True)
p = subprocess.Popen(['bash', '/content/job/job.sh'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
for line in p.stdout:
    print(line, end='', flush=True)
code = p.wait()
if code == 0:
    # Colab hands files over whole, in memory: in pieces, a large model passes
    subprocess.run('cd /content/job && split -b 40m -d -a 4 output.tar.gz part. && ls part.* | wc -l > parts', shell=True, check=True)
pathlib.Path('/content/code').write_text(str(code))
PY
  "${c[@]}" exec -s corral -f "$work/colab.py" --timeout 0 || say "the connection ended"
  "${c[@]}" download -s corral /content/code "$work/code" || stop "Colab stopped the machine before the end (time limit of the account): fewer minutes, or another place"
  [ "$(cat "$work/code")" = 0 ] || stop "the training failed on Colab (the log is above)"
  "${c[@]}" download -s corral /content/job/parts "$work/parts"
  for ((i = 0; i < $(tr -dc 0-9 < "$work/parts"); i++)); do "${c[@]}" download -s corral "/content/job/$(printf 'part.%04d' "$i")" "$work/piece"; cat "$work/piece" >> "$work/output.tar.gz"; done
  unpack "$work/output.tar.gz"
}

on_kaggle() {
  [ -n "$MT_KAGGLE_USER" ] && [ -n "$MT_KAGGLE" ] || stop "KAGGLE_USERNAME and KAGGLE_API_TOKEN are missing (kaggle.com, Settings, API): vault, then Publish"
  export KAGGLE_API_TOKEN="$MT_KAGGLE"
  python_tool "kaggle==$MT_KAGGLE_VERSION"
  pack system; mkdir "$work/kernel"
  [ "$(wc -c < "$work/job.tar.gz")" -lt 700000 ] || stop "the project is too large for a Kaggle script (700 kB): leave its large files out of git, or train elsewhere"
  slug="corral-$(printf '%s' "$model" | tr 'A-Z._' 'a-z--')"; id="$MT_KAGGLE_USER/$slug"
  MT_SLUG="$slug" MT_ID="$id" MT_JOB="$work/job.tar.gz" MT_TO="$work/kernel" python3 - <<'PY'
import base64, json, os, pathlib
to, job = pathlib.Path(os.environ['MT_TO']), pathlib.Path(os.environ['MT_JOB']).read_bytes()
to.joinpath('train.py').write_text(f'''import base64, os, shutil, subprocess
os.makedirs('/tmp/job', exist_ok=True)
open('/tmp/job.tar.gz', 'wb').write(base64.b64decode("{base64.b64encode(job).decode()}"))
subprocess.run(['tar', '-xzf', '/tmp/job.tar.gz', '-C', '/tmp/job'], check=True)
subprocess.run(['bash', '/tmp/job/job.sh'], check=True)
shutil.move('/tmp/job/output.tar.gz', '/kaggle/working/output.tar.gz')
''')
to.joinpath('kernel-metadata.json').write_text(json.dumps({'id': os.environ['MT_ID'], 'title': os.environ['MT_SLUG'], 'code_file': 'train.py', 'language': 'python', 'kernel_type': 'script', 'is_private': 'true', 'enable_gpu': 'true', 'enable_internet': 'true', 'dataset_sources': [], 'competition_sources': [], 'kernel_sources': [], 'model_sources': []}))
PY
  kaggle kernels push -p "$work/kernel" --accelerator "${MT_KAGGLE_GPU:-NvidiaTeslaT4}" | tee "$work/push"
  if grep -qi 'error' "$work/push"; then stop "Kaggle refused the script (an account with a verified phone number gets the graphics card and the internet)"; fi
  say "https://www.kaggle.com/code/$id"
  while :; do
    sleep "${MT_EVERY:-30}"
    said="$(kaggle kernels status "$id" 2>&1 || true)"
    case "${said,,}" in
      *complete*) break ;;
      *error*|*cancel*) kaggle kernels output "$id" -p "$work/out" -o --file-pattern '.*\.log' >/dev/null 2>&1 || true; cat "$work/out"/*.log 2>/dev/null | tail -c 6000 || true; stop "the training failed on Kaggle: $said" ;;
    esac
    if [ $((SECONDS - started)) -gt "$last" ]; then stop "Kaggle has not finished in the time of this job: https://www.kaggle.com/code/$id"; fi
  done
  kaggle kernels output "$id" -p "$work/out" -o -q
  unpack "$work/out/output.tar.gz"
}

case "$where" in
  runner) on_runner ;; server) on_server ;; colab) on_colab ;; kaggle) on_kaggle ;;
  *) stop "where: runner, server, colab or kaggle (given: $where)" ;;
esac
[ ! -e "$work/later" ] || exit 0
cd "$root"
[ -e "$MT_OUTPUT" ] || stop "$MT_OUTPUT does not exist: the output of the training (with: { output: … })"
if [ -n "$MT_REPORT" ]; then for f in $MT_REPORT; do f="${f//\{model\}/$model}"; [ -f "$f" ] || continue; { echo; case "$f" in *.md) head -c 200000 "$f" ;; *) echo '```'; head -c 60000 "$f"; echo; echo '```' ;; esac; } >> "$GITHUB_STEP_SUMMARY"; done; fi
if [ "$keep" = no ]; then say "not published (publish: no): the model stays on this runner, and goes with it"; exit 0; fi
[ -n "$MT_PUBLISH" ] || stop "with: { publish: <the command that publishes> } is missing in ci/ci.yml"
export TRAIN_MODEL="$model" TRAIN_PUBLISH="$keep" HF_TOKEN="$MT_HF"
[ -n "$HF_TOKEN" ] || stop "HF_TOKEN is missing: the token of Hugging Face (vault, then Publish)"
if [ "$where" != runner ] && [ -n "$MT_PUBLISH_SETUP" ]; then bash -eo pipefail -c "$MT_PUBLISH_SETUP"; fi
bash -eo pipefail -c "$MT_PUBLISH"
