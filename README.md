# MU/SIC 6000

A music terminal for children. It runs full screen on an iPad with a keyboard connected, looks and
sounds like a ship's computer from a 1970s science fiction film, and plays what they ask for on your
Spotify. To hear a song they type a command, then the song.

```
> PLAY
WHICH SONG?
SONG> YELLOW SUBMARINE
SEARCHING ARCHIVE .........
 1  YELLOW SUBMARINE          THE BEATLES
 2  YELLOW                    COLDPLAY
TYPE THE NUMBER OF YOUR SONG.
NUMBER> 1
LOADING YELLOW SUBMARINE
PLAYBACK STARTED.
```

It is a plain web page: no app store, no server of its own, nothing to install but a home-screen
icon. The look, the wording and every sound are original to this project; nothing is taken from any film.

## What you need

- **Spotify Premium.** Spotify only lets Premium accounts be controlled this way.
- **A keyboard connected to the iPad.** Everything is done from the keys. There is an on-screen
  keyboard for emergencies (`screenKeys` in `config.js`), off by default.
- **Somewhere for the music to come out**: any device that shows up in Spotify's own "Connect to a
  device" list. A speaker that is always on is the most dependable.

## Setting it up

### 1. Register the terminal with Spotify (five minutes, once)

1. Go to <https://developer.spotify.com/dashboard> and log in with the Spotify account that owns
   the Premium subscription.
2. **Create app.** Any name and description. Under "Which API/SDKs are you planning to use?" tick
   **Web API**.
3. Under **Redirect URIs** add both of these, exactly as written, trailing slash included:
   - `http://127.0.0.1:8888/` (for trying it on this Mac)
   - the address the iPad will open, once you have one (step 4), for example
     `https://your-name.github.io/music-6000/`
4. Save, then copy the **Client ID** from the app's settings page.

If the children will use a different Spotify account from the one that created the app, add that
account under **User Management** on the same page. Spotify allows five accounts per app.

### 2. Put the Client ID in `config.js`

```js
clientId: 'paste it here',
```

The Client ID is not a secret. The login itself is kept on the device that logged in and is never
written to any file here.

### 3. Try it on the Mac

```bash
npm start
```

Then open <http://127.0.0.1:8888/> (not `localhost`: Spotify refuses that name). Press any key,
type `LINK`, log in to Spotify, press any key again, and type `PLAY`.

### 4. Put it online for the iPad

The iPad needs an `https://` address. Any host that serves plain files will do: GitHub Pages,
Cloudflare Pages and Netlify all have free tiers. Upload the whole folder (the `test` and `tools`
folders are not needed). Nothing in it is private, and nobody else can use it to play music on
your account: they would have to log in as you.

Add the final address to the Redirect URIs in step 1.

### 5. Install it on the iPad

1. Open the address in Safari.
2. Share, then **Add to Home Screen**.
3. Open it from the home screen. It now runs full screen.
4. Press any key, type `LINK`, and log in to Spotify. This has to be done here, in the home-screen
   app, because it keeps its own storage separate from Safari.

To keep children inside the terminal, turn on **Guided Access** (Settings, Accessibility) and
triple-click the top button once the terminal is open. Leave keyboards enabled in its options.

## Using it

| Type | To |
|------|----|
| `PLAY` | Find a song and play it now. `PLAY YELLOW SUBMARINE` skips the question. |
| `QUEUE` | Play a song after the current one. |
| `PAUSE`, `RESUME` | Hold the music, carry on. |
| `SKIP` | Go to the next song. |
| `VOLUME 6` | Set loudness, 0 to 9. `LOUDER` and `QUIETER` also work. |
| `STATUS` | Show what is playing, where, and what is next. |
| `HELP`, `HELP 2` | List the commands. |

For grown-ups (`HELP 2`):

| Type | To |
|------|----|
| `SPEAKER` | Choose which speaker the music plays on. The choice is remembered. |
| `SOUND OFF`, `SOUND ON` | Silence the terminal's own sounds. Remembered. |
| `LINK`, `UNLINK` | Connect or disconnect Spotify. |
| `TEST` | Show every character and play every sound. |
| `CLEAR` | Wipe the screen. |
| `GOOD NIGHT` | Hold the music and go to standby. Any key wakes it. |

Keys: **Enter** sends the line. **Backspace** rubs out. **Esc** clears the line. **Up** and **Down**
bring back earlier commands, and move through a list when one is on screen (then **Enter** chooses).
When a list is showing, typing `0` cancels.

It is forgiving: `PLYA` gets "DID YOU MEAN PLAY?", and saying `PLEASE` is noticed.

## Settings (`config.js`)

| Setting | Default | What it does |
|---------|---------|--------------|
| `clientId` | empty | Your Spotify Client ID. Empty runs a demo unit with 30 pretend songs and no music. |
| `blockExplicit` | `true` | Leaves out songs Spotify marks as explicit. Spotify's marking is not perfect. |
| `maxVolume` | `9` | The loudest `VOLUME` will go. It cannot stop someone turning the speaker's own knob. |
| `keyClicks` | `true` | Key sounds as you type. |
| `sleepAfterMinutes` | `15` | Standby after this long without typing. The music carries on. `0` is never. |
| `keepAwake` | `true` | Asks the iPad not to dim while the terminal is awake. |
| `screenKeys` | `false` | Shows an on-screen keyboard. |
| `market` | empty | A two-letter country such as `'GB'`, if search results look wrong for your country. |

## Things worth knowing

- **One stream per account.** Spotify plays in one place at a time. If the children press play while
  you are listening somewhere else on the same account, your music stops. A Family plan with an
  account of their own avoids this; add that account under User Management and `LINK` with it.
- **The login lasts six months.** After that Spotify asks for it again: type `LINK`.
- **What plays after the song they chose** depends on your Spotify settings. With Autoplay on,
  Spotify carries on with similar songs; with it off, the music stops.
- **Some speakers set their own volume.** The iPad's own Spotify app is one. `VOLUME` says so.
- **Playing on the iPad itself** works, but only while the Spotify app is open in the background.
  If it has been closed, the terminal reports no speaker.
- **Sound.** The terminal's sounds are mixed in with other audio and obey the iPad's mute switch,
  so if it is silent, check that first. Some browsers will not start sound from a key press alone;
  the terminal then says "SOUND IS LOCKED. TAP THE SCREEN ONCE."
- **Spotify's rules for personal apps** have changed several times. This was built against the
  Web API reference as it stood on 30 November 2026.

## How it is built

No build step and no dependencies: `index.html` loads the files in `js/` as they are.

| File | What is in it |
|------|---------------|
| `js/glyphs.js` | The character set: 5x7 dot patterns, drawn by hand. |
| `js/tube.js` | The display. Text is painted on a canvas as raster scanlines with a glow layer. |
| `js/sound.js` | Every sound, synthesised in the browser. |
| `js/commands.js` | Reading a typed line: aliases, near-miss suggestions. |
| `js/app.js` | What each command does, the keys, standby and wake. |
| `js/spotify.js` | The Spotify link: login (PKCE, no secret) and the calls used. |
| `js/music-demo.js` | A pretend music service, used when there is no Client ID. |
| `style.css` | The housing, in a day and a night colour scheme that follow the device. |

Checks:

```bash
npm test
```

runs the logic and the Spotify link against hand-made replies (no browser, no network), and

```bash
npm run e2e
```

drives the real page in headless Chrome, by key presses only, against a stand-in Spotify
(`tools/mock-spotify.mjs`) that enforces the login handshake. Screenshots land in `tools/shots/`.
The stand-in follows Spotify's documentation; it has not been checked against a real account.
