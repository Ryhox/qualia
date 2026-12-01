import { execFile } from 'node:child_process';

/**
 * Puts the progress report where the published page can read it: one file on
 * the branch `progress`, which always is a single commit that gets replaced.
 * Nothing else is ever pushed, and no local branch or file is touched.
 */
const BRANCH = 'refs/heads/progress';
/** At most this often (ms), and only if something changed. */
const EVERY = 5 * 60_000;
/** Longer than this (seconds) without an update was a break, not a rhythm. */
const BREAK = 20 * 60;
const REMEMBER = 20;
/** Vercel must not build this branch; it looks for this in the folder the site is in. */
const NO_BUILD = JSON.stringify({ git: { deploymentEnabled: { progress: false } } });

function git(root: string, args: string[], input = ''): Promise<string> {
  return new Promise((done, fail) => {
    const p = execFile('git', args, { cwd: root, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout: 60_000 }, (err, out, problem) =>
      err ? fail(new Error(problem.trim().split('\n').pop() || err.message)) : done(out.trim()),
    );
    p.stdin?.end(input);
  });
}

async function push(root: string, report: string): Promise<void> {
  const file = async (text: string) => `100644 blob ${await git(root, ['hash-object', '-w', '--stdin', '--no-filters'], text)}`;
  const config = `${await file(NO_BUILD)}\tvercel.json\n`;
  const web = await git(root, ['mktree'], config);
  const tree = await git(root, ['mktree'], `${await file(report)}\tprogress.json\n${config}040000 tree ${web}\tweb\n`);
  const commit = await git(root, ['commit-tree', tree, '-m', 'progress']);
  await git(root, ['push', '--force', '--quiet', 'origin', `${commit}:${BRANCH}`]);
}

/** Seconds between updates on average, breaks left out (undefined: too few to tell). */
function rhythm(times: number[]): number | undefined {
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g < BREAK);
  return gaps.length > 2 ? gaps.reduce((a, b) => a + b, 0) / gaps.length : undefined;
}

/** Returns what stops it. */
export function publish(root: string, report: () => object, problem: (text: string) => void): () => void {
  let sent = '';
  let times: number[] = [];
  let failed = false;
  let busy = false;
  const look = async () => {
    if (busy) return;
    busy = true;
    const now = report();
    // the time alone is no news
    const news = JSON.stringify({ ...now, now: 0 });
    if (news !== sent) {
      try {
        const at = [...times, Date.now() / 1000].slice(-REMEMBER);
        await push(root, JSON.stringify({ ...now, every: rhythm(at) }));
        times = at;
        sent = news;
        failed = false;
      } catch (err) {
        if (!failed) problem(`progress could not be published: ${err instanceof Error ? err.message : String(err)}`);
        failed = true;
      }
    }
    busy = false;
  };
  const timer = setInterval(() => void look(), EVERY);
  void look();
  return () => clearInterval(timer);
}
