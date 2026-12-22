/**
 * Ecosystem layer: what Corral knows about a language/toolchain, so no command assumes Node.
 *
 * An ecosystem is plain data: how to detect it (marker files), how to read its manifest (name, version,
 * license), the commands for each task (install, lint, format, typecheck, test, build, audit, outdated), the
 * CI setup steps, the files holding the version, and the package-URL type used by SBOMs.
 *
 * A repository can override anything with a `commands` block in corral.product.json:
 *   "commands": { "test": "make check", "build": "make dist" }
 * Declared commands always win over detection, that is also how an unknown stack (Zig, Nim, Elixir…) is supported.
 * Extra ecosystems can be added without touching Corral: see `registerEcosystem` and `corral.ecosystems.json`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
export const TASKS = ['install', 'lint', 'format', 'fix', 'typecheck', 'test', 'build', 'audit', 'outdated'];
const read = (dir, f) => {
    try {
        return readFileSync(join(dir, f), 'utf8');
    }
    catch {
        return null;
    }
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (dir, f) => {
    try {
        return JSON.parse(read(dir, f) ?? '');
    }
    catch {
        return null;
    }
};
const list = (dir) => {
    try {
        return readdirSync(dir);
    }
    catch {
        return [];
    }
};
/** A deliberately small TOML reader: [tables], key = "string" | number | bool | [array of strings]. Enough for manifests. */
export function parseToml(text) {
    const out = {};
    let cur = out;
    for (const raw of (text ?? '').split(/\r?\n/)) {
        const line = raw.replace(/\s+#.*$/, '').trim();
        if (!line || line.startsWith('#'))
            continue;
        const t = line.match(/^\[\[?([^\]]+)\]\]?$/);
        if (t) {
            cur = out;
            for (const k of t[1].split('.').map((s) => s.trim().replace(/^["']|["']$/g, '')))
                cur = cur[k] ??= {};
            continue;
        }
        const kv = line.match(/^([\w.-]+|"[^"]+")\s*=\s*(.+)$/);
        if (!kv)
            continue;
        const key = kv[1].replace(/^"|"$/g, '');
        const v = kv[2].trim();
        let val;
        if (/^["']/.test(v))
            val = v.replace(/^(["'])(.*)\1.*$/, '$2');
        else if (v === 'true' || v === 'false')
            val = v === 'true';
        else if (/^-?\d+(\.\d+)?$/.test(v))
            val = Number(v);
        else if (v.startsWith('['))
            val = [...v.matchAll(/["']([^"']*)["']/g)].map((m) => m[1]);
        else
            val = v;
        cur[key] = val;
    }
    return out;
}
/** The first value of an XML tag outside of the blocks that hold other artifacts' coordinates (pom.xml, csproj). */
export const xmlTag = (xml, tag, drop = ['parent', 'dependencies', 'dependencyManagement', 'build', 'profiles', 'plugins', 'reporting']) => {
    let s = xml ?? '';
    for (const d of drop)
        s = s.replace(new RegExp(`<${d}[\\s>][\\s\\S]*?</${d}>`, 'g'), '');
    return s.match(new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`))?.[1] ?? null;
};
const setToml = (re) => (content, v) => content.replace(re, `$1"${v}"`);
// --- the CI setup steps (YAML, indented for a job) ------------------------------------
const CHECKOUT = '      - uses: actions/checkout@v6';
const step = (uses, withs = {}) => `      - uses: ${uses}${Object.keys(withs).length ? `\n        with:\n${Object.entries(withs).map(([k, v]) => `          ${k}: ${v}`).join('\n')}` : ''}`;
const setup = (uses, withs) => `${CHECKOUT}\n${step(uses, withs)}`;
// --- the ecosystems ------------------------------------------------------------------------------
const has = (root, ...names) => names.some((n) => root.has(n));
const anyFile = (root, re) => [...root].some((f) => re.test(f));
export const ECOSYSTEMS = {
    node: {
        label: 'Node.js / TypeScript',
        detect: (root) => has(root, 'package.json'),
        meta: (dir) => {
            const p = json(dir, 'package.json') ?? {};
            return { name: p.name, version: p.version, license: p.license, description: p.description, private: !!p.private };
        },
        purl: 'npm',
        deliverable: 'npm',
        versionFiles: [{ file: 'package.json', json: true }],
        setup: (v = {}) => setup('actions/setup-node@v6', { 'node-version': v.node ?? 22, cache: 'npm' }),
        commands: (dir) => {
            const s = json(dir, 'package.json')?.scripts ?? {};
            const run = (n) => (s[n] ? `npm run ${n}` : null);
            return {
                install: existsSync(join(dir, 'package-lock.json')) ? 'npm ci' : 'npm install',
                lint: run('lint'),
                format: run('format:check'),
                // what can be repaired automatically: the linter's own --fix, then the formatter (never anything that changes behaviour)
                fix: [s.lint && 'npm run lint -- --fix', s.format ? 'npm run format' : s['format:write'] ? 'npm run format:write' : null].filter(Boolean).join(' ; ') || null,
                typecheck: run('typecheck'),
                test: s.test && !/no test specified/.test(s.test) ? 'npm test' : null,
                build: run('build'),
                audit: 'npm audit --json',
                outdated: 'npm outdated --json',
            };
        },
        components: (dir) => {
            const p = json(dir, 'package.json') ?? {};
            return Object.entries({ ...p.dependencies, ...p.optionalDependencies }).map(([name, version]) => ({ name, version: String(version).replace(/^[\^~>=<\s]+/, ''), purl: 'npm', dev: false }));
        },
        languageVersion: (dir) => json(dir, 'package.json')?.engines?.node ?? read(dir, '.nvmrc')?.trim() ?? null,
    },
    python: {
        label: 'Python',
        detect: (root) => has(root, 'pyproject.toml', 'requirements.txt', 'setup.py', 'setup.cfg', 'Pipfile'),
        meta: (dir) => {
            const t = parseToml(read(dir, 'pyproject.toml'));
            const p = t.project ?? t.tool?.poetry ?? {};
            const lic = typeof p.license === 'object' ? p.license.text ?? p.license.file : p.license;
            return { name: p.name, version: p.version, license: lic, description: p.description };
        },
        purl: 'pypi',
        deliverable: 'pypi',
        versionFiles: [{ file: 'pyproject.toml', set: setToml(/^(\s*version\s*=\s*)["'][^"']*["']/m) }],
        setup: (v = {}) => setup('actions/setup-python@v6', { 'python-version': `'${v.python ?? '3.12'}'` }),
        commands: (dir) => {
            const t = parseToml(read(dir, 'pyproject.toml'));
            const tool = t.tool ?? {};
            const txt = read(dir, 'pyproject.toml') ?? '';
            const hasTool = (n) => n in tool || new RegExp(`\\b${n}\\b`).test(txt);
            const reqs = existsSync(join(dir, 'requirements.txt'));
            return {
                install: existsSync(join(dir, 'pyproject.toml')) ? 'pip install -e .[dev] || pip install -e .' : reqs ? 'pip install -r requirements.txt' : null,
                lint: hasTool('ruff') ? 'ruff check .' : hasTool('flake8') ? 'flake8' : null,
                format: hasTool('black') ? 'black --check .' : hasTool('ruff') ? 'ruff format --check .' : null,
                fix: hasTool('ruff') ? 'ruff check --fix . ; ruff format .' : hasTool('black') ? 'black .' : null,
                typecheck: hasTool('mypy') ? 'mypy .' : hasTool('pyright') ? 'pyright' : null,
                test: 'python3 -m pytest -q',
                build: existsSync(join(dir, 'pyproject.toml')) ? 'python3 -m build' : null,
                audit: 'pip-audit -f json',
                outdated: 'pip list --outdated --format=json',
            };
        },
        components: (dir) => {
            const t = parseToml(read(dir, 'pyproject.toml'));
            const deps = (t.project?.dependencies ?? []).map((d) => String(d).match(/^([A-Za-z0-9_.-]+)\s*(?:[=~<>!]=?\s*([\w.]+))?/)).filter(Boolean);
            const req = (read(dir, 'requirements.txt') ?? '').split(/\r?\n/).map((l) => l.trim().match(/^([A-Za-z0-9_.-]+)\s*(?:[=~<>!]=?\s*([\w.]+))?/)).filter((m) => m && !m[0].startsWith('#'));
            return [...deps, ...req].map((m) => ({ name: m[1], version: m[2] ?? '', purl: 'pypi', dev: false }));
        },
        languageVersion: (dir) => read(dir, '.python-version')?.trim() ?? parseToml(read(dir, 'pyproject.toml')).project?.['requires-python'] ?? null,
    },
    rust: {
        label: 'Rust',
        detect: (root) => has(root, 'Cargo.toml'),
        meta: (dir) => {
            const p = parseToml(read(dir, 'Cargo.toml')).package ?? {};
            return { name: p.name, version: p.version, license: p.license, description: p.description };
        },
        purl: 'cargo',
        deliverable: 'crate',
        versionFiles: [{ file: 'Cargo.toml', set: setToml(/^(\s*version\s*=\s*)["'][^"']*["']/m) }],
        setup: () => `${CHECKOUT}\n      - uses: dtolnay/rust-toolchain@stable\n      - uses: Swatinem/rust-cache@v2`,
        commands: () => ({
            install: 'cargo fetch --locked',
            lint: 'cargo clippy --all-targets -- -D warnings',
            format: 'cargo fmt --check',
            fix: 'cargo fmt ; cargo clippy --fix --allow-dirty --allow-staged --all-targets',
            typecheck: 'cargo check --all-targets',
            test: 'cargo test --quiet',
            build: 'cargo build --release',
            audit: 'cargo audit --json',
            outdated: 'cargo outdated --format json',
        }),
        components: (dir) => {
            const t = parseToml(read(dir, 'Cargo.toml'));
            return Object.entries(t.dependencies ?? {}).map(([name, v]) => ({ name, version: typeof v === 'string' ? v.replace(/^[\^~>=<\s]+/, '') : String(v?.version ?? '').replace(/^[\^~>=<\s]+/, ''), purl: 'cargo', dev: false }));
        },
        languageVersion: (dir) => parseToml(read(dir, 'Cargo.toml')).package?.['rust-version'] ?? read(dir, 'rust-toolchain')?.trim() ?? null,
    },
    go: {
        label: 'Go',
        detect: (root) => has(root, 'go.mod'),
        meta: (dir) => {
            const mod = read(dir, 'go.mod')?.match(/^module\s+(\S+)/m)?.[1];
            return { name: mod, version: null, license: null, description: null };
        },
        purl: 'golang',
        deliverable: 'go-module',
        versionFiles: [], // Go versions are git tags
        setup: () => `${CHECKOUT}\n      - uses: actions/setup-go@v6\n        with:\n          go-version-file: go.mod`,
        commands: (dir) => ({
            install: 'go mod download',
            lint: existsSync(join(dir, '.golangci.yml')) || existsSync(join(dir, '.golangci.yaml')) ? 'golangci-lint run' : 'go vet ./...',
            format: 'test -z "$(gofmt -l .)"',
            fix: 'gofmt -w .',
            typecheck: 'go build ./...',
            test: 'go test ./...',
            build: 'go build ./...',
            audit: 'govulncheck -json ./...',
            outdated: 'go list -u -m -json all',
        }),
        components: (dir) => [...(read(dir, 'go.mod') ?? '').matchAll(/^\s*(?:require\s+)?([\w.\-/]+\.[\w.\-/]+)\s+v([\w.+-]+)/gm)].map((m) => ({ name: m[1], version: m[2], purl: 'golang', dev: false })),
        languageVersion: (dir) => read(dir, 'go.mod')?.match(/^go\s+([\d.]+)/m)?.[1] ?? null,
    },
    maven: {
        label: 'Java (Maven)',
        detect: (root) => has(root, 'pom.xml'),
        meta: (dir) => {
            const x = read(dir, 'pom.xml');
            return { name: xmlTag(x, 'artifactId'), version: xmlTag(x, 'version'), license: x?.match(/<license>[\s\S]*?<name>([^<]+)<\/name>/)?.[1] ?? null, description: xmlTag(x, 'description') };
        },
        purl: 'maven',
        deliverable: 'maven',
        versionFiles: [{ file: 'pom.xml', set: (c, v) => c.replace(/(<artifactId>[^<]+<\/artifactId>\s*<version>)[^<]*(<\/version>)/, `$1${v}$2`) }],
        setup: (v = {}) => setup('actions/setup-java@v5', { distribution: 'temurin', 'java-version': `'${v.java ?? 21}'`, cache: 'maven' }),
        commands: (dir) => {
            const mvn = existsSync(join(dir, 'mvnw')) ? './mvnw' : 'mvn';
            return {
                install: `${mvn} -B -q dependency:resolve`,
                lint: `${mvn} -B -q checkstyle:check`,
                format: `${mvn} -B -q spotless:check`,
                typecheck: `${mvn} -B -q compile`,
                test: `${mvn} -B test`,
                build: `${mvn} -B -DskipTests package`,
                audit: `${mvn} -B org.owasp:dependency-check-maven:check`,
                outdated: `${mvn} -B versions:display-dependency-updates`,
            };
        },
        components: (dir) => {
            const xml = read(dir, 'pom.xml') ?? '';
            const block = xml.match(/<dependencies>[\s\S]*?<\/dependencies>/g)?.pop() ?? '';
            return [...block.matchAll(/<dependency>[\s\S]*?<groupId>([^<]+)<\/groupId>[\s\S]*?<artifactId>([^<]+)<\/artifactId>(?:[\s\S]*?<version>([^<]+)<\/version>)?[\s\S]*?<\/dependency>/g)].map((m) => ({ name: `${m[1]}/${m[2]}`, version: m[3] ?? '', purl: 'maven', dev: false }));
        },
        languageVersion: (dir) => xmlTag(read(dir, 'pom.xml'), 'maven.compiler.release') ?? xmlTag(read(dir, 'pom.xml'), 'java.version'),
    },
    gradle: {
        label: 'Java / Kotlin (Gradle)',
        detect: (root) => has(root, 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'),
        meta: (dir) => {
            const props = read(dir, 'gradle.properties') ?? '';
            const settings = read(dir, 'settings.gradle.kts') ?? read(dir, 'settings.gradle') ?? '';
            const build = read(dir, 'build.gradle.kts') ?? read(dir, 'build.gradle') ?? '';
            const version = props.match(/^version\s*=\s*(\S+)/m)?.[1] ?? build.match(/^\s*version\s*=\s*["']([^"']+)["']/m)?.[1];
            return { name: settings.match(/rootProject\.name\s*=\s*["']([^"']+)["']/)?.[1], version, license: null, description: props.match(/^description\s*=\s*(.+)$/m)?.[1] };
        },
        purl: 'maven',
        deliverable: 'maven',
        versionFiles: [
            { file: 'gradle.properties', set: (c, v) => c.replace(/^(version\s*=\s*).*$/m, `$1${v}`) },
            { file: 'build.gradle.kts', set: (c, v) => c.replace(/^(\s*version\s*=\s*)["'][^"']*["']/m, `$1"${v}"`) },
            { file: 'build.gradle', set: (c, v) => c.replace(/^(\s*version\s*=?\s*)["'][^"']*["']/m, `$1'${v}'`) },
        ],
        setup: (v = {}) => `${setup('actions/setup-java@v5', { distribution: 'temurin', 'java-version': `'${v.java ?? 21}'` })}\n      - uses: gradle/actions/setup-gradle@v4`,
        commands: (dir) => {
            const g = existsSync(join(dir, 'gradlew')) ? './gradlew' : 'gradle';
            return {
                install: `${g} --no-daemon dependencies`,
                lint: `${g} --no-daemon check -x test`,
                format: `${g} --no-daemon spotlessCheck`,
                typecheck: `${g} --no-daemon classes`,
                test: `${g} --no-daemon test`,
                build: `${g} --no-daemon build -x test`,
                audit: `${g} --no-daemon dependencyCheckAnalyze`,
                outdated: `${g} --no-daemon dependencyUpdates`,
            };
        },
        components: (dir) => [...(read(dir, 'build.gradle.kts') ?? read(dir, 'build.gradle') ?? '').matchAll(/(?:implementation|api|compileOnly|runtimeOnly)\s*\(?\s*["']([\w.-]+):([\w.-]+):([\w.${}-]+)["']/g)].map((m) => ({ name: `${m[1]}/${m[2]}`, version: m[3], purl: 'maven', dev: false })),
        languageVersion: (dir) => (read(dir, 'build.gradle.kts') ?? read(dir, 'build.gradle') ?? '').match(/JavaLanguageVersion\.of\((\d+)\)|sourceCompatibility\s*=\s*["']?([\d.]+)/)?.slice(1).find(Boolean) ?? null,
    },
    cmake: {
        label: 'C / C++ (CMake)',
        detect: (root) => has(root, 'CMakeLists.txt'),
        meta: (dir) => {
            const x = read(dir, 'CMakeLists.txt') ?? '';
            const p = x.match(/project\s*\(\s*([\w.-]+)([^)]*)\)/i);
            return { name: p?.[1], version: p?.[2]?.match(/VERSION\s+([\d.]+)/i)?.[1] ?? null, license: null, description: p?.[2]?.match(/DESCRIPTION\s+"([^"]+)"/i)?.[1] ?? null };
        },
        purl: 'generic',
        deliverable: 'binary',
        versionFiles: [{ file: 'CMakeLists.txt', set: (c, v) => c.replace(/(project\s*\([^)]*?VERSION\s+)[\d.]+/i, `$1${v}`) }],
        setup: () => `${CHECKOUT}\n      - run: sudo apt-get update && sudo apt-get install -y cmake ninja-build`,
        commands: (dir) => ({
            install: existsSync(join(dir, 'conanfile.txt')) || existsSync(join(dir, 'conanfile.py')) ? 'conan install . --build=missing' : existsSync(join(dir, 'vcpkg.json')) ? 'vcpkg install' : null,
            lint: existsSync(join(dir, '.clang-tidy')) ? 'cmake -S . -B build -DCMAKE_EXPORT_COMPILE_COMMANDS=ON && run-clang-tidy -p build' : null,
            format: existsSync(join(dir, '.clang-format')) ? 'git ls-files "*.c" "*.cc" "*.cpp" "*.h" "*.hpp" | xargs clang-format --dry-run --Werror' : null,
            typecheck: null,
            test: 'cmake -S . -B build -G Ninja && cmake --build build && ctest --test-dir build --output-on-failure',
            build: 'cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release && cmake --build build',
            audit: null,
            outdated: null,
        }),
        components: (dir) => [...(read(dir, 'CMakeLists.txt') ?? '').matchAll(/find_package\s*\(\s*([\w.-]+)(?:\s+([\d.]+))?/gi)].map((m) => ({ name: m[1], version: m[2] ?? '', purl: 'generic', dev: false })),
        languageVersion: (dir) => (read(dir, 'CMakeLists.txt') ?? '').match(/CMAKE_(?:C|CXX)_STANDARD\s+(\d+)/)?.[1] ?? null,
    },
    make: {
        label: 'C / Makefile',
        detect: (root, all = []) => has(root, 'Makefile', 'makefile', 'GNUmakefile') && !all.some((e) => ['cmake', 'node', 'python', 'rust', 'go', 'maven', 'gradle'].includes(e)),
        meta: () => ({ name: null, version: null, license: null, description: null }),
        purl: 'generic',
        deliverable: 'binary',
        versionFiles: [{ file: 'VERSION', text: true }],
        setup: () => `${CHECKOUT}\n      - run: sudo apt-get update && sudo apt-get install -y build-essential`,
        commands: (dir) => {
            const mk = read(dir, 'Makefile') ?? read(dir, 'makefile') ?? '';
            const target = (n) => new RegExp(`^${n}\\s*:`, 'm').test(mk);
            return {
                install: null,
                lint: target('lint') ? 'make lint' : null,
                format: target('format-check') ? 'make format-check' : null,
                typecheck: null,
                test: target('test') ? 'make test' : target('check') ? 'make check' : null,
                build: target('all') ? 'make' : target('build') ? 'make build' : 'make',
                audit: null,
                outdated: null,
            };
        },
        components: () => [],
        languageVersion: () => null,
    },
    dotnet: {
        label: '.NET (C#, F#)',
        detect: (root) => anyFile(root, /\.(sln|csproj|fsproj|vbproj)$/),
        meta: (dir) => {
            const f = list(dir).find((n) => /\.(csproj|fsproj|vbproj)$/.test(n));
            const x = f ? read(dir, f) : '';
            return { name: xmlTag(x, 'PackageId', []) ?? f?.replace(/\.\w+proj$/, '') ?? null, version: xmlTag(x, 'Version', []), license: xmlTag(x, 'PackageLicenseExpression', []), description: xmlTag(x, 'Description', []) };
        },
        purl: 'nuget',
        deliverable: 'nuget',
        versionFiles: [{ glob: /\.(csproj|fsproj|vbproj)$/, set: (c, v) => c.replace(/(<Version>)[^<]*(<\/Version>)/, `$1${v}$2`) }],
        setup: (v = {}) => setup('actions/setup-dotnet@v5', { 'dotnet-version': `'${v.dotnet ?? '8.0.x'}'` }),
        commands: () => ({
            install: 'dotnet restore',
            fix: 'dotnet format',
            lint: 'dotnet build --no-restore -warnaserror',
            format: 'dotnet format --verify-no-changes',
            typecheck: 'dotnet build --no-restore',
            test: 'dotnet test --no-restore',
            build: 'dotnet build -c Release --no-restore',
            audit: 'dotnet list package --vulnerable --include-transitive',
            outdated: 'dotnet list package --outdated',
        }),
        components: (dir) => {
            const out = [];
            for (const f of list(dir).filter((n) => /\.(csproj|fsproj|vbproj)$/.test(n)))
                for (const m of (read(dir, f) ?? '').matchAll(/<PackageReference\s+Include="([^"]+)"(?:\s+Version="([^"]+)")?/g))
                    out.push({ name: m[1], version: m[2] ?? '', purl: 'nuget', dev: false });
            return out;
        },
        languageVersion: (dir) => {
            const f = list(dir).find((n) => /\.csproj$/.test(n));
            return f ? xmlTag(read(dir, f), 'TargetFramework', []) : null;
        },
    },
    php: {
        label: 'PHP (Composer)',
        detect: (root) => has(root, 'composer.json'),
        meta: (dir) => {
            const p = json(dir, 'composer.json') ?? {};
            return { name: p.name, version: p.version, license: Array.isArray(p.license) ? p.license.join(' OR ') : p.license, description: p.description };
        },
        purl: 'composer',
        deliverable: 'composer',
        versionFiles: [{ file: 'composer.json', json: true }],
        setup: (v = {}) => setup('shivammathur/setup-php@v2', { 'php-version': `'${v.php ?? '8.3'}'`, tools: 'composer' }),
        commands: (dir) => {
            const s = json(dir, 'composer.json')?.scripts ?? {};
            return {
                install: 'composer install --no-interaction --prefer-dist',
                lint: s.lint ? 'composer run lint' : null,
                format: s['format:check'] || s.cs ? `composer run ${s['format:check'] ? 'format:check' : 'cs'}` : null,
                typecheck: s.stan || s.phpstan ? `composer run ${s.stan ? 'stan' : 'phpstan'}` : null,
                test: s.test ? 'composer run test' : existsSync(join(dir, 'vendor/bin/phpunit')) || existsSync(join(dir, 'phpunit.xml')) || existsSync(join(dir, 'phpunit.xml.dist')) ? 'vendor/bin/phpunit' : null,
                build: s.build ? 'composer run build' : null,
                audit: 'composer audit --format=json',
                outdated: 'composer outdated --format=json',
            };
        },
        components: (dir) => Object.entries(json(dir, 'composer.json')?.require ?? {}).filter(([n]) => n !== 'php' && !n.startsWith('ext-')).map(([name, v]) => ({ name, version: String(v).replace(/^[\^~>=<\s]+/, ''), purl: 'composer', dev: false })),
        languageVersion: (dir) => json(dir, 'composer.json')?.require?.php ?? null,
    },
    ruby: {
        label: 'Ruby (Bundler)',
        detect: (root) => has(root, 'Gemfile') || anyFile(root, /\.gemspec$/),
        meta: (dir) => {
            const g = list(dir).find((n) => n.endsWith('.gemspec'));
            const x = g ? read(dir, g) ?? '' : '';
            const f = (k) => x.match(new RegExp(`\\.${k}\\s*=\\s*["']([^"']+)["']`))?.[1] ?? null;
            return { name: f('name') ?? null, version: f('version'), license: f('license'), description: f('summary') };
        },
        purl: 'gem',
        deliverable: 'gem',
        versionFiles: [{ glob: /\.gemspec$/, set: (c, v) => c.replace(/(\.version\s*=\s*["'])[^"']*(["'])/, `$1${v}$2`) }],
        setup: (v = {}) => setup('ruby/setup-ruby@v1', { 'ruby-version': `'${v.ruby ?? '3.3'}'`, 'bundler-cache': 'true' }),
        commands: (dir) => {
            const gem = read(dir, 'Gemfile') ?? '';
            return {
                install: 'bundle install',
                lint: /rubocop/.test(gem) ? 'bundle exec rubocop' : null,
                format: null,
                fix: /rubocop/.test(gem) ? 'bundle exec rubocop -a' : null,
                typecheck: /sorbet/.test(gem) ? 'bundle exec srb tc' : null,
                test: /rspec/.test(gem) || existsSync(join(dir, 'spec')) ? 'bundle exec rspec' : 'bundle exec rake test',
                build: list(dir).some((n) => n.endsWith('.gemspec')) ? 'gem build *.gemspec' : null,
                audit: 'bundle audit check --update',
                outdated: 'bundle outdated',
            };
        },
        components: (dir) => [...(read(dir, 'Gemfile') ?? '').matchAll(/^\s*gem\s+["']([^"']+)["'](?:\s*,\s*["']([^"']+)["'])?/gm)].map((m) => ({ name: m[1], version: (m[2] ?? '').replace(/^[~>=<\s]+/, ''), purl: 'gem', dev: false })),
        languageVersion: (dir) => read(dir, '.ruby-version')?.trim() ?? null,
    },
    docker: {
        label: 'Docker',
        detect: (root) => has(root, 'Dockerfile'),
        meta: () => ({ name: null, version: null, license: null, description: null }),
        purl: 'docker',
        deliverable: 'docker',
        versionFiles: [],
        setup: () => `${CHECKOUT}\n      - uses: docker/setup-buildx-action@v3`,
        commands: () => ({ install: null, lint: 'docker run --rm -i hadolint/hadolint < Dockerfile', format: null, typecheck: null, test: null, build: 'docker build .', audit: null, outdated: null }),
        components: () => [],
        languageVersion: () => null,
        auxiliary: true, // never the main stack of a repository
    },
};
const REGISTRY = { ...ECOSYSTEMS };
/** Adds (or replaces) an ecosystem at runtime. A definition needs at least `label` and `detect`. */
export function registerEcosystem(id, def) {
    REGISTRY[id] = { meta: () => ({}), commands: () => ({}), components: () => [], versionFiles: [], languageVersion: () => null, purl: 'generic', deliverable: 'binary', setup: () => CHECKOUT, ...def };
}
export const unregisterEcosystem = (id) => delete REGISTRY[id];
export const ecosystemIds = () => Object.keys(REGISTRY);
export const ecosystem = (id) => REGISTRY[id];
/**
 * Ecosystems declared in `<dir>/corral.ecosystems.json`, a lightweight, data-only way to add a language:
 *   { "zig": { "label": "Zig", "markers": ["build.zig"], "commands": { "test": "zig build test", "build": "zig build" }, "purl": "generic" } }
 */
const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
export function loadDeclared(dir) {
    const decl = json(dir, 'corral.ecosystems.json');
    if (!decl || typeof decl !== 'object')
        return [];
    const added = [];
    for (const [id, d] of Object.entries(decl)) {
        if (!d || typeof d !== 'object' || id.startsWith('$'))
            continue;
        const markers = d.markers ?? [];
        registerEcosystem(id, {
            label: d.label ?? id,
            detect: (root) => markers.some((m) => (m.includes('*') ? [...root].some((f) => globRe(m).test(f)) : root.has(m))),
            commands: () => ({ ...d.commands }),
            purl: d.purl ?? 'generic',
            deliverable: d.deliverable ?? 'binary',
            setup: () => (d.setup ? `${CHECKOUT}\n${d.setup.map((s) => `      - run: ${s}`).join('\n')}` : CHECKOUT),
        });
        added.push(id);
    }
    return added;
}
/** The ecosystems present in a directory, main ones first (a repository can mix several). */
export function detectEcosystems(dir) {
    loadDeclared(dir);
    const root = new Set(list(dir));
    const found = [];
    for (const [id, e] of Object.entries(REGISTRY))
        if (!e.auxiliary && e.detect(root, found))
            found.push(id);
    for (const [id, e] of Object.entries(REGISTRY))
        if (e.auxiliary && e.detect(root, found))
            found.push(id);
    return found;
}
/** The main ecosystem (the first that is not auxiliary), or null. */
export const primaryEcosystem = (dir) => detectEcosystems(dir).find((id) => !REGISTRY[id]?.auxiliary) ?? null;
const declaredCommands = (dir) => {
    const c = json(dir, 'corral.product.json')?.commands;
    return c && typeof c === 'object' ? c : {};
};
/**
 * The command of a task for a directory: the one declared in corral.product.json, else the first detected
 * ecosystem that has one. Returns { cmd, ecosystem, declared } or null.
 */
export function commandFor(dir, task) {
    const declared = declaredCommands(dir)[task];
    if (declared === false)
        return null; // explicitly disabled
    if (typeof declared === 'string' && declared.trim())
        return { cmd: declared.trim(), ecosystem: 'declared', declared: true };
    for (const id of detectEcosystems(dir)) {
        const cmd = REGISTRY[id].commands?.(dir)?.[task];
        if (cmd)
            return { cmd, ecosystem: id, declared: false };
    }
    return null;
}
/** All the commands of a directory, by task. */
export const commandsOf = (dir) => Object.fromEntries(TASKS.map((t) => [t, commandFor(dir, t)]).filter(([, v]) => v));
/** Manifest information (name, version, license, description) from the first ecosystem that knows it. */
export function metaOf(dir) {
    const out = { name: null, version: null, license: null, description: null, ecosystem: null };
    for (const id of detectEcosystems(dir)) {
        const m = REGISTRY[id]?.meta?.(dir) ?? {};
        for (const k of ['name', 'version', 'license', 'description'])
            if (out[k] == null && m[k] != null && m[k] !== '')
                out[k] = m[k];
        if (m.private)
            out.private = true;
        out.ecosystem ??= id;
    }
    return out;
}
/** The dependencies of a directory (for the SBOM and licenses), across every detected ecosystem. */
export const componentsOf = (dir) => detectEcosystems(dir).flatMap((id) => (REGISTRY[id].components?.(dir) ?? []).map((c) => ({ ...c, ecosystem: id })));
/** Package URL for a component. */
export function purlOf(c) {
    const type = c.purl ?? REGISTRY[c.ecosystem]?.purl ?? 'generic';
    const enc = (s) => encodeURIComponent(s).replace(/%2F/gi, '/').replace(/%40/g, '%40');
    const name = type === 'npm' && c.name.startsWith('@') ? `%40${enc(c.name.slice(1))}` : enc(c.name);
    return `pkg:${type}/${name}${c.version ? `@${enc(c.version)}` : ''}`;
}
/** The language version a repository asks for, per ecosystem (used to pick the CI image/version). */
export function languageVersions(dir) {
    const out = {};
    for (const id of detectEcosystems(dir)) {
        const v = REGISTRY[id].languageVersion?.(dir);
        if (v)
            out[id] = String(v);
    }
    return out;
}
/** Files that hold a version, from a list of root file names, [{ file, set(content, version) | json | text }]. */
export function versionTargetsFromRoot(rootNames) {
    const files = [...rootNames];
    const out = [];
    for (const id of detectFromRoot(files)) {
        for (const t of REGISTRY[id].versionFiles ?? []) {
            if (t.glob)
                for (const f of files.filter((n) => t.glob.test(n)))
                    out.push({ ...t, file: f, ecosystem: id });
            else
                out.push({ ...t, ecosystem: id });
        }
    }
    // plain VERSION / version.txt files are honoured whatever the stack
    for (const f of ['VERSION', 'version.txt'])
        if (files.includes(f) && !out.some((t) => t.file === f))
            out.push({ file: f, text: true, ecosystem: 'any' });
    return out;
}
/** Same, for a local directory. */
export const versionTargets = (dir) => versionTargetsFromRoot(list(dir));
/** Applies a version to a file's content, or returns null when nothing would change / no version field. */
export function applyVersion(target, content, version) {
    const v = version.replace(/^v/, '');
    if (target.json) {
        let obj;
        try {
            obj = JSON.parse(content);
        }
        catch {
            return null;
        }
        if (!obj.version)
            return null;
        obj.version = v;
        const next = `${JSON.stringify(obj, null, 2)}\n`;
        return next === content ? null : next;
    }
    if (target.text) {
        const next = `${v}\n`;
        return next === content ? null : next;
    }
    const next = target.set(content, v);
    return next === content ? null : next;
}
/** CI setup steps for the detected ecosystems of a directory (checkout included once). */
export function ciSetup(dir, versions = {}) {
    const id = primaryEcosystem(dir);
    return id ? REGISTRY[id].setup(versions) : CHECKOUT;
}
export const stackOf = (dir) => detectEcosystems(dir);
/** The deliverable kinds a directory can publish (npm, pypi, crate, maven, nuget, gem, composer, docker, …). */
export function deliverableKinds(dir) {
    return detectEcosystems(dir).map((id) => REGISTRY[id].deliverable).filter(Boolean);
}
export const DELIVERABLE_KINDS = ['npm', 'pypi', 'crate', 'go-module', 'maven', 'nuget', 'gem', 'composer', 'docker', 'binary', 'site', 'other'];
/** Ecosystems detected from a bare list of root file names (a remote repository: contents are not available). */
export function detectFromRoot(rootNames) {
    const root = rootNames instanceof Set ? rootNames : new Set(rootNames);
    const found = [];
    for (const [id, e] of Object.entries(REGISTRY))
        if (!e.auxiliary && e.detect(root, found))
            found.push(id);
    for (const [id, e] of Object.entries(REGISTRY))
        if (e.auxiliary && e.detect(root, found))
            found.push(id);
    return found;
}
/** The conventional command of a task for an ecosystem, when no repository content is available. */
export const defaultCommand = (id, task) => REGISTRY[id]?.commands?.(join('/nonexistent', id))?.[task] ?? null;
/** CI setup steps for an ecosystem id. */
export const setupFor = (id, versions = {}) => REGISTRY[id]?.setup?.(versions) ?? CHECKOUT;
