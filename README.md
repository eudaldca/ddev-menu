# DDEV Gnome menu

Inspired by Klemen's [ddevBar](https://klemens.ee/ddevbar/), this project creates a menu bar manager
for [DDEV](https://ddev.com/). This project is **not** affiliated with the DDEV foundation.

Project under heavy development, do not use yet.

When MOTD or sponsorship display is enabled, the extension reads DDEV's local
cache first. If the data is unavailable, it asks DDEV to retrieve the
corresponding data over the network without updating that cache.

# Local development

Build the Typescript and install the extension:

```shell
make install
```

Run a separate Wayland Shell session for faster testing. GNOME Shell 46–48
use nested mode:

```shell
dbus-run-session -- gnome-shell --nested --wayland
```

GNOME Shell 49 and newer use devkit mode:

```shell
dbus-run-session -- gnome-shell --devkit --wayland
```

The `make dev` target detects the installed Shell version and selects the
appropriate mode automatically. Alternatively, log out and log in again.

# Translations

The translation template is [`po/ddev-menu.pot`](po/ddev-menu.pot). To add a
language, initialize a PO file and translate its empty `msgstr` values:

```shell
msginit --input=po/ddev-menu.pot --locale=fr --output-file=po/fr.po
make
```

Run `make pot` after changing user-facing strings, then merge the updated
template into each existing translation:

```shell
msgmerge --update po/fr.po po/ddev-menu.pot
```

Translation catalogs are compiled and packaged automatically.

# License

This project is licensed under the Apache Licence 2.0. Read the licence file [here](LICENSE.txt).
