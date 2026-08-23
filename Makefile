NAME=ddev-menu
DOMAIN=eudald.me
UUID=ddevmenu@$(DOMAIN)
TS_SOURCES=$(wildcard *.ts) $(shell find src -type f -name '*.ts')
STYLESHEET_SOURCES=$(wildcard resources/css/*.scss)
STYLESHEET_OUTPUTS=resources/css/stylesheet.css resources/css/stylesheet-light.css resources/css/stylesheet-dark.css
ICON_SOURCES=$(wildcard resources/icons/*.svg)
PO_FILES=$(wildcard po/*.po)
MO_FILES=$(patsubst po/%.po,dist/locale/%/LC_MESSAGES/$(NAME).mo,$(PO_FILES))

.PHONY: all pack install clean pot

all: dist/extension.js dist/prefs.js dist/schemas/gschemas.compiled $(MO_FILES)

dev: install
	EXT='$(UUID)'; SYSTEM="$$(gnome-extensions list --system --enabled)"; ENABLED="[$$(printf '%s\n%s\n' "$$SYSTEM" "$$EXT" | awk 'NF&&!seen[$$0]++ {printf "%s'\''%s'\''", sep, $$0; sep=", "}')]" ; SHELL_MAJOR="$$(gnome-shell --version | awk '{print int($$NF)}')"; SHELL_MODE=--nested; if [ "$$SHELL_MAJOR" -ge 49 ]; then SHELL_MODE=--devkit; fi; TMP="$$(mktemp -d)"; dbus-run-session -- env XDG_CONFIG_HOME="$$TMP" GSETTINGS_BACKEND=keyfile ENABLED="$$ENABLED" SHELL_MODE="$$SHELL_MODE" bash -c 'gsettings set org.gnome.shell disable-user-extensions false; gsettings set org.gnome.shell enabled-extensions "$$ENABLED"; exec gnome-shell "$$SHELL_MODE" --wayland'; rm -rf "$$TMP"

node_modules/.package-lock.json: package.json
	npm install

dist/extension.js dist/prefs.js $(STYLESHEET_OUTPUTS): node_modules/.package-lock.json $(TS_SOURCES) $(STYLESHEET_SOURCES)
	npm run build

dist/schemas/gschemas.compiled: schemas/org.gnome.shell.extensions.ddevmenu.gschema.xml Makefile
	@mkdir -p dist/schemas
	cp $< dist/schemas/
	glib-compile-schemas --strict dist/schemas

dist/locale/%/LC_MESSAGES/$(NAME).mo: po/%.po
	@mkdir -p $(@D)
	msgfmt --check --output-file=$@ $<

po/$(NAME).pot: $(TS_SOURCES) po/static-strings.js po/POTFILES.in Makefile
	xgettext --from-code=UTF-8 --language=JavaScript --keyword=_ \
		--add-comments=TRANSLATORS --files-from=po/POTFILES.in \
		--package-name="DDEV menu" --package-version=1.0.0 \
		--msgid-bugs-address="https://github.com/eudaldca/ddev-menu/issues" \
		--sort-output --output=$@

pot: po/$(NAME).pot

$(NAME).zip: dist/extension.js dist/prefs.js dist/schemas/gschemas.compiled $(MO_FILES) metadata.json $(STYLESHEET_OUTPUTS) $(ICON_SOURCES) Makefile
	@cp metadata.json dist/
	@cp resources/css/stylesheet.css dist/stylesheet.css
	@cp resources/css/stylesheet-light.css dist/stylesheet-light.css
	@cp resources/css/stylesheet-dark.css dist/stylesheet-dark.css
	@cp -r resources/icons dist/
	@(cd dist && zip ../$(NAME).zip -9r .)

pack: $(NAME).zip

install: $(NAME).zip
	gnome-extensions install --force $(NAME).zip

clean:
	@rm -rf dist node_modules $(NAME).zip

-include Makefile.local
