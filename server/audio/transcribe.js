// Speech-to-text with OpenAI. The key comes from OPENAI_API_KEY (never in code).
// Model: OPENAI_TRANSCRIBE_MODEL, default gpt-4o-transcribe-diarize (speaker labels + timestamps).
// OpenAI has announced a shutdown date for that model; when it goes away, set OPENAI_TRANSCRIBE_MODEL
// to its replacement. Models without speaker labels return one segment for the whole chunk.
import { extensionFor } from './storage.js';

const URL = 'https://api.openai.com/v1/audio/transcriptions';

export function transcribeModel() {
  return process.env.OPENAI_TRANSCRIBE_MODEL || 'gpt-4o-transcribe-diarize';
}

// Turns the API response into [{ startSec, endSec, speaker, text }].
export function parseTranscription(json, chunkDurationSec) {
  if (Array.isArray(json?.segments) && json.segments.length) {
    return json.segments
      .filter((s) => (s.text || '').trim())
      .map((s) => ({
        startSec: Number(s.start) || 0,
        endSec: Number(s.end) || Number(s.start) || 0,
        speaker: s.speaker != null ? String(s.speaker) : null,
        text: String(s.text).trim(),
      }));
  }
  const text = (json?.text || '').trim();
  return text ? [{ startSec: 0, endSec: chunkDurationSec, speaker: null, text }] : [];
}

export async function transcribeBuffer(buffer, mimeType, chunkDurationSec) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error('OPENAI_API_KEY is not set');
  const model = transcribeModel();
  const diarize = model.includes('diarize');

  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimeType }), `chunk.${extensionFor(mimeType)}`);
  form.append('model', model);
  form.append('response_format', diarize ? 'diarized_json' : 'json');
  if (diarize) form.append('chunking_strategy', 'auto');

  const res = await fetch(URL, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form });
  const body = await res.text();
  if (!res.ok) {
    const err = new Error(`OpenAI ${res.status}: ${body.slice(0, 300)}`);
    err.permanent = res.status === 400 || res.status === 413 || res.status === 415;
    throw err;
  }
  return parseTranscription(JSON.parse(body), chunkDurationSec);
}
