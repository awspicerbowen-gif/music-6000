/* MU/SIC 6000 settings. This is the only file you need to edit.
   Nothing in here is secret: the Client ID is meant to be public, and the login itself
   stays on the device that logged in. */

window.MUSIC6000 = {
  /* From your app at https://developer.spotify.com/dashboard. Leave empty for a demo unit. */
  clientId: 'd3e8e09eea53455b86f508b38d78e00e',

  /* Your country, as two letters. Spotify uses it to leave out songs that cannot be played here.
     The terminal does not ask Spotify for anything about your account, so it has to be told. */
  market: 'GB',

  /* Leave out songs Spotify marks as explicit. */
  blockExplicit: true,

  /* Play the music out of this screen itself, with nothing else running. This loads Spotify's own
     in-page player and asks for wider permission at login: see "Security" in the README.
     Off: the terminal is a remote control, and the music comes out of a speaker or the Spotify app.
     After turning it on, type LINK once more on each device. */
  playHere: true,

  /* Loudest the VOLUME command will go, 0 to 9. */
  maxVolume: 9,

  /* Key sounds as you type. SOUND OFF silences everything; this turns off only the keys. */
  keyClicks: true,

  /* The recorded sounds: real period hardware, cut from public-domain recordings (sounds/CREDITS.md).
     Make this '' to have every sound synthesised instead. */
  soundPack: 'sounds/pack.json',

  /* The screen saver: the two letters on the turning block, and the name underneath. */
  logoLetters: 'LE',
  logoName: 'L.E. SPICER CORP',

  /* Back to standby after this many minutes without typing. 0 means never. The music carries on. */
  sleepAfterMinutes: 15,

  /* Ask the device not to dim or lock while the terminal is awake. */
  keepAwake: true,

  /* Show an on-screen keyboard, for when no keyboard is connected. */
  screenKeys: false,
};
