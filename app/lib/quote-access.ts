import { SignupError } from './signup-server';
import { operationsRequest, requireOperationsRole } from './operations-access';
import { workspaceRoleForHost } from './public-site';
import type { SigningActor } from './production-signing';

type AccessRuntime = { DB?: D1Database };

// The Worker strips incoming identity headers and sets these after verifying the sign-in.
export async function quoteActor(request: Request, runtime: AccessRuntime): Promise<SigningActor> {
  const userId = request.headers.get('x-lokd-verified-user-id');
  const email = request.headers.get('x-lokd-verified-email')?.trim().toLowerCase();
  if (!userId || !email) throw new SignupError('Sign in to your account.', 401);
  const url = new URL(request.url);
  const operations = url.searchParams.get('scope') === 'operations';
  const host = workspaceRoleForHost(url.hostname);
  if (host && host !== (operations ? 'operations' : 'client')) throw new SignupError('Open the correct workspace.', 403);
  if (operations) {
    if (!runtime.DB) throw new SignupError('Operations storage unavailable.', 503);
    const actor = await operationsRequest(runtime.DB, request);
    requireOperationsRole(actor, ['operations_controller', 'operations_owner']);
    return actor;
  }
  return { userId, email, operations:false, owner:false };
}

export function requireClientJson(request: Request) {
  if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') throw new SignupError('Use application/json for this request.', 415);
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  if (origin && origin !== new URL(request.url).origin || fetchSite && !['same-origin', 'none'].includes(fetchSite)) throw new SignupError('Cross-site requests are not accepted.', 403);
}
