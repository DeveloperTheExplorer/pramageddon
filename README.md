# PRAMAGEDDON — Norwegian Nap Arcade

A low-poly, Overcooked-style Norwegian babysitting game starring **Inger** (and **Nora** in co-op) in **Gjerdrum**. The babies are asleep outside in their prams. Keep them that way for as long as you can.

**Play:** https://developertheexplorer.github.io/pramageddon/

## The arcade loop

There are no shifts or finish lines now. Every run is one endless arcade attempt:

- Start with **two prams**. A third arrives at about **0:42**, a fourth at **1:38**, and the fifth at **2:45**.
- As the run heats up, needs bite faster, calm periods get shorter, foxes get bolder, and the music speeds up and adds layers.
- Crying drains **Neighbourhood Peace**. At zero, the run ends and your score goes on the board.
- **Crib already full?** Put the crying baby back in their own pram with **E** (or **Q** while beside it), then come back when the crib is free. The game now marks that pram and gives you a clear return prompt, so a full crib can never leave you stuck holding a baby.
- **Escapees!** Calm pram babies and crib babies sometimes climb out and waddle off. They get an alarm marker, a moving off-screen locator, and a countdown on their pram card. Catch them with **E** before they leave Gjerdrum. If they get away, you lose **28 Peace** and that pram is lost for the run.
- Throwing is manual: face a pram/crib and watch the ground arrow. It turns **mint** when you are aimed at a valid target, red when you are not. `R` or **THROW** sends whatever is in Inger's hands in that direction. Miss a baby throw and the run ends immediately.
- **Dash** with `Shift` or the lightning button (or double-tap the joystick) to cross the yard.
- **Bottle warmer:** a persistent HUD bar shows the warming countdown from anywhere, then flips to **READY · E**. The floating station icon is hidden while the warmer is in use so it never covers the bottle or progress bar.

## Two-player co-op — no game server

Click **PLAY CO-OP** on the title screen. One player hosts; the other joins directly from their own browser.

1. **Host Session** creates a compact invite link and a short `P2O-…` code (about 150 characters, not the raw WebRTC SDP).
2. Send either one to the other player.
3. The guest opens the link (or pastes the code) and taps **Make Answer Code**; the answer is a matching `P2A-…` code.
4. Send the answer code back. The host pastes it and taps **Connect**.
5. When both browsers show **connected**, the host taps **Start Co-op Run**.

How it works:

- The **host's browser owns the simulation**, prams, score, timer, and results.
- The guest sends movement and action input over a direct **WebRTC DataChannel**, and renders snapshots from the host.
- Inger and Nora each have their own carry slot, aim direction, dash, throw, and catch. The yard, peace bar, combo, and score are shared.
- When the run ends, the host can submit the shared score to the leaderboard and start another run; the guest follows. The guest can leave from the co-op result screen.
- Codes describe only the ICE credentials, fingerprint, setup role, and two useful candidates (LAN + public path).
- A valid invite/answer is a `P2O-`/`P2A-` code of about **142 characters**. If a huge old-format code appears, refresh both tabs so both are on the latest build. If the direct connection does not open within about 20 seconds, the host can tap **MAKE A NEW INVITE**.
- Only a public **STUN** server is used for address discovery. There is deliberately **no game server and no TURN relay**. Most home networks connect fine, but very strict/corporate/mobile-carrier NATs can refuse a direct peer connection.

![Two-player co-op in Gjerdrum](docs/coop.png)

![Co-op on a phone](docs/coop-mobile.png)

## Leaderboard

Scores are saved locally on the device automatically. On the game-over screen you can put a name on the run and send it to the global **Gjerdrum board**:

- The global board is a free [DreamLo](https://dreamlo.com/) leaderboard. DreamLo is HTTP-only, so the HTTPS game talks to it through [Jina Reader](https://r.jina.ai/) as a proxy.
- If either remote service is unavailable, the leaderboard falls back to local scores and the game remains fully playable.
- The leaderboard is available from the title screen and the game-over screen.

## Controls

| Input | Action |
| --- | --- |
| `WASD` / arrow keys | Move and aim |
| `E` / `Space` | Pick up, give, tuck in, shoo |
| `Q` | Drop what you're holding |
| `Shift` | Dash |
| `R` | Throw in the direction your carer is facing |
| `Esc` / `P` | Pause (host-controlled in co-op) |
| `H` | Help |
| `M` | Mute |

On phones and tablets the game is portrait-first: virtual joystick, large `Q` / **THROW** / `E` buttons, a lightning dash button, a follow camera, off-screen pram locators, fullscreen, and notch-aware safe areas.

## Development

```bash
pnpm install
pnpm dev
pnpm build
pnpm preview
```

- **Three.js** — all geometry is procedural; no model or texture files.
- **Vite** — development and production builds.
- **Web Audio API** — all music and SFX are synthesized at runtime.
- **WebRTC DataChannel** — direct two-player co-op; no game server, only STUN for discovery.
- **DreamLo + Jina Reader** — optional global leaderboard, with a local-storage fallback.

![Pramageddon title](docs/title.png)

![Pramageddon gameplay](docs/gameplay.png)
