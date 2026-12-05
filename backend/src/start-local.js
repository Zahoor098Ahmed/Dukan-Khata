import 'dotenv/config';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const databaseUrl = process.env.MONGODB_URI ?? '';
const localUri = /^mongodb:\/\/127\.0\.0\.1:(\d+)\//.exec(databaseUrl);
const databasePort = localUri ? Number(localUri[1]) : null;
const localPath = relative => fileURLToPath(new URL('../.local-db/' + relative, import.meta.url));
let database;

function isListening() {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port: databasePort });
    const finish = available => { socket.destroy(); resolve(available); };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(350, () => finish(false));
  });
}

try {
  if (databasePort && !await isListening()) {
    await mkdir(localPath('data'), { recursive: true });
    const executable = process.env.MONGO_LOCAL_BINARY ||
      (process.platform === 'win32' ? localPath('bin/mongod.exe') : 'mongod');
    const log = localPath('mongod.log');
    database = spawn(executable, [
      '--dbpath', localPath('data'), '--bind_ip', '127.0.0.1', '--port', String(databasePort),
      '--logpath', log, '--logappend'
    ], { windowsHide: true, stdio: 'ignore' });
    let startupError;
    database.once('error', error => { startupError = error; });
    process.once('exit', () => { if (database.exitCode === null) database.kill(); });
    let ready = false;
    for (let attempt = 0; attempt < 120; attempt++) {
      if (startupError) throw new Error('Could not start MongoDB at ' + executable, { cause: startupError });
      if (database.exitCode !== null) break;
      if (await isListening()) { ready = true; break; }
      await delay(250);
    }
    if (!ready) throw new Error('MongoDB did not start. Check ' + log);
  }
  await import('./index.js');
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
