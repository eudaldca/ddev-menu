NAME=ddev-menu
DOMAIN=eudald.me
TS_SOURCES=$(wildcard *.ts) $(shell find src -type f -name '*.ts')

.PHONY: all pack install clean

all: dist/extension.js dist/prefs.js dist/schemas/gschemas.compiled

node_modules/.package-lock.json: package.json
	npm install

dist/extension.js dist/prefs.js: node_modules/.package-lock.json $(TS_SOURCES)
	npm run build

dist/schemas/gschemas.compiled: schemas/org.gnome.shell.extensions.ddevmenu.gschema.xml Makefile
	@mkdir -p dist/schemas
	cp $< dist/schemas/
	glib-compile-schemas --strict dist/schemas

$(NAME).zip: dist/extension.js dist/prefs.js dist/schemas/gschemas.compiled metadata.json resources/css/stylesheet.css resources/icons/ddev-mark.svg
	@cp -r metadata.json resources/* dist/
	@(cd dist && zip ../$(NAME).zip -9r .)

pack: $(NAME).zip

install: $(NAME).zip
	gnome-extensions install --force $(NAME).zip

clean:
	@rm -rf dist node_modules $(NAME).zip
