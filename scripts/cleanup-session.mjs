#!/usr/bin/env node
// Claude Code SessionEnd hook — 会话正常结束时删除对应的未完成任务快照 (Windows Node.js 版)
// 只处理"用户主动结束"；异常结束（断电/crash）不会触发此 hook，快照保留

import { readFileSync, writeFileSync, existsSync, unlinkSync, mkdirSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import { homedir, hostname } from 'os';
import { join, dirname } from 'path';

const IS_WORKER = process.argv.includes('--worker');

if (IS_WORKER) {
  runWorker();
} else {
  runMain();
}

function runMain() {
  let hookJson = '';
  if (!process.stdin.isTTY) {
    try { hookJson = readFileSync(0, 'utf8'); } catch {}
  }

  let sessionId = '';
  let reason = '';
  try {
    const data = JSON.parse(hookJson || '{}');
    sessionId = data.session_id || '';
    reason = data.reason || data.matcher || data.hook_event_name || '';
  } catch {}

  if (!sessionId) process.exit(0);
  if (!['prompt_input_exit', 'logout', 'clear'].includes(reason)) process.exit(0);

  const host = hostname().split('.')[0];
  const snapshotPath = join(homedir(), 'claude-context', 'tasks', `${host}-${sessionId}.md`);

  if (!existsSync(snapshotPath)) process.exit(0);

  unlinkSync(snapshotPath);

  // 派 detached 子进程做 git push，主进程立即退出
  const worker = spawn(process.execPath, [process.argv[1], '--worker'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, CLEANUP_HOST: host },
  });
  worker.unref();
  process.exit(0);
}

function runWorker() {
  const host = process.env.CLEANUP_HOST || hostname().split('.')[0];
  const repo = join(homedir(), 'claude-context');

  spawnSync('git', ['-C', repo, 'pull', '--rebase', 'origin', 'main', '-q'], {
    stdio: 'ignore', timeout: 30000,
  });
  spawnSync('git', ['-C', repo, 'add', 'tasks/'], { stdio: 'ignore' });
  const commit = spawnSync('git', [
    '-C', repo, 'commit', '-m', `auto-cleanup: ${host} session done`, '-q',
  ], { stdio: 'ignore' });
  if (commit.status === 0) {
    spawnSync('git', ['-C', repo, 'push', '-q'], {
      stdio: 'ignore', timeout: 30000,
    });
  }
  process.exit(0);
}
