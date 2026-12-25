"""The parts of nq-refit.sh that need more than git. Run by it, in the upstream worktree.

resolve  merges each conflicted file again, with the imports of both patch sides moved to where
         upstream has those files now; what still conflicts is left marked MAIN, BASE and PATCH.
repair   moves the imports of the commit just made: git sees no conflict in them.
imports  names imports in the patched files that still point nowhere.
export   writes the commits as patches/, one version of each.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
from email import message_from_bytes, policy
from pathlib import Path

ENDINGS = ['', '.ts', '.tsx', '.d.ts', '/index.ts', '/index.tsx', '.json', '.mjs', '.js']
SPECIFIER = re.compile(
    r"""((?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\bmock\(\s*|import(?:Actual|Original)(?:<[^>]*>)?\(\s*|require\(\s*))(['"])([^'"\n]+)\2"""
)
ALIASES = {'#shared/': 'src/shared/', '@/': 'src/renderer/src/'}


def git(*args, env=None, check=True):
    result = subprocess.run(['git', *args], capture_output=True, env={**os.environ, **(env or {})})
    if check and result.returncode:
        raise SystemExit(f"git {' '.join(args)}: {result.stderr.decode()}")
    return result


def out(*args, **options):
    return git(*args, **options).stdout.decode()


def find(path, files):
    for ending in ENDINGS:
        if path + ending in files:
            return path + ending
    return path[:-3] + '.ts' if path.endswith('.js') and path[:-3] + '.ts' in files else None


def absolute(specifier, folder):
    for alias, root in ALIASES.items():
        if specifier.startswith(alias):
            return root + specifier[len(alias):]
    return os.path.normpath(os.path.join(folder, specifier)) if specifier.startswith('.') else None


def module(path):
    return path if path.endswith('.json') else re.sub(r'(/index)?(\.d\.ts|\.tsx?|\.mjs|\.js)$', '', path)


class Moves:
    """Where the files of the old tree are in the new one."""

    def __init__(self, old, tip, new, cache):
        if not os.path.exists(cache):
            rows = out('-c', 'diff.renameLimit=20000', 'diff', '-M40%', '--diff-filter=R', '--name-status', old, new)
            Path(cache).write_text(json.dumps(dict(row.split('\t')[1:] for row in rows.splitlines())))
        self.renames = json.loads(Path(cache).read_text())
        self.origin = {to: source for source, to in self.renames.items()}
        self.old = set(out('ls-tree', '-r', '--name-only', tip).splitlines())
        self.new = set(out('ls-files').splitlines())
        self.by_name = {}
        for path in self.new:
            self.by_name.setdefault(os.path.basename(path), []).append(path)

    def now(self, path):
        if path in self.renames:
            return self.renames[path]
        same_name = self.by_name.get(os.path.basename(path), [])
        return path if path in self.new else same_name[0] if len(same_name) == 1 else None

    def lost(self, text, path):
        for match in SPECIFIER.finditer(text):
            target = absolute(match[3], os.path.dirname(path))
            if target and not find(target, self.new):
                yield match[3]

    def rewrite(self, text, before, path, upstream=''):
        """`text` of the file that was at `before`, with its imports as the file at `path` needs them."""
        source, folder = os.path.dirname(before), os.path.dirname(path)
        spelled = {}
        for match in SPECIFIER.finditer(upstream):
            target = absolute(match[3], folder)
            if target and (found := find(target, self.new)):
                spelled[found] = match[3]

        def moved(match):
            specifier = match[3]
            target = absolute(specifier, source)
            was = target and find(target, self.old)
            now = was and self.now(was)
            if not now or (now == was and folder == source and now not in spelled):
                return match[0]
            return f'{match[1]}{match[2]}{spelled.get(now) or self.spell(specifier, now, path)}{match[2]}'

        return SPECIFIER.sub(moved, text)

    def spell(self, specifier, target, path):
        if specifier.startswith('@/') and target.startswith(ALIASES['@/']):
            return '@/' + module(target)[len(ALIASES['@/']):]
        if target.startswith('src/shared/') and (specifier.startswith('#shared/') or path.startswith('src/renderer/')):
            return '#shared/' + module(target)[len('src/shared/'):]
        ending = re.search(r'\.(ts|js|mjs|json)$', specifier)
        relative = os.path.relpath(target if ending else module(target), os.path.dirname(path))
        if ending and ending[1] == 'js':
            relative = re.sub(r'\.ts$', '.js', relative)
        return relative if relative.startswith('.') else './' + relative


def formatted(text, path):
    # Without it, a line that only wraps differently is a conflict.
    tool = 'node_modules/.bin/oxfmt'
    if not os.path.exists(tool):
        return text
    result = subprocess.run([tool, '--stdin-filepath', path], input=text.encode(), capture_output=True)
    return result.stdout.decode() if result.returncode == 0 and result.stdout else text


def is_code(path):
    return path.endswith(('.ts', '.tsx'))


def resolve(old, tip, new, cache):
    moves = Moves(old, tip, new, cache)
    stages = {}
    for row in out('ls-files', '-u').splitlines():
        meta, path = row.split('\t')
        stages.setdefault(path, {})[meta.split()[2]] = meta.split()[1]
    left = []
    for path, blobs in stages.items():
        if len(blobs) != 3:
            left.append(f'{path}: one side deleted it')
            continue
        raw = {stage: git('cat-file', 'blob', blob).stdout for stage, blob in blobs.items()}
        try:
            text = {stage: data.decode() for stage, data in raw.items()}
        except UnicodeDecodeError:
            left.append(f'{path}: not text')
            continue
        if is_code(path):
            for stage in '13':
                text[stage] = formatted(moves.rewrite(text[stage], moves.origin.get(path, path), path, text['2']), path)
        with tempfile.TemporaryDirectory() as folder:
            for stage, content in text.items():
                Path(folder, stage).write_text(content)
            sides = [f'{folder}/{stage}' for stage in '213']
            merged = git('merge-file', '-p', '--diff3', '-L', 'MAIN', '-L', 'BASE', '-L', 'PATCH', *sides, check=False)
        Path(path).write_bytes(merged.stdout)
        if merged.returncode:
            left.append(f'{path}: {merged.returncode} conflicts')
        else:
            git('add', '--', path)
    if left:
        print('\n'.join(left))
    return 1 if left else 0


def repair(old, tip, new, cache):
    moves = Moves(old, tip, new, cache)
    changed = False
    for path in out('diff', '--name-only', '--diff-filter=AMR', 'HEAD^', 'HEAD').splitlines():
        if not is_code(path):
            continue
        text = Path(path).read_text()
        if not any(moves.lost(text, path)):
            continue
        fixed = formatted(moves.rewrite(text, moves.origin.get(path, path), path), path)
        if fixed != text:
            Path(path).write_text(fixed)
            git('add', '--', path)
            changed = True
    if changed:
        git('commit', '-q', '--amend', '--no-edit', '--no-verify')
    return 0


def imports(old, tip, new, cache):
    moves = Moves(old, tip, new, cache)
    for path in out('diff', '--name-only', '--diff-filter=AMR', new, 'HEAD').splitlines():
        if not is_code(path):
            continue
        text = Path(path).read_text()
        known = set(moves.lost(git('show', f'{new}:{path}', check=False).stdout.decode(), path))
        for specifier in dict.fromkeys(moves.lost(text, path)):
            if specifier not in known:
                print(f'import to repair: {path}: {specifier}')
    return 0


def gives(patch, commit):
    """Whether `patch` as it is makes `commit` from its parent."""
    with tempfile.TemporaryDirectory() as folder:
        env = {'GIT_INDEX_FILE': f'{folder}/index'}
        git('read-tree', f'{commit}^', env=env)
        applied = git('apply', '--cached', str(patch), env=env, check=False).returncode == 0
        return applied and out('write-tree', env=env) == out('rev-parse', f'{commit}^{{tree}}')


def title(patch):
    subject = message_from_bytes(patch.read_bytes(), policy=policy.default)['subject']
    return re.sub(r'^\[PATCH[^]]*\] ', '', ' '.join(subject.split()))


def export(new, folder):
    root = Path(folder)
    stand_ins = root / 'main-only'
    # By title, since a file keeps its name when the title changes. A stand-in may have its own.
    known = {}
    for path in [*stand_ins.glob('*.patch'), *(stand_ins / 'mac').glob('*.patch'), *root.glob('*.patch'), *(root / 'mac').glob('*.patch')]:
        place = root / 'mac' if path.parent.name == 'mac' else root
        released = [*place.glob(f'{path.name[:4]}-*.patch')]
        known[title(path)] = released[0] if released else place / path.name
    plan = []
    for commit in out('rev-list', '--reverse', f'{new}..HEAD').split():
        name = ' '.join(out('log', '-1', '--format=%s', commit).split())
        if name not in known:
            raise SystemExit(f'no patch has the title of commit {commit[:11]}: {name}. Fold it into its patch, or give it a file in patches/ first.')
        plan.append((commit, known[name]))
    written = {path for _, path in plan}
    if len(written) != len(plan):
        raise SystemExit('two commits belong to one patch: squash them first')
    for commit, path in plan:
        if path.exists() and gives(path, commit):
            continue
        path.write_bytes(git('format-patch', '--full-index', '-1', '--start-number', str(int(path.name[:4])), '--stdout', commit).stdout)
        print(f'written  {path.relative_to(root)}')
    gone = sorted({path for path in known.values() if path not in written and path.exists()})
    only_main = {path.name for path in known.values() if path not in written and not path.exists()}
    for path in gone:
        path.unlink()
        print(f'REMOVED  {path.relative_to(root)}: no commit has it. Right only when upstream has the change.')
    for path in [*stand_ins.glob('*.patch'), *(stand_ins / 'mac').glob('*.patch')]:
        path.unlink()
        if path.name in only_main:
            print(f'REMOVED  {path.relative_to(root)}: it was for main only, and no commit has it.')
        else:
            print(f'folded   {path.relative_to(root)}')
    merged = root / 'upstream-merged'
    if merged.exists():
        names = {str(path.relative_to(root)) for path in gone}
        rows = merged.read_text().splitlines(keepends=True)
        merged.write_text(''.join(row for row in rows if row.split()[:1] == [] or row.split()[0] not in names))
    return 0


if __name__ == '__main__':
    sys.exit({'resolve': resolve, 'repair': repair, 'imports': imports, 'export': export}[sys.argv[1]](*sys.argv[2:]))
