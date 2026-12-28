export type AccountUser = {
  user_id: string;
  nickname?: string | null;
  email: string | null;
  status: string | null;
};

export type AccountState = {
  desktopManaged?: boolean;
  canEditNickname?: boolean;
  localDesktopLogin?: boolean;
  /** Older workspace services may not report this; absent means default. */
  authServer?: {
    custom: boolean;
  } | null;
  signedIn: boolean;
  user: AccountUser | null;
  name: string;
  endpoint: {
    local: string | null;
    name: string | null;
    registered: boolean;
    uid: string | null;
    registeredAt: string | null;
    error: string | null;
  };
  external: {
    available: boolean | null;
    enabled: boolean;
    url: string | null;
  } | null;
  cache: {
    entries: number;
    updatedAt: number | null;
  };
  expiresAt: string | null;
  checkedAt: string | null;
  error: string | null;
  warning?: string | null;
  endpointRemoved?: boolean;
  message?: string | null;
};

export type UidLookup = {
  endpoint: string;
  uid: string | null;
  cached: boolean;
  source: string;
  at?: number | null;
};

export type AccountEndpoint = {
  endpoint: string;
  created_at: string | null;
  current: boolean;
  registered: boolean;
};

export type EndpointList = {
  endpoints: AccountEndpoint[];
};

export type EndpointDeleted = AccountState & {
  removed: string;
  local: boolean;
  deleted: boolean;
};

export type AccountWorkspace = {
  /** 10-character worktree hash used by the gateway and deep links. */
  workhash: string;
  title: string;
  /** Full gateway URL, or null when the host cannot build one. */
  url: string | null;
  deepLink: string;
};

export type AccountDevice = {
  endpoint: string;
  current: boolean;
  online: boolean;
  created_at: string | null;
  error: string | null;
  workspaces: AccountWorkspace[];
};

export type WorkspaceList = {
  signedIn: boolean;
  user_id: string | null;
  endpoint: string | null;
  gateway: string | null;
  devices: AccountDevice[];
  warning: string | null;
};
