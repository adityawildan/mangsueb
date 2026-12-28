# Mang Sueb-title

An AI-powered MP3 -> SRT subtitle generator, tuned for Bahasa Indonesia (EYD-style)
and Shopee-specific terminology, running on Gemini.

Your team opens the app with one shared passcode. The Gemini key stays on the
server and is never sent to the browser.

## How it works

1. The browser splits the MP3 into chunks of up to 5 minutes / 4 MB.
2. `/api/transcribe` sends each chunk to **Gemini Transcribe 1**, which returns
   every word with its own start and end time.
3. `/api/captions` sends the words to a Gemini text model, which fixes
   punctuation, chooses line breaks and lists the foreign words. The timing
   always comes from step 2.
4. The browser applies the fixed rules in code (`utils/style.ts`): standard
   spelling, capitals, italics and their exceptions, 12 words per line, and no line ending
   in a connector.

The text model's instructions and the Shopee vocabulary are in
`server/gemini.ts`.

## Run locally

**Prerequisites:** Node.js 22

1. `npm install`
2. Copy `.env.example` to `.env.local` and paste in a Gemini API key
   (create one at https://aistudio.google.com/apikey) and an `APP_PASSCODE`
3. `npm run dev`

Checks: `npm test`, `npm run lint`, `npm run build`.

## Deploy (Vercel)

1. Create a **new** Gemini API key. Do not reuse a key that was ever deployed as
   `VITE_GEMINI_API_KEY`: it was visible in the public website's code.
2. In **Project Settings > Environment Variables**, add `GEMINI_API_KEY`, and
   delete `VITE_GEMINI_API_KEY`.
3. Add `APP_PASSCODE`: at least 12 characters, ideally 4-5 random words. Without
   it the app refuses everyone.
4. Redeploy. Changed variables only apply to new deployments.
5. Delete the old key in Google AI Studio.

Do **not** put an HTTP referrer (website) restriction on the new key. Requests
now come from the server, so Google would block them. Restrict the key to the
Gemini API instead.

`GEMINI_TRANSCRIBE_MODEL` and `GEMINI_TEXT_MODEL` optionally switch models
without a code change. The default text model, Gemini 3.8 Flash, has a very small
free quota; use `gemini-3.5-flash-lite` with a free key.

## Team names and words

The **Rule Book** page lists the style rules and lets the team add names (exact
capitals, never italic) and foreign words (always italic).

Without storage, each browser keeps its own list. To share one list: in Vercel,
open **Storage**, create a free **Upstash Redis** database, connect it to this
project, and redeploy. Lists already saved in a browser move to the shared one
the next time that browser opens the Rule Book.

If you change a built-in rule, update `utils/style.ts`, `server/gemini.ts` and
the list in `components/RuleBook.tsx`.

## Notes

- Only `.mp3` files up to 50 MB are supported (see `App.tsx`).
- Entering the passcode signs a browser in for 30 days. To sign everyone out,
  change `APP_PASSCODE` and redeploy; do this when someone leaves the team.
- Capitals, spaces and quotes in the passcode are ignored. If a correct-looking
  passcode is refused, the Vercel function log shows how many characters were
  entered and expected.
- The passcode is shared, so the app cannot tell who used it. Set a budget alert
  in Google Cloud as a safety net.
