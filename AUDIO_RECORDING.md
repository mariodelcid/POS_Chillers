# Kiosk audio recording

Records conversations at the kiosk on the POS tablet, transcribes them with OpenAI,
links them to sales, and builds a daily summary at `/admin`.

## Railway setup (one time)
1. **Volume:** in the POS service, add a Volume mounted at `/data`.
2. **Variables:**
   - `ADMIN_PIN` – PIN for `/admin` (choose your own)
   - `ADMIN_SECRET` – any long random text (signs login sessions)
   - `RECORDER_KEY` – any long random text (lets the tablet upload audio)
   - `OPENAI_API_KEY` – your OpenAI key
   - `AUDIO_DIR=/data/audio`
   - optional: `OPENAI_TRANSCRIBE_MODEL` (default `gpt-4o-transcribe-diarize`),
     `OPENAI_SUMMARY_MODEL` (default `gpt-5-mini`), `AUDIO_JOBS=off` to pause background jobs.
3. Deploy. New tables are created automatically; existing data is not touched.

## On the tablet
1. Open `/admin`, log in, go to **Settings** → **Make this tablet the recorder**.
2. Allow the microphone. Plug in the USB-C mic first if you use one (or type part of its name in
   "Preferred mic name").
3. A red **REC** dot in the POS header shows it is recording. A number next to it = chunks waiting to upload.

## How it works
- 5-minute chunks, saved on the tablet first, uploaded when online. Silent chunks are stored but not transcribed.
- When the Square app opens for a card payment the current chunk is closed; recording resumes when the POS returns.
- Transcripts are linked to sales from 3 minutes before to 1 minute after each sale (configurable).
- Daily summary ~20 minutes after closing; or press **Generate now**. Export as CSV or print to PDF.
- Audio is deleted after 7 days (configurable). Transcripts are kept.
- Only logged-in admins can play audio or read transcripts; every view is in **Access log**.

## Tests
`npm test` – recording schedule, offline upload queue, sale matching, transcript parsing, auth, CSV.
