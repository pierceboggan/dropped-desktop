import * as fs from 'node:fs/promises';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

const authorizationEndpoint = 'https://www.strava.com/oauth/authorize';
const tokenEndpoint = 'https://www.strava.com/oauth/token';
const uploadEndpoint = 'https://www.strava.com/api/v3/uploads';

function assertToken(value) {
  if (
    !value ||
    typeof value.access_token !== 'string' ||
    typeof value.refresh_token !== 'string' ||
    !Number.isFinite(value.expires_at)
  )
    throw new Error('Saved Strava authorization is invalid. Reconnect Strava.');
  return {
    access_token: value.access_token,
    refresh_token: value.refresh_token,
    expires_at: value.expires_at,
  };
}

async function responseJson(response, action) {
  let value;
  try {
    value = await response.json();
  } catch {
    throw new Error(`Strava ${action} returned an invalid response.`);
  }
  if (!value || typeof value !== 'object')
    throw new Error(`Strava ${action} returned an invalid response.`);
  if (!response.ok) {
    const detail =
      typeof value.message === 'string' ? `: ${value.message}` : '';
    throw new Error(`Strava ${action} failed (${response.status})${detail}`);
  }
  return value;
}

export async function authorizeWithLoopback({ clientId, openExternal }) {
  const state = randomUUID();
  let finish;
  const result = new Promise((resolve) => {
    finish = resolve;
  });
  const fail = (error) => finish({ error });
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/callback') {
      response.writeHead(404).end('Not found.');
      return;
    }
    if (url.searchParams.get('state') !== state) {
      response.writeHead(400).end('Strava authorization state did not match.');
      fail(new Error('Strava authorization could not be verified.'));
      return;
    }
    const error = url.searchParams.get('error');
    const code = url.searchParams.get('code');
    if (error || !code) {
      response.writeHead(400).end('Strava authorization was not completed.');
      fail(new Error('Strava authorization was cancelled or denied.'));
      return;
    }
    response
      .writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      .end('Strava is connected. You can return to Dropped.');
    finish({ code });
  });
  const timeout = setTimeout(
    () => fail(new Error('Strava authorization timed out.')),
    5 * 60 * 1000,
  );
  timeout.unref();
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Unable to open the Strava authorization callback.');
    const redirectUri = `http://127.0.0.1:${address.port}/callback`;
    const authorization = new URL(authorizationEndpoint);
    authorization.search = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      approval_prompt: 'auto',
      scope: 'activity:write',
      state,
    }).toString();
    await openExternal(authorization.href);
    const outcome = await result;
    if (outcome.error) throw outcome.error;
    return { code: outcome.code, redirectUri };
  } finally {
    clearTimeout(timeout);
    await new Promise((resolve) => server.close(resolve));
  }
}

export function createStravaExport({
  enabled = false,
  clientId,
  clientSecret,
  tokenPath,
  openExternal,
  fetchImpl = fetch,
  authorize = authorizeWithLoopback,
}) {
  const active =
    enabled &&
    typeof clientId === 'string' &&
    clientId.length > 0 &&
    typeof clientSecret === 'string' &&
    clientSecret.length > 0;

  async function saveToken(token) {
    await fs.mkdir(path.dirname(tokenPath), { recursive: true, mode: 0o700 });
    const temporary = `${tokenPath}.${randomUUID()}.tmp`;
    const handle = await fs.open(temporary, 'wx', 0o600);
    let handleClosed = false;
    let saved = false;
    const failures = [];
    const closeHandle = async () => {
      if (handleClosed) return;
      handleClosed = true;
      await handle.close();
    };
    try {
      await handle.writeFile(JSON.stringify(token), 'utf8');
      await handle.sync();
      await closeHandle();
      await fs.rename(temporary, tokenPath);
      saved = true;
    } catch (error) {
      failures.push(error);
    }
    if (!saved) {
      try {
        await closeHandle();
      } catch (error) {
        failures.push(error);
      }
      try {
        await fs.unlink(temporary);
      } catch (error) {
        if (error.code !== 'ENOENT') failures.push(error);
      }
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) {
      throw new AggregateError(failures, failures[0].message, {
        cause: failures[0],
      });
    }
  }

  async function readToken() {
    try {
      return assertToken(JSON.parse(await fs.readFile(tokenPath, 'utf8')));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      if (error instanceof SyntaxError)
        throw new Error(
          'Saved Strava authorization is corrupt. Reconnect Strava.',
        );
      throw error;
    }
  }

  async function requestToken(parameters, action) {
    const response = await fetchImpl(tokenEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(parameters),
      signal: AbortSignal.timeout(30_000),
    });
    const value = await responseJson(response, action);
    return assertToken(value);
  }

  async function getToken() {
    const saved = await readToken();
    if (saved && saved.expires_at * 1000 > Date.now() + 60_000) return saved;
    if (saved) {
      const refreshed = await requestToken(
        {
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'refresh_token',
          refresh_token: saved.refresh_token,
        },
        'token refresh',
      );
      await saveToken(refreshed);
      return refreshed;
    }
    const { code, redirectUri } = await authorize({ clientId, openExternal });
    const token = await requestToken(
      {
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
      },
      'authorization',
    );
    await saveToken(token);
    return token;
  }

  return {
    enabled: active,
    async upload(fit, name) {
      if (!active)
        throw new Error('Strava export is not enabled for this installation.');
      const token = await getToken();
      const body = new FormData();
      body.set(
        'file',
        new Blob([fit], { type: 'application/vnd.ant.fit' }),
        `${name}.fit`,
      );
      body.set('data_type', 'fit');
      body.set('name', name);
      const response = await fetchImpl(uploadEndpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${token.access_token}` },
        body,
        signal: AbortSignal.timeout(30_000),
      });
      const uploaded = await responseJson(response, 'upload');
      if (!Number.isSafeInteger(uploaded.id))
        throw new Error('Strava upload returned no valid upload ID.');
      if (uploaded.status !== undefined && typeof uploaded.status !== 'string')
        throw new Error('Strava upload returned an invalid status.');
      return { id: uploaded.id, status: uploaded.status ?? 'processing' };
    },
  };
}
