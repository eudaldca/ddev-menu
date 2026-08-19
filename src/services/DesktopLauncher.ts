import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

export class DesktopLauncher {
    private constructor() {}

    static openFolder(path: string): void {
        this.openUri(Gio.File.new_for_path(path).get_uri());
    }

    static openTerminal(workingDirectory: string): void {
        const candidates: Array<[string, ...string[]]> = [
            ['xdg-terminal-exec'],
            ['kgx', '--working-directory', workingDirectory],
            ['ptyxis', '--working-directory', workingDirectory],
            ['gnome-terminal', `--working-directory=${workingDirectory}`],
            ['x-terminal-emulator'],
        ];

        for (const [name, ...args] of candidates) {
            const executable = GLib.find_program_in_path(name);
            if (executable === null)
                continue;

            const launcher = new Gio.SubprocessLauncher({
                flags: Gio.SubprocessFlags.NONE,
            });
            launcher.set_cwd(workingDirectory);
            launcher.spawnv([executable, ...args]);
            return;
        }

        throw new Error(_('No supported terminal application was found'));
    }

    static openUri(uri: string): void {
        Gio.AppInfo.launch_default_for_uri(uri, null);
    }
}
