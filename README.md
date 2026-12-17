# Nimbus OS

A lightweight Windows 10–style desktop that runs in any browser: phones, old PCs, Chromebooks.
It includes games, a file system, custom wallpapers, and a built-in web proxy so websites open
inside the Browser window.

## Files

- `index.html` — the whole desktop (works on its own, without the proxy)
- `server.js` — hosts the desktop and runs the proxy (no dependencies)
- `package.json` — lets hosting services start the server with `npm start`

## Run it on your own computer

You need [Node.js](https://nodejs.org) 18 or newer.

```
node server.js
```

Then open http://localhost:8080. To use it from your phone on the same Wi-Fi, open
`http://<your computer's local IP>:8080` on the phone.

## Put it online (works on every device, anywhere)

Any host that runs Node works. For example, on Render:

1. Put these three files in a GitHub repository.
2. On render.com, create a **Web Service** from that repository.
3. Build command: *(leave empty)* — Start command: `npm start`.
4. Optional: add an environment variable `ACCESS_KEY` to require a password (see below).

Railway, Fly.io, Koyeb, or a VPS work the same way — run `npm start`; the server uses the
`PORT` environment variable automatically.

## Optional: lock it with an access key

Without a key, anyone with your link can browse through your server. Each visitor is limited to
900 proxied requests a minute (change it with `RATE_LIMIT`). To require a password, set `ACCESS_KEY`:

```
ACCESS_KEY=pick-a-long-password node server.js
```

The Browser app asks for the key once per device, then remembers it.

## What the proxy does and doesn't do

- Typed web addresses load through your server, so sites that normally refuse to be embedded
  open inside the Browser window. The address bar, back and forward follow along.
- Google searches use Google's own embeddable search page (Google blocks searches made from servers).
- The server refuses to open local or private network addresses, so it can't be used to reach
  devices on your network.
- On a public host, each proxied site runs isolated from Nimbus, so it can't read your saved
  files or notes. When you run the server on your own computer or home network, Chrome won't let
  isolated frames load from local addresses, so isolation is off there.
- Logins and sites with heavy bot protection (banks, some streaming and social sites) may not work
  through the proxy. Some sites rate-limit proxy traffic. Use the "Open it in a new tab" link for those.
