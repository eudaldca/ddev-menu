# DDEV Gnome menu

Inspired by Klemen's [ddevBar](https://klemens.ee/ddevbar/), this project creates a menu bar manager
for [DDEV](https://ddev.com/). This project is **not** affiliated with the DDEV foundation.

Project under heavy development, do not use yet.

# Local development

Build the Typescript and install the extension:

```shell
make install
```

Run a nested shell for faster testing:

```shell
dbus-run-session -- gnome-shell --nested --wayland
```

or log out and log in again.

# License

This project is licensed under the Apache Licence 2.0. Read the licence file [here](LICENSE.md).
