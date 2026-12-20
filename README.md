# Catering Ledger – web app

SKYFLY Catering Service's ledger, as a web app for the iPhone Home Screen.

**Open it:** https://santy504.github.io/ledger/ in Safari › Share › **Add to Home Screen**.

- Your books are not in this repository. They are saved in your Supabase project and shared only with
  the team the owner adds; they also stay on the phone, so the app opens at once and works offline.
- `config.js` holds the Supabase project address and its *publishable* key, which is meant to be public.
  Never put the secret / service_role key here.
- Every push to `main` puts the new version online (Actions › **Put the web app online**).
  Change `VERSION` in `sw.js` with each update so phones pick it up.

The iPhone app (built on GitHub's cloud Macs) lives in the private repository `catering-ledger-ios`.
