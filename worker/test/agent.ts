export const MODERN = '2026-07-28';

export interface Agent {
	id: string;
	token: string;
}

interface Request {
	body: { jsonrpc: string; id: number; method: string; params: Record<string, unknown> };
	headers: Record<string, string>;
}

/** A request as clients send it since 2026-07-28. */
export function modern(
	method: string,
	params: Record<string, unknown> = {},
	version = MODERN,
): Request {
	const _meta = {
		'io.modelcontextprotocol/protocolVersion': version,
		'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
		'io.modelcontextprotocol/clientCapabilities': {},
	};
	const headers: Record<string, string> = { 'MCP-Protocol-Version': version, 'Mcp-Method': method };
	if (typeof params.name === 'string') headers['Mcp-Name'] = params.name;
	return { body: { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta } }, headers };
}

/** A request as clients sent it before. Without a version it has no version header. */
export function legacy(
	method: string,
	params: Record<string, unknown> = {},
	version: string | null = '2025-11-25',
): Request {
	return {
		body: { jsonrpc: '2.0', id: 1, method, params },
		headers: version ? { 'MCP-Protocol-Version': version } : {},
	};
}
