export type DdevProject = {
    appRoot: string;
    mailpitUrl: string | null;
    name: string;
    nodejsVersion: string | null;
    primaryUrl: string | null;
    status: string;
    statusDescription: string;
};

export type DdevAction = 'start' | 'stop' | 'restart';

export type DdevProjectDetails = {
    database: string | null;
    nodejsVersion: string | null;
    phpVersion: string | null;
    primaryUrl: string | null;
    webserverType: string | null;
    xdebugEnabled: boolean | null;
    xhguiRunning: boolean;
    xhguiUrl: string | null;
};

export type JsonObject = Record<string, unknown>;
