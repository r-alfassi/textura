import { OAuthProvider, insufficientScope } from '@cloudflare/workers-oauth-provider';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { authHandler } from './auth';
import { SCOPE, type Env, type Props } from './env';
import { createMcpServer } from './tools';

/** /mcp: a stateless MCP endpoint. The provider has already checked the token. */
export const mcpHandler: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    const { props, auth } = ctx as ExecutionContext & { props: Props; auth: { scope: string[] } };
    if (!auth.scope.includes(SCOPE)) return insufficientScope(auth as never, [SCOPE]);
    const server = createMcpServer(env, props);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    return transport.handleRequest(request);
  },
};

let provider: OAuthProvider<Env> | undefined;

function providerFor(env: Env): OAuthProvider<Env> {
  provider ??= new OAuthProvider<Env>({
    apiRoute: '/mcp',
    apiHandler: mcpHandler as never,
    defaultHandler: authHandler,
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: '/oauth/register',
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: [SCOPE, 'offline_access'],
    requiredScopes: [SCOPE],
    resourceMetadata: {
      resource: `${env.PUBLIC_URL}/mcp`,
      authorization_servers: [env.PUBLIC_URL],
    },
  });
  return provider;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return providerFor(env).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
