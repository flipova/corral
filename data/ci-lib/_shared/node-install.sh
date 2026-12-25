# npm ci; a lock file behind package.json is brought in step for this run only (npm ci refuses it), with a warning
fresh() {
  local out; out=$(mktemp)
  if npm ci --no-audit --no-fund 2>&1 | tee "$out"; then return 0; fi
  if [ "$NI_SYNC_LOCK" != "true" ] || ! grep -qE 'EUSAGE|can only install packages when' "$out"; then return 1; fi
  npm install --no-audit --no-fund || return 1
  stale
}
stale() {
  say_warning "package-lock.json was out of step with package.json: the runner synced it for this run only. Run npm install locally and commit package-lock.json."
  git diff --stat -- package-lock.json 2>/dev/null || true
}
# what the author wrote: the last commit message, or the title of the pull request (its checkout is a merge commit)
said() { { git log -1 --format=%B 2>/dev/null; node -e "try{console.log(require(process.env.GITHUB_EVENT_PATH).pull_request.title)}catch{}"; } | grep -qiE "$1"; }
# the scripts of the project itself: npm runs them at each install, so an environment put back runs them too
own_scripts() {
  if node -e "process.exit(require('./package.json').scripts?.install?0:1)"; then npm run install || return 1
  else npm run preinstall --if-present && npm run postinstall --if-present || return 1; fi
  npm run prepare --if-present
}
kept() { if [ -n "${CORRAL_ENV_STORE:-}" ] && [ -f "${CORRAL_ENV_TOOL:-}" ]; then node "$CORRAL_ENV_TOOL" "$@"; else echo none; fi; }
install() {
  local found before after
  # [fresh install] in the commit message or the title: nothing is put back; a tag only takes the very same installation
  if said '\[fresh[ -]install\]'; then found=none; echo "fresh install asked by the commit message"
  elif [ "${GITHUB_REF_TYPE:-}" = "tag" ] || [ -n "${CI_COMMIT_TAG:-}" ]; then found=$(kept restore --exact)
  else found=$(kept restore); fi
  if [ "$found" = "exact" ]; then own_scripts; return; fi
  if [ "$found" = "near" ]; then
    before=$(sha256sum package-lock.json 2>/dev/null | cut -d' ' -f1 || true)
    if npm install --no-audit --no-fund --prefer-offline; then
      after=$(sha256sum package-lock.json 2>/dev/null | cut -d' ' -f1 || true)
      if [ "$before" != "$after" ]; then stale; if [ "$NI_SYNC_LOCK" != "true" ]; then return 1; fi; fi
      kept save >/dev/null; return 0
    fi
    echo "the kept environment could not be updated: installed again from nothing"
    find . -name node_modules -type d -prune -exec rm -rf {} +
  fi
  if [ -f package-lock.json ] || [ -f npm-shrinkwrap.json ]; then fresh; else npm install --no-audit --no-fund; fi || return 1
  kept save >/dev/null
}
log=$(mktemp)
if ( set -e; install ) 2>&1 | tee "$log"; then exit 0; fi
# the registry refused (no token, no right, package not published yet): the git URLs of corral.gitFallback
if [ -n "$NI_SCOPE" ] && [ "$NI_FALLBACK" = "true" ] && grep -qE 'npm\.pkg\.github\.com|E401|E403|E404|ETARGET|notarget' "$log"; then
  n=$(node -e "const p=require('./package.json');const f=(p.corral&&p.corral.gitFallback)||{};let n=0;for(const k of ['dependencies','devDependencies','peerDependencies','optionalDependencies'])for(const d of Object.keys(p[k]||{}))if(f[d]){p[k][d]=f[d];n++}require('fs').writeFileSync('package.json',JSON.stringify(p,null,2)+'\n');console.log(n)")
  if [ "$n" = "0" ]; then echo "::error::GitHub Packages refused and package.json has no corral.gitFallback: run corral deps registry to write it, or give packages-token read:packages"; exit 1; fi
  say_warning "GitHub Packages refused $NI_SCOPE: $n dependencies installed from git (corral.gitFallback). Give packages-token read:packages, or let each package grant this repository read access."
  rm -f package-lock.json
  # the same git commits as last time: the environment is put back instead of cloning and packing each repository again
  heads=$(node -e "const f=require('./package.json').corral.gitFallback;console.log(Object.values(f).join('\n'))" | while IFS= read -r u; do r="${u#git+}"; b="${r##*#}"; [ "$b" = "$r" ] && b=HEAD; printf '%s %s\n' "$u" "$(git ls-remote "${r%%#*}" "$b" 2>/dev/null | cut -f1 | head -n1)"; done)
  id="git $heads $(git rev-parse HEAD:./package.json 2>/dev/null || sha256sum package.json) $(git rev-parse HEAD:./package-lock.json 2>/dev/null || true)"
  if ! printf '%s\n' "$heads" | grep -qE ' $' && [ "$(kept restore-as "$id")" = "exact" ]; then ( set -e; own_scripts ); exit 0; fi
  find . -name node_modules -type d -prune -exec rm -rf {} +
  npm install --no-audit --no-fund
  if ! printf '%s\n' "$heads" | grep -qE ' $'; then kept save-as "$id" >/dev/null; fi
  exit 0
fi
exit 1
