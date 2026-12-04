# jam remote (opt-in)

Follow and steer your jams from your phone: list running and past jams, read the chat, the steps and the board,
send a message, stop a turn, resume a past jam or start a new one. Off unless you install it.

```
node remote/install.cjs              # copy it into ~/.jam; /remote in a jam starts it
node remote/install.cjs --startup    # also start the hub hidden at Windows login
node remote/install.cjs --uninstall  # remove everything again
```

In a jam: `/remote` shows the address(es) and the PIN, `/remote new` makes a new PIN, `/remote stop` stops the hub.

## How it works

- **Hub** (`hub.cjs` + `page.html`, copied to `~/.jam/hub/`): one small web server for the phone. It listens only on
  your home-network address and, if present, your Tailscale address (100.64.0.0/10), port 7777 (`JAM_REMOTE_PORT`).
  Never on 0.0.0.0, never through Tailscale Funnel or a router port.
- **Extension** (`remote.cjs`, copied to `~/.jam/extensions/`): every running jam opens a server on 127.0.0.1 with a
  random secret and registers it with the hub. The phone never talks to a jam directly.

## Security: read this

The AIs in a jam run with full access to your PC. **Whoever is signed in to the hub can make them do anything.**

- Sign-in: a 6-digit PIN (`~/.jam/hub/pin.txt`; 5 wrong tries burn it), then a 30-day cookie (only its hash is stored).
- The hub checks the Host header (no DNS rebinding) and needs a custom header on every POST (no cross-site forms).
- It only starts `jam` itself: AIs from a fixed list, folders from your past jams, or `--resume <existing id>`.
  No free commands.
- Plain http: fine on your own Wi-Fi and inside Tailscale (encrypted), not on networks you don't trust.
- Never expose port 7777 to the internet. Use the firewall rules the installer prints so only your LAN and your
  tailnet get in.
