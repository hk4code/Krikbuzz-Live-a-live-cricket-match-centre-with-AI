import fs from 'node:fs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDB, disconnectDB } from '../server/config/db.js';

let mongod = null;

export function getLiveBaseUrl() {
  const raw = process.env.BASE_URL;
  return raw && raw.startsWith('http') ? raw : null;
}

function findLocalMongod() {
  const candidates = [
    process.env.MONGOMS_SYSTEM_BINARY,
    'C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe',
  ].filter(Boolean);

  return candidates.find((p) => fs.existsSync(p)) || undefined;
}

export async function startTestDB() {
  const systemBinary = findLocalMongod();
  mongod = await MongoMemoryServer.create(
    systemBinary ? { binary: { systemBinary } } : undefined,
  );
  await connectDB(mongod.getUri());
  return mongod;
}

export async function stopTestDB() {
  await disconnectDB();
  if (mongod) {
    await mongod.stop();
    mongod = null;
  }
}
