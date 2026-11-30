/* MU/SIC 6000 settings. This is the only file you need to edit.
   Nothing in here is secret: the Client ID is meant to be public, and the login itself
   stays on the device that logged in. */

window.MUSIC6000 = {
  /* From your app at https://developer.spotify.com/dashboard. Leave empty for a demo unit. */
  clientId: '',

  /* Leave out songs Spotify marks as explicit. */
  blockExplicit: true,

  /* Loudest the VOLUME command will go, 0 to 9. */
  maxVolume: 9,

  /* Key sounds as you type. SOUND OFF silences everything; this turns off only the keys. */
  keyClicks: true,

  /* Back to standby after this many minutes without typing. 0 means never. The music carries on. */
  sleepAfterMinutes: 15,

  /* Ask the device not to dim or lock while the terminal is awake. */
  keepAwake: true,

  /* Show an on-screen keyboard, for when no keyboard is connected. */
  screenKeys: false,
};
