# Mang Sueb-title

An AI-powered MP3 -> SRT subtitle generator, tuned for Bahasa Indonesia (EYD-style)
and Shopee-specific terminology, running on Gemini.

Your team needs no login or key of their own. The Gemini key stays on the
server and is never sent to the browser.

## How it works

1. The browser splits the MP3 into chunks of up to 5 minutes / 4 MB.
2. `/api/transcribe` sends each chunk to **Gemini Transcribe 1**, which returns
   every word with its own start and end time.
3. `/api/captions` sends the words to **Gemini 3.8 Flash**, which applies the
   language, capitalization and italics rules and chooses the line breaks. The
   timing always comes from step 2.

The style rules and the Shopee vocabulary are in `server/gemini.ts`.

## Run locally

**Prerequisites:** Node.js 22

1. `npm install`
2. Copy `.env.example` to `.env.local` and paste in a Gemini API key
   (create one at https://aistudio.google.com/apikey)
3. `npm run dev`

Checks: `npm test`, `npm run lint`, `npm run build`.

## Deploy (Vercel)

1. Create a **new** Gemini API key. Do not reuse a key that was ever deployed as
   `VITE_GEMINI_API_KEY`: it was visible in the public website's code.
2. In **Project Settings > Environment Variables**, add `GEMINI_API_KEY`, and
   delete `VITE_GEMINI_API_KEY`.
3. Redeploy.
4. Delete the old key in Google AI Studio.

Do **not** put an HTTP referrer (website) restriction on the new key. Requests
now come from the server, so Google would block them. Restrict the key to the
Gemini API instead.

`GEMINI_TRANSCRIBE_MODEL` and `GEMINI_TEXT_MODEL` optionally switch models
without a code change.

## Notes

- Only `.mp3` files up to 50 MB are supported (see `App.tsx`).
- The API only accepts requests from the site itself, but that is not a login:
  anyone who can open the site can use your quota. To limit access, turn on
  Vercel's Deployment Protection, and set a budget alert in Google Cloud.
