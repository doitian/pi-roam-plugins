# Pi Roam UI tweaks

Adds the commands **Toggle terminal pane** (`pi-roam-ui-tweaks.toggle`), **Next session**
(`pi-roam-ui-tweaks.next-session`) and **Previous session** (`pi-roam-ui-tweaks.previous-session`) to the Coding app.
Toggle terminal pane closes the session area's Terminals pane if it is open, or opens it if it is not; the session
commands cycle through the sessions directly below the current session's place, wrapping at the ends. The keys
themselves are set in the Pi's `keybindings.json`.
