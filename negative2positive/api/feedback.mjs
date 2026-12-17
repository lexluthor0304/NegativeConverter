// Vercel serverless function: receives feedback from the app and files it as a
// GitHub issue. Attached images are committed to the orphan branch
// `feedback-assets` via the Contents API and embedded in the issue body.
// Requires env vars:
//   FEEDBACK_GITHUB_TOKEN  fine-grained PAT with Issues RW (+ Contents RW for images)
//   FEEDBACK_GITHUB_REPO   optional "owner/repo" override (defaults to the app repo)
//   FEEDBACK_ALLOW_LOCAL_ORIGINS  set to "1" to keep reflecting http://localhost:*
//                          origins in production CORS (needed only while testing the
//                          desktop app with `npm run tauri:dev`, which serves from
//                          http://127.0.0.1:4173 but posts to the production endpoint)
import { handleFeedback } from './_lib/feedback-service.mjs';

export default async function handler(req, res) {
  const allowLocalOrigins = process.env.VERCEL_ENV !== 'production'
    || process.env.FEEDBACK_ALLOW_LOCAL_ORIGINS === '1';
  const response = await handleFeedback(req, process.env, () => req.body, allowLocalOrigins);
  for (const [key, value] of response.headers) res.setHeader(key, value);
  res.status(response.status);
  if (response.body) res.json(await response.json());
  else res.end();
}
