/**
 * The sub-workflows of the registry on the other forges. The GitHub text (action.yml) is the source: what belongs to
 * github.com in it is replaced here, so a change of a sub-workflow reaches every forge.
 *   - Gitea / Forgejo run the composite action itself, with their own registry, tokens and artifacts;
 *   - GitHub Enterprise Server: the registries of the instance;
 *   - GitLab: a hidden job `.lib-<id>`. Written by hand (gitlab.yml) for some, translated from the action for the others.
 */
import { parse } from './yaml-lite.mjs';
import { isGithubCom, wholeUses } from './pipeline-forges.mjs';

/** What needs a service only GitHub has: the sub-workflow that does the same work elsewhere. */
export const INSTEAD = { codeql: 'semgrep', 'dependency-review': 'trivy' };
/** Translated from action.yml (the others of GitLab have their own gitlab.yml). */
export const TRANSLATED = ['actionlint', 'docs-site', 'hf-publish', 'model-train', 'expo-eas-build', 'expo-eas-update', 'expo-web', 'git-auth', 'publish-github-packages', 'supabase-db', 'supabase-deploy'];
export const forgesOf = (meta) => (INSTEAD[meta.id] ? ['github'] : ['github', 'gitlab', 'gitea', 'forgejo']);

/** Replaces, and says when the text to replace is gone: a sub-workflow that changed must not silently stay GitHub's. */
const swap = (id, text, pairs) => pairs.reduce((t, [from, to]) => {
    if (!t.includes(from)) throw new Error(`the sub-workflow “${id}” changed: “${from.slice(0, 60)}” is not in it any more`);
    return t.split(from).join(to);
}, text);
const words = (text) => text
    .replaceAll('GitHub environment', 'environment')
    .replaceAll('corral vault publish github', 'corral vault publish')
    .replaceAll('GitHub release', 'release');

const GITEA = {
    actionlint: [["find .github/workflows -maxdepth 1", "find .forgejo/workflows .gitea/workflows .github/workflows -maxdepth 1"]],
    'docker-push-ghcr': [
        ['to the GitHub Container Registry (ghcr.io)', 'to the container registry of the forge'],
        ['(empty - ghcr.io/ followed by the repository, in lowercase)', '(empty - the host of the forge followed by the repository, in lowercase)'],
        ['image="$DP_IMAGE"\n', 'registry="${GITHUB_SERVER_URL#*://}"; registry="${registry%%/*}"\n        image="$DP_IMAGE"\n'],
        ['image="ghcr.io/${GITHUB_REPOSITORY,,}"', 'image="$registry/${GITHUB_REPOSITORY,,}"'],
        ['docker login ghcr.io', 'docker login "$registry"'],
    ],
    'publish-github-packages': [
        ['to the GitHub Packages npm registry (npm.pkg.github.com)', 'to the npm registry of the forge'],
        ['description: Registry URL\n    default: https://npm.pkg.github.com/', "description: Registry URL (empty - the packages of the owner of the repository on this forge)\n    default: ''"],
        ['registry="${NPM_REGISTRY%/}/"', 'registry="${NPM_REGISTRY:-$GITHUB_SERVER_URL/api/packages/${GITHUB_REPOSITORY%%/*}/npm}"; registry="${registry%/}/"'],
    ],
    'node-install': [
        ['{ echo "$NI_SCOPE:registry=https://npm.pkg.github.com"; echo "//npm.pkg.github.com/:_authToken=$NI_TOKEN"; } >> "$rc"', 'reg="$GITHUB_SERVER_URL/api/packages/${NI_SCOPE#@}/npm/"\n          { echo "$NI_SCOPE:registry=$reg"; echo "//${reg#*://}:_authToken=$NI_TOKEN"; } >> "$rc"'],
        ['npm\\.pkg\\.github\\.com|E401', '/api/packages/|E401'],
        ['# a project .npmrc with //npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN} (what GitHub documents) wins', '# a project .npmrc with :_authToken=${NODE_AUTH_TOKEN} wins'],
        ['GitHub Packages', 'the package registry'],
    ],
    'git-auth': [
        ['description: Git host\n    default: github.com', "description: Git host (empty - this forge)\n    default: ''"],
        ['host="$GIT_AUTH_HOST"', 'host="${GIT_AUTH_HOST:-${GITHUB_SERVER_URL#*://}}"'],
        ['${GIT_AUTH_API:-https://api.github.com}', '${GIT_AUTH_API:-$GITHUB_SERVER_URL/api/v1}'],
        ['Create a fine-grained token with Contents: read on those repositories', 'Create a token that can read those repositories'],
        ['Give it Contents: read on that repository (fine-grained token) or the repo scope (classic token)', 'Give it read access to that repository'],
        ['this token lacks Contents: read, it', 'this token cannot read the code, it'],
        ['GitHub does not accept', 'the forge does not accept'],
        ['GitHub refuses it', 'the forge refuses it'],
        ['the organization may require an owner to approve fine-grained tokens, or the token lacks a permission', 'the token lacks a permission'],
        ['it is not in the token\'s repository list, or the organization has not approved the token yet', 'its owner has no access to it'],
        ['api.github.com did not', 'the API of the forge did not'],
        ['kind="unrecognized format (is it the right secret?)"', 'kind="token"'],
    ],
    'npm-publish': [
        ['with provenance (trusted publishing, no token)', 'with the secret NPM_TOKEN (npm only trusts github.com and gitlab.com without a token)'],
        ['inputs:\n', "inputs:\n  token:\n    description: 'npmjs token (default the secret NPM_TOKEN, given by the pipeline)'\n    default: ''\n"],
        ['(public, provenance)', '(public)'],
        ['NPM_DIST_TAG: ${{ inputs.tag }}\n', 'NPM_DIST_TAG: ${{ inputs.tag }}\n        NPM_GIVEN: ${{ inputs.token }}\n'],
        ['npm publish --provenance --access', 'token="${NPM_GIVEN:-${NPM_TOKEN:-}}"\n        [ -n "$token" ] || { echo "::error::the secret NPM_TOKEN is missing: an npmjs automation token (corral vault set NPM_TOKEN, then Publish)"; exit 1; }\n        echo "::add-mask::$token"\n        rc="$RUNNER_TEMP/npmrc-publish"; echo "//registry.npmjs.org/:_authToken=$token" > "$rc"\n        npm publish --userconfig "$rc" --access'],
    ],
    sbom: [
        ['        artifact-name: sbom', "        output-file: sbom.json\n        upload-artifact: false\n        upload-release-assets: false\n    - name: Keep the inventory\n      uses: actions/upload-artifact@v7\n      with:\n        name: sbom\n        path: sbom.json"],
    ],
    'docs-site': [
        ['publishes it to GitHub Pages after the delivery', 'publishes it on the pages branch after the delivery'],
        ['uses: actions/upload-pages-artifact@fc324d3547104276b827a68afc52ff2a11cc49c9 # v5.0.0\n      with:\n', 'uses: actions/upload-artifact@v7\n      with:\n        name: corral-docs\n'],
    ],
    'pypi-publish': [
        ['with trusted publishing (no token)', 'with the secret PYPI_TOKEN (PyPI only trusts github.com and gitlab.com without a token)'],
        ['inputs:\n', "inputs:\n  token:\n    description: 'PyPI token (default the secret PYPI_TOKEN, given by the pipeline)'\n    default: ''\n"],
    ],
};
const PYPI = `    - name: Publish to PyPI
      shell: bash
      working-directory: \${{ inputs.working-directory }}
      env:
        PP_URL: \${{ inputs.repository-url }}
        PP_GIVEN: \${{ inputs.token }}
        TWINE_USERNAME: __token__
      run: |
        set -euo pipefail
        export TWINE_PASSWORD="\${PP_GIVEN:-\${PYPI_TOKEN:-}}"
        [ -n "$TWINE_PASSWORD" ] || { echo "::error::the secret PYPI_TOKEN is missing (corral vault set PYPI_TOKEN, then Publish)"; exit 1; }
        python -m pip install --upgrade twine
        python -m twine upload --non-interactive --skip-existing --repository-url "\${PP_URL:-https://upload.pypi.org/legacy/}" dist/*
`;
export function giteaLib(id, text) {
    let t = swap(id, text, GITEA[id] ?? []);
    if (id === 'pypi-publish') t = t.slice(0, t.indexOf('    - name: Publish to PyPI')) + PYPI;
    return wholeUses(words(t));
}
/** github.com: byte for byte. An Enterprise Server: its own registries. */
export const githubLib = (text, host) => (isGithubCom(host) ? text : text
    .replaceAll('npm.pkg.github.com', `npm.${host}`).replaceAll('npm\\.pkg\\.github\\.com', `npm.${host}`.replaceAll('.', '\\.'))
    .replaceAll('ghcr.io', `containers.${host}`).replaceAll('https://api.github.com', `https://${host}/api/v3`)
    .replace('description: Git host\n    default: github.com', `description: Git host\n    default: ${host}`));

// --- GitLab: a composite action as a hidden job ----------------------------------------------------------------------------------
const GITLAB = {
    'publish-github-packages': [
        ['registry="${NPM_REGISTRY%/}/"', 'registry="${NPM_REGISTRY:-$CI_API_V4_URL/projects/$CI_PROJECT_ID/packages/npm}"; registry="${registry%/}/"'],
        ['default: https://npm.pkg.github.com/', "default: ''"],
        // the registry of GitLab keeps the visibility of the project, and refuses the option
        ['npm publish --access "$NPM_ACCESS" --tag', 'npm publish --tag'],
    ],
    'git-auth': [
        ['host="$GIT_AUTH_HOST"', 'host="${GIT_AUTH_HOST:-$CI_SERVER_HOST}"'],
        ['default: github.com', "default: ''"],
        ['https://x-access-token:', 'https://oauth2:'],
        ['[^/]+\\/([^/]+\\/[^/#]+?)(?:\\.git)?(?:#.*)?$', '[^/]+\\/([^#]+?)(?:\\.git)?(?:#.*)?$'],
        ['"${GIT_AUTH_API:-https://api.github.com}/repos/${r}/contents/"', '"$CI_API_V4_URL/projects/$(printf \'%s\' "$r" | sed \'s|/|%2F|g\')/repository/tree"'],
        ['"${GIT_AUTH_API:-https://api.github.com}/repos/${r}"', '"$CI_API_V4_URL/projects/$(printf \'%s\' "$r" | sed \'s|/|%2F|g\')"'],
        ['Create a fine-grained token with Contents: read on those repositories', 'Create a project or group access token with read_repository on those projects'],
        ['Give it Contents: read on that repository (fine-grained token) or the repo scope (classic token)', 'Give it read_repository (and read_api) on that project'],
        ['GitHub does not accept', 'GitLab does not accept'],
        ['GitHub refuses it', 'GitLab refuses it'],
        ['the organization may require an owner to approve fine-grained tokens, or the token lacks a permission', 'the token lacks a scope'],
        ['it is not in the token\'s repository list, or the organization has not approved the token yet', 'its project or group is another one'],
        ['api.github.com did not', 'the API of GitLab did not'],
        ['this token lacks Contents: read, it', 'this token lacks read_repository, it'],
    ],
};
const IMAGES = { 'docs-site': 'node:22-bookworm', 'hf-publish': 'python:3.12-bookworm', 'model-train': 'python:3.12-bookworm', 'expo-eas-build': 'node:22-bookworm', 'expo-eas-update': 'node:22-bookworm', 'expo-web': 'node:22-bookworm', 'supabase-db': 'node:22-bookworm', 'supabase-deploy': 'node:22-bookworm', 'publish-github-packages': 'node:22-bookworm' };
const shell = (v) => `'${String(v).replaceAll("'", `'\\''`)}'`;
const inputName = (k) => `INPUT_${k.toUpperCase().replace(/-/g, '_')}`;
/** The value of a key of the action as a shell word: text, ${{ inputs.x }}, ${{ github.token }}. */
const word = (v) => `"${String(v).replace(/(["\\`$])(?!\{\{)/g, '\\$1').replace(/\$\{\{\s*(.*?)\s*\}\}/g, (all, e) => {
    const m = /^inputs\.([\w-]+)$/.exec(e);
    if (m) return `$${inputName(m[1])}`;
    if (e === 'github.token') return '$CI_JOB_TOKEN';
    throw new Error(`${all} has no GitLab equivalent`);
})}"`;
/** `if:` of a step as a shell test; null for a step that only makes sense on the machines of GitHub. */
function test(cond) {
    if (!cond) return '';
    if (/runner\.environment|steps\./.test(cond)) return null;
    return cond.split('&&').map((c) => {
        const m = /^\s*inputs\.([\w-]+) (==|!=) '([^']*)'\s*$/.exec(c);
        if (!m) throw new Error(`the condition “${c}” has no GitLab equivalent`);
        return `[ "$${inputName(m[1])}" ${m[2] === '==' ? '=' : '!='} ${shell(m[3])} ]`;
    }).join(' && ');
}
/** The commands of the workflow log become plain lines; a masked value has no equivalent (GitLab masks its variables itself). */
const plain = (run) => run.replace(/^.*::add-mask::.*$/gm, ':')
    .replace(/::(error|warning|notice)(?: [^:'"]*(?:"\$[^:]*)?)?::/g, (_, l) => ({ error: 'ERROR: ', warning: 'WARNING: ', notice: 'NOTE: ' })[l]);
export function gitlabLib(id, text) {
    if (id === 'actionlint')
        return '.lib-actionlint:\n  script:\n    - echo "GitLab reads and checks .gitlab-ci.yml before any job runs - an invalid file never starts a pipeline"\n';
    const action = parse(words(swap(id, text, GITLAB[id] ?? [])));
    const out = ['# translated from the GitHub sub-workflow of the same name: each step runs in its own bash, as it does there'];
    for (const [k, i] of Object.entries(action.inputs ?? {})) {
        const v = inputName(k);
        const d = i.default === undefined ? '' : String(i.default);
        out.push(`${v}="\${${v}-${d.includes('${{') ? word(d).slice(1, -1) : d.replace(/(["\\`$}])/g, '\\$1')}}"`);
    }
    out.push('corral_lib=$(mktemp -d); corral_rc=0; export CORRAL_ROOT="$PWD" RUNNER_TEMP="${RUNNER_TEMP:-$corral_lib}" GITHUB_ENV="$corral_lib/env" GITHUB_OUTPUT="$corral_lib/output" GITHUB_STEP_SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"', ': > "$GITHUB_ENV"');
    let n = 0;
    for (const s of action.runs.steps) {
        const always = s.if === 'always()';
        if (s.uses || (!always && test(s.if) === null)) {
            if (!s.if && id !== 'docs-site') throw new Error(`the step “${s.name}” of ${id} has no GitLab equivalent`);
            if (id !== 'docs-site' || !/upload/.test(s.uses)) continue;
        }
        const env = Object.entries(s.env ?? {}).map(([k, v]) => `${k}=${word(v)}`);
        const where = s['working-directory'] ? `cd ${word(s['working-directory'])} && ` : '';
        const mark = `CORRAL_STEP_${++n}`;
        const run = s.uses ? 'rm -rf "$CORRAL_ROOT/public" && cp -R . "$CORRAL_ROOT/public"' : plain(s.run);
        const cond = always || s.uses ? '' : test(s.if);
        out.push(`# ${s.name}`, `cat > "$corral_lib/${n}.sh" <<'${mark}'`, ...run.replace(/\n+$/, '').split('\n'), mark);
        const go = `(${s.uses ? `cd "$${inputName('directory')}/$${inputName('output')}"` : where.replace(/ && $/, '') || ':'} && ${env.length ? `export ${env.join(' ')} && ` : ''}bash "$corral_lib/${n}.sh") || corral_rc=$?`;
        const guard = [always ? '' : '[ "$corral_rc" -eq 0 ]', cond].filter(Boolean).join(' && ');
        out.push(guard ? `if ${guard}; then ${go}; fi` : go, 'while IFS= read -r corral_l; do export "${corral_l?}"; done < "$GITHUB_ENV"');
    }
    out.push('if [ "$corral_rc" -ne 0 ]; then exit "$corral_rc"; fi');
    return [`.lib-${id}:`, ...(IMAGES[id] ? [`  image: ${IMAGES[id]}`] : []), '  script:', '    - |', ...out.map((l) => (l ? `      ${l}` : '')), ''].join('\n');
}
