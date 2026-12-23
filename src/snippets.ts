export type Lang = 'python' | 'javascript' | 'c'

export interface Source {
  repo?: string
  sha?: string
  path: string
  license: string
  copyright?: string
  notice?: string
}

export interface Snippet {
  id: string
  lang: Lang
  title: string
  code: string
  source?: Source
  /** Stage 3: curated statements appended to the snippet and executed in a sandbox; the learner predicts stdout. */
  stage3?: { harness: string }
}

export const SNIPPETS: Snippet[] = [
  {
    id: 'js-group-by',
    lang: 'javascript',
    title: 'groupBy with reduce',
    code: `// 1. Accumulate into an object
const groupBy = (items, fn) =>
  items.reduce((acc, item) => {
    const key = fn(item);
    (acc[key] ??= []).push(item);
    return acc;
  }, {});`,
    stage3: { harness: 'console.log(JSON.stringify(groupBy([1, 2, 3, 4, 5], (n) => n % 2)))' },
  },
  {
    id: 'py-memo-fib',
    lang: 'python',
    title: 'Memoized fibonacci',
    code: `# 1. Initialize memo table
def fib(n, memo=None):
    memo = memo if memo is not None else {}
    if n < 2:
        return n
    if n not in memo:
        memo[n] = fib(n - 1, memo) + fib(n - 2, memo)
    return memo[n]`,
    stage3: { harness: 'print(fib(10))' },
  },
  {
    id: 'js-dedupe',
    lang: 'javascript',
    title: 'Dedupe preserving order',
    code: `// 1. Track what we have seen
function dedupe(items) {
  const seen = new Set();
  const out = [];
  for (const x of items) {
    if (!seen.has(x)) {
      seen.add(x);
      out.push(x);
    }
  }
  return out;
}`,
    stage3: { harness: 'console.log(JSON.stringify(dedupe([3, 1, 3, 2, 1])))' },
  },
  {
    id: 'py-chunk',
    lang: 'python',
    title: 'Chunk a list',
    code: `# 1. Slice fixed-size windows
def chunk(items, size):
    out = []
    for start in range(0, len(items), size):
        if start < len(items):
            out.append(items[start:start + size])
    return out`,
    stage3: { harness: 'print(chunk([1, 2, 3, 4, 5], 2))' },
  },
  {
    id: 'c-count-positive',
    lang: 'c',
    title: 'Count positive values',
    code: `// 1. Walk the array, counting positives
int count_positive(const int *xs, int n) {
    int count = 0;
    for (int i = 0; i < n; i++) {
        if (xs[i] > 0) {
            count++;
        }
    }
    return count;
}`,
  },
]
