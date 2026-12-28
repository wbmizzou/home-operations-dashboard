# Home Operations Dashboard

Track projects, improvements and maintenance on our house. Next.js + Tailwind, Supabase (auth + Postgres), deployed on Vercel. Theme: *Sylvan Ramble*.

## Setup
1. Copy `.env.example` to `.env.local` and fill in the Supabase anon/publishable key.
2. `npm install && npm run dev`
3. Database schema lives in `supabase/migrations/`. Apply changes only through new migration files (`supabase db push`), so production always matches the repo.

## Access model
Anyone can sign up and start their own household. Row-level security limits every signed-in user to their own household's data.
- **Joining:** a household's invite code is 12 characters, works for one person, and expires after 14 days. Repeated wrong guesses are throttled.
- **Owners vs members:** only the owner can rename the household, make a new invite code, remove members, or delete a project forever (from Recently deleted). Everyone else's deletes wait 30 days.
- **Two-step sign-in:** optional per person (Settings). Once it's on, a password-only session can't read or change any data.
- **Activity log:** joins, removals, renames, new codes, deletes and restores show in Settings → Recent activity.

## Supabase settings (dashboard, not in code)
- Authentication → Sign In / Providers → Email: **Confirm email** on, **minimum password length 8+**, **Prevent use of leaked passwords** on.
- Authentication → URL Configuration → Redirect URLs: add `https://<your-site>/auth/confirm` (where the sign-up confirmation email lands). Without it, links fall back to the Site URL, which the app also handles.
- Authentication → Multi-Factor: **TOTP** enabled (on by default).
- Authentication → Attack Protection: consider CAPTCHA (Turnstile/hCaptcha) if spam sign-ups appear.

## Vercel
Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `CRON_SECRET` (any long random string; Vercel Cron sends it to `/api/keepalive`) as environment variables, then import this repo.

Also set `SUPABASE_SECRET_KEY` (Supabase → Project Settings → API Keys → a *secret* key), for Production only and marked Sensitive. It bypasses row-level security, so never give it a `NEXT_PUBLIC_` name.

**Daily clean-up:** `/api/keepalive` permanently removes projects that sat in Recently deleted for 30 days, then any stored photo or quote document that nothing points to any more (from deleted projects, properties and accounts, or failed uploads). Files are left alone for their first day. It needs both `CRON_SECRET` and `SUPABASE_SECRET_KEY`; without them it only keeps the database awake.

In Supabase > Authentication > URL Configuration, add the Vercel URL as the Site URL.

## Multiple properties
One account can belong to several properties (a main house, a vacation home, a rental). Each property is its own household with its own members, invite code, categories, statuses and priorities. Tap the property name (dashboard header, or the sidebar on desktop) to switch, or add another under **Add a property**. The database keeps one *active* property per person, and every row-level rule shows only that one. You can leave a property while you belong to another; the last member leaving deletes it.

## Project types
Every project is an **Improvement** (one-off work that adds value) or **Upkeep** (maintenance and repairs). Anything that repeats is always Upkeep, enforced in the database. Projects shows improvements by default; Upkeep shows recurring tasks and one-time repairs. Only completed improvements count toward *Invested in the cottage*.

## Quotes
Each project has a **Quotes** card for comparing contractor bids (contractor, amount, date, notes). The lowest is flagged, and accepting one copies its amount into the project's *Quoted $*. One accepted quote per project. Each quote can carry one document (PDF, JPEG or PNG, up to 10 MB), stored in the private `quote-files` bucket.

## Priorities
P1 Protect the house · P2 Prevent deterioration · P3 Restore the landscape · P4 Improve enjoyment · P5 Longer-term upgrades
