// Audio files live on disk under AUDIO_DIR. On Railway, attach a Volume and point AUDIO_DIR at it
// (for example /data/audio); without a volume, files are lost on every deploy.
import fs from 'fs/promises';
import path from 'path';

export function audioDir() {
  return process.env.AUDIO_DIR || path.resolve('data', 'audio');
}

export function extensionFor(mimeType = '') {
  if (mimeType.includes('webm')) return 'webm';
  if (mimeType.includes('ogg')) return 'ogg';
  if (mimeType.includes('mp4') || mimeType.includes('m4a') || mimeType.includes('aac')) return 'm4a';
  if (mimeType.includes('wav')) return 'wav';
  return 'webm';
}

function safeName(s) {
  return String(s).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'chunk';
}

export async function saveChunkFile({ clientChunkId, dateFolder, mimeType, buffer }) {
  const dir = path.join(audioDir(), safeName(dateFolder));
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${safeName(clientChunkId)}.${extensionFor(mimeType)}`);
  await fs.writeFile(file, buffer);
  return file;
}

export async function readChunkFile(filePath) {
  return fs.readFile(filePath);
}

export async function deleteChunkFile(filePath) {
  try { await fs.unlink(filePath); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
