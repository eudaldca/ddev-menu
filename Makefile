NAME=ddev-menu
DOMAIN=eudald.me
UUID=ddevmenu@$(DOMAIN)
TS_SOURCES=$(wildcard *.ts) $(shell find src -type f -name '*.ts')
STYLESHEET_SOURCES=$(wildcard resources/css/*.scss)
STYLESHEET_OUTPUTS=resources/css/stylesheet.css resources/css/stylesheet-light.css resources/css/stylesheet-dark.css
ICON_SOURCES=$(wildcard resources/icons/*.svg)
LICENSE_SOURCE=LICENSE.txt
TRADEMARKS_SOURCE=TRADEMARKS.md
PO_FILES=$(wildcard po/*.po)
MO_FILES=$(patsubst po/%.po,dist/locale/%/LC_MESSAGES/$(NAME).mo,$(PO_FILES))
SCHEMA_SOURCE=schemas/org.gnome.shell.extensions.ddevmenu.gschema.xml

.PHONY: all pack install clean pot $(NAME).zip

all: dist/extension.js dist/prefs.js dist/schemas/$(notdir $(SCHEMA_SOURCE)) $(MO_FILES)

dev: install
	EXT='$(UUID)'; SYSTEM="$$(gnome-extensions list --system --enabled)"; ENABLED="[$$(printf '%s\n%s\n' "$$SYSTEM" "$$EXT" | awk 'NF&&!seen[$$0]++ {printf "%s'\''%s'\''", sep, $$0; sep=", "}')]" ; SHELL_MAJOR="$$(gnome-shell --version | awk '{print int($$NF)}')"; SHELL_MODE=--nested; if [ "$$SHELL_MAJOR" -ge 49 ]; then SHELL_MODE=--devkit; fi; TMP="$$(mktemp -d)"; dbus-run-session -- env XDG_CONFIG_HOME="$$TMP" GSETTINGS_BACKEND=keyfile ENABLED="$$ENABLED" SHELL_MODE="$$SHELL_MODE" bash -c 'gsettings set org.gnome.shell disable-user-extensions false; gsettings set org.gnome.shell enabled-extensions "$$ENABLED"; exec gnome-shell "$$SHELL_MODE" --wayland'; rm -rf "$$TMP"

node_modules/.package-lock.json: package.json package-lock.json
	npm ci

dist/extension.js dist/prefs.js $(STYLESHEET_OUTPUTS): node_modules/.package-lock.json $(TS_SOURCES) $(STYLESHEET_SOURCES)
	npm run build

dist/schemas/$(notdir $(SCHEMA_SOURCE)): $(SCHEMA_SOURCE) Makefile
	@mkdir -p dist/schemas
	glib-compile-schemas --strict --dry-run schemas
	cp $< dist/schemas/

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

$(NAME).zip: node_modules/.package-lock.json $(TS_SOURCES) $(STYLESHEET_SOURCES) $(SCHEMA_SOURCE) $(PO_FILES) metadata.json $(ICON_SOURCES) $(LICENSE_SOURCE) $(TRADEMARKS_SOURCE) Makefile
	@set -eu; \
	PACKAGE_DIR="$$(mktemp -d)"; \
	STAGE_DIR="$$PACKAGE_DIR/stage"; \
	trap 'rm -rf "$$PACKAGE_DIR"' 0 1 2 15; \
	mkdir -p "$$STAGE_DIR/icons" "$$STAGE_DIR/schemas"; \
	./node_modules/.bin/tsc --outDir "$$STAGE_DIR"; \
	./node_modules/.bin/sass --no-source-map resources/css/stylesheet.scss "$$STAGE_DIR/stylesheet.css"; \
	./node_modules/.bin/sass --no-source-map resources/css/stylesheet.scss "$$STAGE_DIR/stylesheet-light.css"; \
	./node_modules/.bin/sass --no-source-map resources/css/stylesheet-dark.scss "$$STAGE_DIR/stylesheet-dark.css"; \
	cp metadata.json "$$STAGE_DIR/"; \
	cp $(LICENSE_SOURCE) "$$STAGE_DIR/"; \
	cp $(TRADEMARKS_SOURCE) "$$STAGE_DIR/"; \
	cp $(ICON_SOURCES) "$$STAGE_DIR/icons/"; \
	cp $(SCHEMA_SOURCE) "$$STAGE_DIR/schemas/"; \
	glib-compile-schemas --strict --dry-run "$$STAGE_DIR/schemas"; \
	for PO_FILE in $(PO_FILES); do \
		LOCALE_NAME="$${PO_FILE#po/}"; \
		LOCALE_NAME="$${LOCALE_NAME%.po}"; \
		LOCALE_DIR="$$STAGE_DIR/locale/$$LOCALE_NAME/LC_MESSAGES"; \
		mkdir -p "$$LOCALE_DIR"; \
		msgfmt --check --output-file="$$LOCALE_DIR/$(NAME).mo" "$$PO_FILE"; \
	done; \
	(cd "$$STAGE_DIR" && zip -9r "$$PACKAGE_DIR/$(NAME).zip" .); \
	mv "$$PACKAGE_DIR/$(NAME).zip" "$(CURDIR)/$(NAME).zip"

pack: $(NAME).zip

install: $(NAME).zip
	gnome-extensions install --force $(NAME).zip

clean:
	@rm -rf dist node_modules $(NAME).zip

-include Makefile.local
