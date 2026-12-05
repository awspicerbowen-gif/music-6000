# MU/SIC 6000

A music terminal for children. It fills the whole screen of an iPad with a keyboard connected, looks
and sounds like a ship's computer from a 1970s science fiction film, and plays what they ask for on
your Spotify. To hear a song they type a command, then the song.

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
icon. The whole display is the tube; nothing is drawn around it.

When it rests, it shows a block of 3D pixels turning slowly, with a letter on each side (L, then E,
then each again) and a name underneath. Any key wakes it: the picture loses its horizontal hold for
a second and a half, tearing sideways while a bar of noise rolls down the tube, and the terminal's
own screen is written through the last of it. Devices set to reduce motion skip the tearing.

The sounds are real period hardware: an IBM keyboard, a CRT monitor switching on, a floppy drive, a
teletype, and tones and buzzers from the working libraries of Hollywood sound editors of the 1930s to
1980s. Every one is a public-domain recording, credited in [sounds/CREDITS.md](sounds/CREDITS.md).
Any sound without a recording is synthesised in the browser instead. The look and the wording are
made here. Nothing is taken from any film or game.

## What you need

- **Spotify Premium.** Spotify only lets Premium accounts be controlled this way.
- **A keyboard connected to the iPad.** Everything is done from the keys. There is an on-screen
  keyboard for emergencies (`screenKeys` in `config.js`), off by default.
- **Somewhere for the music to come out.** With `playHere` on in `config.js`, that is the iPad
  itself: the terminal is its own speaker and nothing else needs to be running. With it off, the
  terminal is a remote control, and the music comes out of any device in Spotify's own "Connect to
  a device" list.

## Setting it up

### 1. Register the terminal with Spotify (five minutes, once)

1. Go to <https://developer.spotify.com/dashboard> and log in with the Spotify account that owns
   the Premium subscription.
2. **Create app.** Any name and description. Under "Which API/SDKs are you planning to use?" tick
   **Web API**, and **Web Playback SDK** as well if the music is to come out of the iPad itself.
3. Under **Redirect URIs** add the address the iPad will open, exactly as written, trailing slash
   included, for example `https://your-name.github.io/music-6000/`. To try it on this Mac as well,
   also add `http://127.0.0.1:8888/`, and take that one out again when you have finished.
4. Save, then copy the **Client ID** from the app's settings page.

If the children will use a different Spotify account from the one that created the app, add that
account under **User Management** on the same page. Spotify allows five accounts per app.

### 2. Put the Client ID in `config.js`

```js
clientId: 'paste it here',
```

The Client ID is not a secret. The login itself is kept on the device that logged in and is never
written to any file here. Set `market` in the same file to your own country.

### 3. Try it on the Mac

```bash
npm start
```

Then open <http://127.0.0.1:8888/> (not `localhost`: Spotify refuses that name). Press any key,
type `LINK`, log in to Spotify, press any key again, and type `PLAY`.

### 4. Put it online for the iPad

The iPad needs an `https://` address. Any host that serves plain files will do: GitHub Pages,
Cloudflare Pages and Netlify all have free tiers. Upload the whole folder (the `test` and `tools`
folders are not needed). Read "Security" below before choosing where.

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
| `ALBUMS` | List an artist's albums, open one to see its songs, and play it from the song chosen. `ALBUMS QUEEN` skips the question. |
| `QUEUE` | Play a song after the current one. |
| `PAUSE`, `RESUME` | Hold the music, carry on. |
| `SKIP` | Go to the next song. |
| `VOLUME 6` | Set loudness, 0 to 9. `LOUDER` and `QUIETER` also work. |
| `STATUS` | Show what is playing, where, and what is next. |
| `HELP`, `HELP 2` | List the commands. |

For grown-ups (`HELP 2`):

| Type | To |
|------|----|
| `SPEAKER` | Choose which speaker the music plays on. The choice is remembered. With `playHere` on, the terminal is in the list as `THIS SCREEN`. |
| `SOUND OFF`, `SOUND ON` | Silence the terminal's own sounds. Remembered. The top line shows `MUTE`. |
| `VOICE`, `VOICE 1`, `VOICE 2` | Swap between two sets of sounds. Set 1 prints with a teletype and complains with a buzzer; set 2 is electronic. Remembered. |
| `LINK`, `UNLINK` | Connect or disconnect Spotify. |
| `TEST` | Show every character and play every sound. |
| `PLAYER` | With `playHere` on: report on this screen as a speaker, including the reason Spotify's player gave if music stopped by itself. |
| `CLEAR` | Wipe the screen. |
| `GOOD NIGHT` | Hold the music and go to the screen saver. Any key wakes it. |
| `LOGO` | Go to the screen saver and leave the music playing. |

Keys: **Enter** sends the line. **Backspace** rubs out. **Esc** clears the line. **Up** and **Down**
bring back earlier commands, and move through a list when one is on screen (then **Enter** chooses).
When a list is showing, typing `0` cancels. A list too long for the screen comes a page at a time:
`MORE` turns the page and `BACK` turns it back.

Albums go like this:

```
> ALBUMS
WHICH ARTIST?
ARTIST> QUEEN
SEARCHING ARCHIVE .........
ALBUMS BY QUEEN  1-11 OF 23
  1  GREATEST HITS                   1981
  2  JAZZ                            1978
 ...
TYPE A NUMBER. MORE SHOWS MORE.
NUMBER> 2
JAZZ  1-11 OF 13
  1  MUSTAPHA                       03:01
  2  FAT BOTTOMED GIRLS             04:16
 ...
NUMBER> 1
LOADING JAZZ
PLAYBACK STARTED.
12 MORE SONGS TO FOLLOW.
```

`ARTIST`, `OPEN ALBUMS` and `ALBUMS BY QUEEN` mean the same. Choosing a later song plays the album from
there to its end.

It is forgiving: `PLYA` gets "DID YOU MEAN PLAY?", and saying `PLEASE` is noticed.

The top line is the only fixed thing on screen. It shows what is playing and how far through, or
when idle whether the terminal is `READY`, `NOT LINKED` or a `DEMO`, the volume, and the time.

## Settings (`config.js`)

| Setting | Default | What it does |
|---------|---------|--------------|
| `clientId` | empty | Your Spotify Client ID. Empty runs a demo unit with 30 pretend songs and no music. |
| `market` | `'GB'` | Your country, two letters. Spotify uses it to leave out songs that cannot be played there. |
| `blockExplicit` | `true` | Leaves out songs Spotify marks as explicit, from search results and from albums. Spotify's marking is not perfect. |
| `playHere` | `true` | The music comes out of this screen itself. `false` makes the terminal a remote control for other speakers. After changing it to `true`, type `LINK` again on each device. |
| `maxVolume` | `9` | The loudest `VOLUME` will go. It cannot stop someone turning the speaker's own knob. |
| `keyClicks` | `true` | Key sounds as you type. |
| `soundPack` | `'sounds/pack.json'` | Where the recorded sounds are. Empty has every sound synthesised instead. |
| `logoLetters` | `'LE'` | The two letters on the screen saver's turning block. |
| `logoName` | `'L.E. SPICER CORP'` | The line under the block. Full stops are set close, so initials read as initials. |
| `sleepAfterMinutes` | `15` | Screen saver after this long without typing. The music carries on. `0` is never. |
| `keepAwake` | `true` | Asks the iPad not to dim while the terminal is awake. |
| `screenKeys` | `false` | Shows an on-screen keyboard under the tube. |

## Security

**What there is to protect.** One thing: the Spotify login kept on the iPad. Someone holding it
could control playback and see what is playing. They could not see a password, payment details,
or the account's name and email, because the terminal never asks Spotify for those. There is no
server and no secret anywhere in this project.

**What the page does about it.**

- It may load only its own files and talk only to Spotify. A content policy at the top of
  `index.html` enforces that in the browser: no fonts, images or analytics from anywhere else, no
  inline script, no building code from text. One piece of outside code is allowed, described next.
- Nothing from outside is ever turned into HTML or code. Song titles and the address bar are
  drawn on the tube as dots.
- A login reply is accepted only if it answers a request this terminal made (PKCE and a one-time
  state value). Anything else is thrown away without being sent anywhere.
- Opened inside another page's frame, it runs as a demo unit and leaves the account alone.
- It asks Spotify for playback control and nothing more, unless `playHere` is on.

`npm test` and `npm run e2e security` check each of these, so a later change cannot quietly undo them.

**What `playHere` costs.** Spotify's Web API carries no sound. For the music to come out of the
terminal itself, the page has to run Spotify's own in-page player, and that changes two things.

- **The page runs Spotify's code.** One script, and one hidden frame, from `sdk.scdn.co`, Spotify's
  address for that player. It is fetched only when `playHere` is on and the terminal is linked. It
  runs with the same reach as the terminal's own code, and Spotify can change it at any time, so the
  page is trusting Spotify here, which it already does with the account. The content policy allows
  that one address and no other.
- **The login is wider.** Spotify's player insists on three more permissions: to stream, and to
  read the account's email address and its subscription details. The terminal's own code never
  asks Spotify for the last two, and a test fails if it ever does. But a login taken from the iPad
  could now be used to read them, as well as to control playback.

Turning `playHere` off and typing `UNLINK` then `LINK` goes back to the narrow login.

**What it depends on, which the code cannot do for you.**

- **Whoever can change this repository controls what the iPad runs.** Protect the account it lives
  in: two-factor sign-in, no force-pushes to `main`, and no acting on issues or pull requests from
  strangers. An assistant or script with a login to that account can change the code just as you can.
- **A web address shares its storage.** Every site published under the same address (on GitHub
  Pages, every project of the same account) can read what the others have stored, this login
  included. Publish nothing there that runs code you do not trust, or give the terminal an address
  of its own.
- **Spotify's list of Redirect URIs** should hold only addresses in use. Take the `127.0.0.1` one
  out when you are not testing on the Mac.
- **To cut a terminal off:** `UNLINK` removes its copy of the login. To cancel the login at Spotify
  itself, open <https://www.spotify.com/account/apps/> and remove the app.

## Things worth knowing

- **One stream per account.** Spotify plays in one place at a time. If the children press play while
  you are listening somewhere else on the same account, your music stops. A Family plan with an
  account of their own avoids this; add that account under User Management and `LINK` with it.
- **The login lasts six months.** After that Spotify asks for it again: type `LINK`.
- **Albums are found by the artist's name.** The terminal takes the artist whose name is exactly
  what was typed, or failing that Spotify's first match, and says whose albums it is showing. It
  lists albums and compilations, newest first, fifty at most, and the first fifty songs of an album.
  An artist with no albums has their singles listed instead.
- **What plays after the song they chose** depends on your Spotify settings. With Autoplay on,
  Spotify carries on with similar songs; with it off, the music stops.
- **Some speakers set their own volume.** An iPad is one: its loudness is set with its own buttons,
  whichever way it is playing, and `maxVolume` cannot hold those back. `VOLUME` says so.
- **Playing on the iPad itself, with `playHere` on.** The terminal reports `SPEAKER ....... THIS
  SCREEN` when it starts up, and songs asked for there play there. The sound comes out of the iPad,
  or whatever speaker or headphones the iPad is connected to. It lasts only while the terminal is
  open and the screen is on, so the terminal keeps the iPad awake while music is playing, on the
  screen saver too, and lets it sleep once the music stops. Locking the iPad or leaving the app
  stops the music. While it is open, the terminal also appears in Spotify's own apps as a speaker
  called MU/SIC 6000. If it says `SPEAKER ....... NOT READY`, the line under it says why, and music
  can still be sent to any other speaker. If music stops by itself, the top line shows `SPEAKER
  FAULT` when Spotify's player has given up, and `PLAYER` prints what it said.
- **Playing on the iPad itself, with `playHere` off,** works only while the Spotify app is open in
  the background. If it has been closed, the terminal reports no speaker.
- **Sound.** The terminal's sounds are mixed in with other audio and obey the iPad's mute switch,
  so if it is silent, check that first. Some browsers will not start sound from a key press alone;
  the terminal then says "SOUND IS LOCKED. TAP THE SCREEN ONCE."
- **The iPad's own clock and battery strip** stays on top of home-screen web pages. The terminal
  keeps its text clear of it.
- **Spotify's rules for personal apps** have changed several times. This was built against the
  Web API reference as it stood on 30 November 2026.

## How it is built

No build step and no dependencies: `index.html` loads the files in `js/` as they are.

| File | What is in it |
|------|---------------|
| `js/glyphs.js` | The character set: 5x7 dot patterns, drawn by hand. |
| `js/tube.js` | The display. Text is painted on a canvas as raster scanlines with a glow layer. Also the interference shown when the picture changes over. |
| `js/saver.js` | The screen saver: a small 3D renderer that draws the turning block as dots on the tube's grid. |
| `js/sound.js` | Every sound: plays the recording if there is one, synthesises it if not. |
| `js/pack.js` | Reads the list of recordings, trusting nothing in it. |
| `sounds/` | The recordings (short clips, about 1.5 MB), `pack.json` saying which is which and how loud, and `CREDITS.md`. |
| `js/commands.js` | Reading a typed line: aliases, near-miss suggestions. |
| `js/app.js` | What each command does, the keys, standby and wake. |
| `js/spotify.js` | The Spotify link: login (PKCE, no secret) and the calls used. |
| `js/player.js` | This screen as a speaker: fetches Spotify's in-page player when `playHere` is on, and looks after it. |
| `js/music-demo.js` | A pretend music service, used when there is no Client ID. |
| `style.css` | The tube, and the optional keyboard deck. |

Checks:

| Run | What it does |
|-----|--------------|
| `npm test` | The logic, the Spotify link against hand-made replies, and the security rules. No browser, no network. |
| `npm run e2e` | Drives the real page in headless Chrome, by key presses only, against a stand-in Spotify that enforces the login handshake. Screenshots land in `tools/shots/`. |
| `npm run sounds` | Renders every sound without playing it, prints how loud each is, and writes them to `tools/shots/sounds.wav` to listen to. |
| `npm run pack` | Rebuilds the clips in `sounds/` from the original recordings. Those are large and not kept here: download them into `sounds/src/` from the links in `sounds/CREDITS.md`. Cut points and loudness targets are in `tools/make-pack.mjs`. |

The stand-in Spotify (`tools/mock-spotify.mjs`) follows Spotify's documentation; it has not been
checked against a real account. Spotify's in-page player is stood in for too, so the checks cover
everything around it but not whether real music comes out. That can only be heard on a real device.
