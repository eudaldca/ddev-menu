NAME=ddev-menu
DOMAIN=eudald.me
UUID=ddevmenu@$(DOMAIN)
TS_SOURCES=$(wildcard *.ts) $(shell find src -type f -name '*.ts')
STYLESHEET_SOURCES=$(wildcard resources/css/*.scss)

.PHONY: all pack install clean

all: dist/extension.js dist/prefs.js dist/schemas/gschemas.compiled

dev: install
	EXT='$(UUID)'; SYSTEM="$$(gnome-extensions list --system --enabled)"; ENABLED="[$$(printf '%s\n%s\n' "$$SYSTEM" "$$EXT" | awk 'NF&&!seen[$$0]++ {printf "%s'\''%s'\''", sep, $$0; sep=", "}')]" ; TMP="$$(mktemp -d)"; dbus-run-session -- env XDG_CONFIG_HOME="$$TMP" GSETTINGS_BACKEND=keyfile ENABLED="$$ENABLED" bash -c 'gsettings set org.gnome.shell disable-user-extensions false; gsettings set org.gnome.shell enabled-extensions "$$ENABLED"; exec gnome-shell --nested --wayland'; rm -rf "$$TMP"

node_modules/.package-lock.json: package.json
	npm install

dist/extension.js dist/prefs.js resources/css/stylesheet.css resources/css/stylesheet-dark.css: node_modules/.package-lock.json $(TS_SOURCES) $(STYLESHEET_SOURCES)
	npm run build

dist/schemas/gschemas.compiled: schemas/org.gnome.shell.extensions.ddevmenu.gschema.xml Makefile
	@mkdir -p dist/schemas
	cp $< dist/schemas/
	glib-compile-schemas --strict dist/schemas

$(NAME).zip: dist/extension.js dist/prefs.js dist/schemas/gschemas.compiled metadata.json resources/css/stylesheet.css resources/css/stylesheet-dark.css resources/icons/ddev-mark.svg Makefile
	@cp metadata.json dist/
	@cp resources/css/stylesheet.css dist/stylesheet.css
	@cp resources/css/stylesheet-dark.css dist/stylesheet-dark.css
	@cp -r resources/icons dist/
	@(cd dist && zip ../$(NAME).zip -9r .)

pack: $(NAME).zip

install: $(NAME).zip
	gnome-extensions install --force $(NAME).zip

clean:
	@rm -rf dist node_modules $(NAME).zip
