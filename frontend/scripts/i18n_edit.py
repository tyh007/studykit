"""
Batch helper for moving interface text into the string tables.

Use from a short Python snippet run in `frontend/`:

    import sys; sys.path.insert(0, 'scripts')
    from i18n_edit import Keys, T

    K = Keys()
    x = T('src/features/study/StudyHome.tsx', K)
    x.use_t("export function StudyHome(props: StudyHomeProps): React.ReactElement {")
    x.jsx('Loading…', 'studyHome.loading', '加载中…')          # JSX text, whole line or >text<
    x.attr('placeholder', 'Course name', 'studyHome.name', '课程名称')
    x.lit('Could not create the course.', 'studyHome.failed', '课程没有建成。')  # any 'string'
    x.rep("{n} lecture{n === 1 ? '' : 's'}", "{t('studyHome.count', { count: n })}")
    K.plural('studyHome.count', '{count} lecture', '{count} lectures', '{count} 节课')
    x.save()
    K.add(after='studyHome.title')   # inserts into en-GB.ts and zh-CN.ts after that key

Every edit asserts that its target text exists, so a wrong guess stops
before anything is saved. Keys that already exist with the same English
are reused silently; one with different English stops with both values.
Then run `npm run i18n:scan -- <file>` and add the file to MIGRATED.
"""

import re

MESSAGES = {'en': 'src/shared/i18n/messages/en-GB.ts', 'zh': 'src/shared/i18n/messages/zh-CN.ts'}


def _quote(v):
    return "'" + v.replace('\\', '\\\\').replace("'", "\\'") + "'"


def _value(v):
    return _quote(v) if isinstance(v, str) else '{ ' + ', '.join(f'{k}: {_quote(x)}' for k, x in v.items()) + ' }'


def _existing(table, key):
    m = re.search(r"\n  '" + re.escape(key) + r"': ([^\n]*),\n", table)
    return m.group(1) if m else None


class Keys:
    """Collects new keys; `add` writes them to both tables."""

    def __init__(self):
        self.en, self.zh = {}, {}

    def __call__(self, key, en, zh):
        if key in self.en and self.en[key] != en:
            raise ValueError(f'{key}: used for both {self.en[key]!r} and {en!r}')
        self.en[key], self.zh[key] = en, zh

    def plural(self, key, one, other, zh):
        self.en[key], self.zh[key] = {'one': one, 'other': other}, {'other': zh}

    def add(self, after):
        en_s, zh_s = (open(MESSAGES[l]).read() for l in ('en', 'zh'))
        new = {}
        for key, en in self.en.items():
            have = _existing(en_s, key)
            if have is None:
                new[key] = en
            elif have != _value(en):
                raise ValueError(f'{key} already exists as {have}; wanted {_value(en)}. Pick another key.')
        for lang, table in (('en', self.en), ('zh', self.zh)):
            path = MESSAGES[lang]
            s = open(path).read()
            m = re.search(r"\n  '" + re.escape(after) + r"': [^\n]*\n", s)
            if not m:
                raise ValueError(f'anchor key {after} not found in {path}')
            block = ''.join(f"  '{k}': {_value(table[k])},\n" for k in new)
            open(path, 'w').write(s[:m.end()] + block + s[m.end():])
        self.en, self.zh = {}, {}
        return list(new)


class T:
    """Edits one file; every replacement must find its target."""

    def __init__(self, path, keys, fn='t'):
        self.path, self.K, self.fn = path, keys, fn
        self.s = open(path).read()

    def _call(self, key, vars=None):
        return f"{self.fn}('{key}'{', ' + vars if vars else ''})"

    def use_t(self, signature_line, import_from=None):
        """Add the import (if missing) and `const t = useT();` as the first
        line of the component, before any early return (hooks rule).
        `signature_line` is the start of the function, e.g.
        "export function Foo(" — must be unique in the file. The body is
        taken to start after the first following line that has a `)` and
        ends with `{` (so destructured parameters are skipped)."""
        if 'shared/i18n' not in self.s:
            depth = import_from or (('../' * (self.path.count('/') - 1)) or './') + 'shared/i18n'
            last = [m.end() for m in re.finditer(r"^import [^;]+;\n", self.s, re.M)][-1]
            self.s = self.s[:last] + f"import {{ useT }} from '{depth}';\n" + self.s[last:]
        if self.s.count(signature_line) != 1:
            raise ValueError(f'{self.path}: signature must appear exactly once: {signature_line!r}')
        i = self.s.index(signature_line)
        line_start = self.s.rfind('\n', 0, i) + 1
        j = line_start
        while True:
            end = self.s.index('\n', j)
            line = self.s[j:end]
            if ')' in line and line.rstrip().endswith('{'):
                break
            j = end + 1
        self.s = self.s[:end + 1] + f'  const {self.fn} = useT();\n' + self.s[end + 1:]
        return self

    def rep(self, old, new, count=1):
        if old not in self.s:
            raise ValueError(f'{self.path}: not found: {old[:90]!r}')
        self.s = self.s.replace(old, new, count)
        return self

    def jsx(self, en, key, zh):
        pat = re.compile(r'^(\s*)' + re.escape(en) + r'\s*$', re.M)
        s, n1 = pat.subn(lambda m: m.group(1) + '{' + self._call(key) + '}', self.s)
        s, n2 = re.subn(r'>' + re.escape(en) + r'<', '>{' + self._call(key) + '}<', s)
        if n1 + n2 == 0:
            raise ValueError(f'{self.path}: JSX text not found: {en!r}')
        self.s = s
        self.K(key, en, zh)
        return self

    def attr(self, name, en, key, zh):
        self.rep(f'{name}="{en}"', f'{name}={{{self._call(key)}}}', count=-1)
        self.K(key, en, zh)
        return self

    def lit(self, en, key, zh, q="'"):
        self.rep(q + en + q, self._call(key), count=-1)
        self.K(key, en, zh)
        return self

    def save(self):
        open(self.path, 'w').write(self.s)
