interface OAuthToken {
  access_token: string;
}

interface OAuthProfile {
  id: string;
  username?: string;
  name?: string;
}

export interface ThreadsOAuthClient {
  exchangeCode(code: string): Promise<OAuthToken>;
  getProfile(accessToken: string): Promise<OAuthProfile>;
}

export interface ThreadsConnectionWriter {
  saveThreadsConnection(input: {
    accountId: string;
    accountName: string;
    accessToken: string;
    scopes: string;
    metadata: Record<string, unknown>;
  }): unknown;
}

export function validateOAuthState(expectedState: string | undefined, receivedState: string): void {
  if (!receivedState || receivedState !== expectedState) {
    throw new Error("Invalid OAuth state");
  }
}

export async function completeThreadsOAuth(
  input: {
    code: string;
    expectedState: string | undefined;
    receivedState: string;
    scopes: string;
  },
  threads: ThreadsOAuthClient,
  connections: ThreadsConnectionWriter
): Promise<void> {
  if (!input.code) {
    throw new Error("Missing code");
  }
  validateOAuthState(input.expectedState, input.receivedState);

  const token = await threads.exchangeCode(input.code);
  const profile = await threads.getProfile(token.access_token);
  connections.saveThreadsConnection({
    accountId: profile.id,
    accountName: profile.username || profile.name || profile.id,
    accessToken: token.access_token,
    scopes: input.scopes,
    metadata: { ...profile }
  });
}
