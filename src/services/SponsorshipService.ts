import Gio from 'gi://Gio';

import {MessageService} from './MessageService.js';

export const DEFAULT_APPRECIATION_MESSAGE =
    'Join all the wonderful sponsors at https://ddev.com/sponsor 🚀';
export const DDEV_SPONSOR_URL = 'https://ddev.com/sponsor';

export class SponsorshipService extends MessageService {
    protected readonly cacheFileName = '.sponsorship-data';
    protected readonly fallbackMessage = DEFAULT_APPRECIATION_MESSAGE;
    protected readonly remoteDataType = 'sponsorship-data';

    protected extractMessage(data: Record<string, unknown>): string {
        const message = data.appreciation_message;
        if (typeof message !== 'string')
            throw new Error('DDEV sponsorship data has no appreciation_message');

        return message;
    }

    override async getMessage(
        executable: string,
        cancellable: Gio.Cancellable,
    ): Promise<string> {
        const message = await super.getMessage(executable, cancellable);
        return message.replaceAll('/', '/\u2060');
    }
}
