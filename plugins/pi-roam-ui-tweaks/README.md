# Pi Roam UI tweaks

Adds the commands **Toggle terminal pane** (`pi-roam-ui-tweaks.toggle`), **Toggle files pane**
(`pi-roam-ui-tweaks.toggle-files`), **Toggle changes pane** (`pi-roam-ui-tweaks.toggle-changes`), **Next session**
(`pi-roam-ui-tweaks.next-session`) and **Previous session** (`pi-roam-ui-tweaks.previous-session`) to the Coding app.
Toggle terminal pane closes the session area's Terminals pane if it is open, or opens it if it is not; when the
session has no terminal yet, opening the pane also makes a new one there, as the pane's New terminal button does (where
the session works and the person may use its machine). Toggle files pane and toggle changes pane close their pane if it is
open in the session area, or open it if it is not. The session commands cycle through every session the person has a
role in, across projects, newest activity first and wrapping at the ends. The keys themselves are set in the Pi's
`keybindings.json`.

## Close terminal on success

**Your settings → Preferences → Terminals → Close terminal on success** (on by default) closes a terminal whose
program exits with code 0, as Ctrl+D in its shell; a program exiting with another code stays in the list to read.

## Terminal font

**Your settings → Terminal font** (under Your preferences) sets the terminals' font on the device that runs Pi Desktop
or the browser: a font installed on that device, or several separated by commas (for example
`CartographCF Nerd Font, Symbols Nerd Font Mono`), so the terminal draws the Nerd Font symbols its programs print.
Empty keeps Pi Roam's own font (Niphra Mono). The value is kept per person and device in the browser's storage, so
another device is not changed, and the terminals already open follow the change.
