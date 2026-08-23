import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _}
    from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class DdevMenuPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window: Pick<Adw.PreferencesDialog, 'add'>): Promise<void> {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage({
            title: _('DDEV menu'),
            iconName: 'network-server-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: _('Project discovery'),
            description: _('Projects are loaded from “ddev list --json-output”. Leave the executable blank to find “ddev” in PATH.'),
        });
        page.add(group);

        const binaryRow = new Adw.EntryRow({
            showApplyButton: true,
            title: _('DDEV executable'),
            text: settings.get_string('ddev-binary'),
        });
        binaryRow.connect('apply', () => {
            settings.set_string('ddev-binary', binaryRow.text.trim());
        });
        group.add(binaryRow);

        const appearanceGroup = new Adw.PreferencesGroup({
            title: _('Appearance'),
        });
        page.add(appearanceGroup);

        const iconStyles = ['color', 'monochrome'] as const;
        const configuredIconStyle = settings.get_string('menu-icon-style');
        const configuredIconStyleIndex = iconStyles.indexOf(
            configuredIconStyle as typeof iconStyles[number],
        );
        const iconStyleRow = new Adw.ComboRow({
            model: Gtk.StringList.new([
                _('Color'),
                _('Monochrome'),
            ]),
            selected: configuredIconStyleIndex === -1
                ? 0
                : configuredIconStyleIndex,
            subtitle: _('Choose the menu bar icon style.'),
            title: _('Menu bar icon'),
        });
        iconStyleRow.connect('notify::selected', () => {
            const iconStyle = iconStyles[iconStyleRow.selected];
            if (iconStyle !== undefined)
                settings.set_string('menu-icon-style', iconStyle);
        });
        appearanceGroup.add(iconStyleRow);

        const headerGroup = new Adw.PreferencesGroup({
            title: _('Menu header'),
        });
        page.add(headerGroup);

        for (const [key, title, subtitle] of [
            ['show-stop-all', _('Stop all projects'), _('Stop all DDEV projects')],
            ['show-poweroff', _('Power off DDEV'), _('Power off DDEV and stop all containers')],
        ] as const) {
            const row = new Adw.SwitchRow({
                title,
                subtitle,
            });
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            headerGroup.add(row);
        }

        const sponsorshipRow = new Adw.SwitchRow({
            title: _('Show sponsorship button'),
            subtitle: _('Show the DDEV sponsorship link and appreciation message.'),
        });
        settings.bind(
            'show-sponsorship',
            sponsorshipRow,
            'active',
            Gio.SettingsBindFlags.DEFAULT,
        );
        headerGroup.add(sponsorshipRow);

        const motdModes = [
            'banner',
            'notification',
            'temporary-notification',
            'off',
        ] as const;
        const configuredMotdMode = settings.get_string('motd-mode');
        const configuredMotdModeIndex = motdModes.indexOf(
            configuredMotdMode as typeof motdModes[number],
        );
        const motdRow = new Adw.ComboRow({
            model: Gtk.StringList.new([
                _('Banner'),
                _('Notification'),
                _('Temporary notification'),
                _('Off'),
            ]),
            selected: configuredMotdModeIndex === -1 ? 0 : configuredMotdModeIndex,
            subtitle: _('Choose how the message of the day is displayed.'),
            title: _('MOTD'),
        });
        motdRow.connect('notify::selected', () => {
            const mode = motdModes[motdRow.selected];
            if (mode !== undefined)
                settings.set_string('motd-mode', mode);
        });
        headerGroup.add(motdRow);

        const actionsGroup = new Adw.PreferencesGroup({
            title: _('Project submenu'),
            description: _('Choose which actions are shown for every project.'),
        });
        page.add(actionsGroup);

        for (const [key, title, subtitle] of [
            ['show-start-stop', _('Start or stop'), _('Start stopped projects or stop running projects.')],
            ['show-restart', _('Restart'), _('Restart running projects.')],
            ['show-xdebug', _('Xdebug'), _('Enable or disable Xdebug.')],
            ['show-open-site', _('Open site'), _('Open the project URL in the default browser.')],
            ['show-open-mailpit', _('Open Mailpit'), _('Open the project Mailpit URL.')],
            ['show-open-xhgui', _('Open XHGui'), _('Open XHGui when the service is running.')],
            ['show-open-terminal', _('Open in Terminal'), _('Open the project root in a terminal.')],
            ['show-open-files', _('Open in Files'), _('Open the project root in the file manager.')],
        ] as const) {
            const row = new Adw.SwitchRow({
                title,
                subtitle,
            });
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            actionsGroup.add(row);
        }

        window.add(page);
        return Promise.resolve();
    }
}
