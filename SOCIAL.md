# Nimbus accounts, reviews, chat and multiplayer

Nimbus Accounts, the Reviews panel on every window, Nimbus Chat and Nimbus Multiplayer run on a small
Cloudflare Worker named **`nimbus-social`** (folder `social/`). The Pages site forwards `/api/social/*` to it,
so the browser only ever talks to your own domain.

Accounts are optional. If the Worker isn't deployed, the rest of Nimbus OS works exactly as before. The new
apps say "Nimbus accounts aren’t set up on this server yet."

## How it fits together

```
browser ──► Cloudflare Pages (nimbus-os)
              │  static files: desktop, Nimbus Math, games, /social/*.js (the app code)
              │  dist/_worker.js: /api/social/*  ──service binding "SOCIAL"──►  Worker nimbus-social
              │                                                                 ├─ D1 "nimbus-social"  (DB)
              │                                                                 ├─ Durable Object UserHub  (HUB)
              │                                                                 └─ Durable Object GameRoom (ROOM)
```

| Cloudflare service | Used for |
|---|---|
| **Pages** (existing project `nimbus-os`) | The site. Its `_worker.js` passes `/api/social/*` to the Worker. |
| **Worker** `nimbus-social` | The API: sign-up and sign-in, profiles, reviews, chat, rooms, moderation, rate limits. |
| **D1** database `nimbus-social` | Accounts, sessions, reviews, conversations and messages, blocks, reports, the room list, rate-limit counters. |
| **Durable Object** `UserHub` | One per signed-in person: their live WebSocket for new messages, read receipts, invites and online status. |
| **Durable Object** `GameRoom` | One per game room: the only copy of the game state. It checks every move, runs turn timers and handles disconnects and cleanup. |
| **Cron trigger** (hourly) | Deletes expired sessions, old rate-limit rows and abandoned rooms. |

R2 isn't needed: profile pictures are resized in the browser to 160 px (under 48 KB) and stored in D1.
All of this fits the **Workers Free** plan. It uses SQLite-backed Durable Objects and the WebSocket
Hibernation API, so idle connections cost nothing.

## One-time setup

Run these from the repository root, signed in to the Cloudflare account that owns the Pages project.

1. **Sign in to Wrangler**:
   ```
   npx wrangler@4 login
   ```
2. **Create the database**, then paste the `database_id` it prints into `social/wrangler.toml`,
   replacing `00000000-0000-0000-0000-000000000000`:
   ```
   cd social
   npx wrangler@4 d1 create nimbus-social
   ```
3. **Create the tables** (migration `social/migrations/0001_init.sql`):
   ```
   npx wrangler@4 d1 migrations apply nimbus-social --remote
   ```
4. **Deploy the Worker.** This also creates both Durable Object classes and the hourly cron:
   ```
   npx wrangler@4 deploy
   ```
5. **Optional: add moderators.** Go to Cloudflare dashboard → Workers & Pages → `nimbus-social` → Settings →
   Variables and Secrets, and add a text variable `MODERATORS` = `yourusername` (comma-separated for several
   people). Create those accounts in Nimbus Accounts first. Moderators get a **Moderation** page in Nimbus
   Accounts.
6. **Connect the site to the Worker.** In the root `wrangler.toml`, remove the `# ` from these three lines
   and commit to `main`:
   ```toml
   [[services]]
   binding = "SOCIAL"
   service = "nimbus-social"
   ```
   Cloudflare Pages rebuilds and the apps go live. Only do this **after** step 4: Cloudflare won't deploy
   the site while the binding points at a Worker that doesn't exist. Until then, the site deploys normally
   and the new apps say accounts aren't set up yet.

There are **no secrets** to set. Passwords are hashed in the Worker. The browser never sees a key, database id
or credential. Sessions are random tokens in an HttpOnly cookie, and only their SHA-256 is stored.

### Later changes

- **Code in `social/src/`:** `cd social && npx wrangler@4 deploy`. The site doesn't need a redeploy.
- **New migration:** add `social/migrations/0002_….sql`, then `npx wrangler@4 d1 migrations apply nimbus-social --remote`.
- **App code in `public/social/`:** deploys with the site. When you change `social.js`, `chat.js` or `mp.js`,
  raise `?v=1` in `desktop.html` (the `import('/social/social.js?v=…')` line), `V` in `social.js` and the
  import line at the top of `chat.js` together, so browsers don't mix old and new files.

### Optional: deploy the Worker from GitHub automatically

Cloudflare dashboard → Workers & Pages → `nimbus-social` → Settings → Build → Connect to Git. Pick this
repository, set **Root directory** to `social` and **Deploy command** to `npx wrangler deploy`. Every push to
`main` then redeploys the Worker. Migrations still need running by hand, as in step 3.

## Run it locally

```
cd social
npm run migrate:local        # creates the local D1 tables (once)
npm run dev                  # Worker on http://127.0.0.1:8787
```
In a second terminal, from the repository root:
```
npm run build:pages
npx wrangler@4 pages dev dist --port 8788
```
Open http://127.0.0.1:8788, type `redirect`, and use the new apps. `wrangler pages dev` connects the `SOCIAL`
binding to the local Worker automatically. Put `MODERATORS="yourname"` in `social/.dev.vars` to test
moderation.

Tests:
```
cd social
npm test                     # 3,635 checks on the game rules (chess perft, Connect Four, Color Clash, blackjack)
node test/api.test.mjs       # 115 end-to-end checks against the local Worker (it must be running)
```
The API test signs up four users each run. Before running it again within an hour, clear the local rate
limits: `npx wrangler@4 d1 execute nimbus-social --local --command "DELETE FROM rate"`.

## What each part does

### Nimbus Accounts
- **Sign-up:** username (3–20 letters, numbers or `_`; availability is checked as you type), display name and
  password (8–128 characters, can't contain the username or be a very common password).
- **Sign-in:** "Keep me signed in" lasts 30 days and renews as you use it. Without it, the session ends when the
  browser closes or after 12 hours.
- **Profile:** display name, short bio, and an avatar: a symbol and color, or an uploaded picture.
- **Security:** change password (signs out every other device), sign out everywhere, and delete account
  (password required; removes the profile, reviews, conversations and sent messages).
- **Blocked people:** see and unblock.

### Reviews (every app window)
The ☆ button in each title bar opens the Reviews panel. It works for every app in `APPS`, including ones added
later, with no extra code. The panel shows:
- the average rating, number of reviews and a 1–5 histogram;
- your own review, which you can edit or delete;
- other people's reviews, which you can report.

Anyone can read reviews; only signed-in people can post. Each person gets one review per app.

### Nimbus Chat
- Search people by name or username, and open their profile (bio, online status, member since).
- **Live messages** over a WebSocket: new messages, read receipts ("Seen"), online/offline dots and
  "last seen".
- **Unread counts:** per conversation and on the taskbar icon, plus pop-up notifications when chat isn't
  in front.
- **Formatting:** `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``. Links open in the Nimbus browser.
- **Game invites:** "Invite to play" creates a private room and sends an invite card the other person can join
  from.
- **Safety:** block, report a person or a message, and delete a conversation for yourself (the other person
  keeps their copy).

### Nimbus Multiplayer
- **Lobby:** a quick match for each game, create a public or private room, join by 6-character code, a list of
  open rooms with player counts, and invite friends from your chats.
- **Chess:** full rules, checked on the server.
  - Checked: castling, en passant, promotion, check, checkmate, stalemate, the 50-move rule, threefold
    repetition, insufficient material.
  - Also: move list in standard notation, captured pieces, offer/accept draw, resign, rematch with colors swapped.
- **Connect Four:** gravity drops, win and draw detection, highlighted winning line, rematch.
- **Color Clash** (an original UNO-style game, 2–6 players):
  - Cards: color and number matching, Skip, Reverse, Draw Two, Wild, Wild Draw Four.
  - Draw-then-play-or-pass, and a 40-second turn timer.
  - The first player to empty their hand wins.
- **Blackjack** (1–5 players per table, virtual points only):
  - Everyone starts with 1,000 points. You're topped back up to 1,000 if you run out.
  - No real money, deposits or withdrawals exist anywhere.
  - Bets of 10–500; dealer peeks and stands on all 17s; blackjack pays 3:2; double down.
  - The table runs rounds automatically and pauses when nobody bets.
- **Server rules:**
  - The server deals the cards, checks every move and decides every result. Each player only receives what
    they're allowed to see: their own hand, never the dealer's hole card.
  - If you disconnect, your seat is held for 90 seconds. Reconnecting puts you straight back in.
  - Leaving a two-player game counts as a loss.
  - Empty rooms close after 10 minutes.

## Security and moderation

| Area | How it's handled |
|---|---|
| **Passwords** | PBKDF2-SHA256, 100,000 iterations, random salt per user, constant-time comparison. Unknown usernames take the same time as wrong passwords. |
| **Sessions** | `__Host-` cookie: HttpOnly, Secure, SameSite=Strict. The database only keeps a hash of the token. |
| **Cross-site requests** | Every request must come from your own origin (Origin/Sec-Fetch-Site checks). Every change also needs a custom header. Pages shown through the Nimbus proxy are refused, so a proxied site can't act as you. |
| **Rate limits** | Sign-up 20/hour per network. Sign-in 120/10 min per network and 10/15 min per account. Messages 20/min and 600/day. New conversations 5/hour for accounts under a day old (15/hour after). Also limits on reviews, reports, searches and room creation. |
| **Input** | Server-side validation and length limits. Invisible and direction-changing characters are removed. All SQL uses bound parameters. All text is escaped before display, and the formatting pass runs on already-escaped text. |
| **Content** | Slurs and threats are blocked, with lookalike spellings caught. Other swear words are masked. Spam checks catch repeats, ALL CAPS and repeated letters. New accounts can't post links for 10 minutes. Every 3 blocked messages means a 15-minute mute. |
| **Impersonation** | Usernames that look alike (`rn` vs `m`, `0` vs `o`, …) count as taken. Staff words are reserved. Display names can't copy another person's username. |
| **Reports** | Reviews with 3 reports are hidden automatically. A person reported by 3 others in a day is muted for an hour. Moderators can dismiss, delete, restore, mute for 24 h or delete the account. |
| **Privacy** | No email or real name is collected. Profiles show only what the person chose. Conversations are only visible to their two members; anyone else gets "not found". Blocked people can't message you or find you, and their reviews are hidden from you. |
| **Uploads** | Profile pictures are checked by file signature, limited to 48 KB, and served with a sandboxing Content-Security-Policy. |
