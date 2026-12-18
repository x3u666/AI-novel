import { createConnection } from 'node:net';

const host = '127.0.0.1';
const timeoutMs = 1800;
const webPort = process.env.PORT?.trim() || '3000';
const enginePort = process.env.NARRATOR_ENGINE_PORT?.trim() || '8765';

async function checkWeb() {
  const response = await fetch(`http://${host}:${webPort}/you-narrate`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  await response.body?.cancel();
  if (!response.ok) {
    throw new Error(`Next.js returned HTTP ${response.status}`);
  }
}

function checkEngine() {
  return new Promise((resolve, reject) => {
    const socket = createConnection({
      host,
      port: enginePort,
      signal: AbortSignal.timeout(timeoutMs),
    });
    socket.once('error', reject);
    socket.once('connect', () => {
      socket.destroy();
      resolve();
    });
  });
}

try {
  await Promise.all([checkWeb(), checkEngine()]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
