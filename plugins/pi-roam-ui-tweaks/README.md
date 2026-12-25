# Pi Roam UI tweaks

Adds the commands **Toggle terminal pane** (`pi-roam-ui-tweaks.toggle`), **Next session**
(`pi-roam-ui-tweaks.next-session`) and **Previous session** (`pi-roam-ui-tweaks.previous-session`) to the Coding app.
Toggle terminal pane closes the session area's Terminals pane if it is open, or opens it if it is not; the session
commands cycle through the sessions directly below the current session's place, wrapping at the ends. The keys
themselves are set in the Pi's `keybindings.json`.

## Terminal font

**Your settings → Terminal font** (under Your preferences) sets the terminals' font on the device that runs Pi Desktop
or the browser: a font installed on that device, or several separated by commas (for example
`CartographCF Nerd Font, Symbols Nerd Font Mono`), so the terminal draws the Nerd Font symbols its programs print.
Empty keeps Pi Roam's own font (Niphra Mono). The value is kept per person and device in the browser's storage, so
another device is not changed, and the terminals already open follow the change.
