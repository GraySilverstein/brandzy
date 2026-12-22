#!/usr/bin/env node
/**
 * Brandzy development launcher.
 *
 * `npm run dev` used to start only Vite, so http://localhost:3000 accepted a
 * connection while every /api call failed (or, when nothing was running at
 * all, refused outright). The backend and frontend are two processes; this
 * script starts both, waits until each actually answers HTTP, and shuts both
 * down together.
 *
 * The API port is passed explicitly to both sides, so a PORT value inherited
 * from a shell/CI harness cannot make the API bind an ephemeral port while
 * Vite keeps proxying /api to the old one.
 */
import { spawn } from 'node:child_process';
import process from 'node:process';

const API_PORT = String(Number(process.env.BRANDZY_API_PORT || process.env.TALOS_API_PORT || process.env.API_PORT || 4000));
const WEB_PORT = String(Number(process.env.BRANDZY_WEB_PORT || process.env.TALOS_WEB_PORT || 3000));
const children = [];
let shuttingDown = false;

function run(name, command, args, env, colour) {
  const child = spawn(command, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
    shell: process.platform === 'win32',
  });
  const prefix = `\x1b[${colour}m[${name}]\x1b[0m `;
  const forward = (stream, target) => {
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) target.write(prefix + line + '\n');
    });
  };
  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);

  child.on('exit', (code) => {
    if (shuttingDown) return;
    console.error(`\n${prefix}process exited with code ${code}. Stopping the other process.`);
    shutdown(code ?? 1);
  });

  children.push(child);
  return child;
}

async function waitFor(url, label, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${label} did not answer ${url} within ${timeoutMs}ms`);
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        child.kill('SIGTERM');
      }
    }
  }
  setTimeout(() => process.exit(code), 300);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

run('api', 'npx', ['tsx', 'watch', 'server/src/index.ts'], { PORT: API_PORT, NODE_ENV: 'development' }, '36');

try {
  await waitFor(`http://127.0.0.1:${API_PORT}/api/health`, 'Brandzy API');
} catch (err) {
  console.error(`\n[dev] ${err.message}`);
  console.error('[dev] The API did not start. Check the [api] output above for the first error.');
  shutdown(1);
}

// Bind explicitly to IPv4 loopback. Left to itself, Vite binds "localhost",
// which resolves to IPv6 ::1 on some machines — while the readiness check below
// (and the documented http://localhost:3000) uses 127.0.0.1. That mismatch made
// the check time out and this script kill a perfectly healthy pair of servers.
run('web', 'npx', ['vite', '--port', WEB_PORT, '--strictPort', '--host', '127.0.0.1'], { BRANDZY_API_PORT: API_PORT }, '35');

try {
  await waitFor(`http://127.0.0.1:${WEB_PORT}/`, 'Brandzy web app');
} catch (err) {
  console.error(`\n[dev] ${err.message}`);
  shutdown(1);
}

// Never claim success after a failed start: shutdown() has already been
// scheduled in that case, so the banner would be the last thing printed before
// the processes disappeared, which is exactly how a real failure got mistaken
// for a working server.
if (!shuttingDown) {
  console.log(`\n[dev] Brandzy is running:`);
  console.log(`[dev]   app  http://localhost:${WEB_PORT}`);
  console.log(`[dev]   api  http://localhost:${API_PORT}/api/health\n`);
}
