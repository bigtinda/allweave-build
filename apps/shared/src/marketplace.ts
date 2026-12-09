export interface MarketField {
	key: string;
	label: string;
	description?: string;
	required: boolean;
	secret?: boolean;
	multiple?: boolean;
	type: "string" | "number" | "boolean";
	default?: string | number | boolean;
	choices?: string[];
}

export interface RegistryServer {
	name: string;
	title?: string;
	description: string;
	version: string;
	repository?: { url: string };
	packages?: RegistryPackage[];
	remotes?: RegistryRemote[];
}

export interface RegistryValue {
	name?: string;
	value?: string;
	default?: string;
	description?: string;
	isRequired?: boolean;
	isSecret?: boolean;
	format?: string;
	choices?: string[];
	variables?: Record<string, RegistryValue>;
}

export interface RegistryArgument extends RegistryValue {
	type: "positional" | "named";
	valueHint?: string;
}

export interface RegistryPackage {
	registryType: string;
	identifier: string;
	version: string;
	runtimeHint?: string;
	transport: { type: string };
	environmentVariables?: RegistryValue[];
	runtimeArguments?: RegistryArgument[];
	packageArguments?: RegistryArgument[];
}

export interface RegistryRemote {
	type: string;
	url: string;
	headers?: RegistryValue[];
}

export interface RegistryPage {
	servers: RegistryServer[];
	nextCursor?: string;
}

export interface GithubSkillSource {
	repository: string;
	ref?: string;
	path: string;
}

export interface GithubSkillListing {
	repository: string;
	ref: string;
	commit: string;
	skills: Array<{ name: string; path: string }>;
}

export type MarketSource =
	| { kind: "registry"; name: string; version: string; target: string }
	| ({ kind: "github"; commit: string } & GithubSkillSource)
	| { kind: "bundle"; name: string; version: string };

export interface MarketPreview {
	token: string;
	name: string;
	description: string;
	version: string;
	kind: "mcp" | "skill";
	source: MarketSource;
	fields: MarketField[];
	command?: string;
	args?: string[];
	url?: string;
	files?: number;
	license?: string;
	readme?: string;
}

export interface MarketInstallation {
	id: string;
	name: string;
	description: string;
	version: string;
	kind: "mcp" | "skill";
	enabled: boolean;
	installedAt: string;
	source: MarketSource;
	serverName?: string;
}

export interface McpAppTool {
	server: string;
	name: string;
	title?: string;
	description?: string;
	inputSchema: Record<string, unknown>;
	resourceUri: string;
}

export interface McpAppView {
	id: string;
	sandboxUrl: string;
	tool: McpAppTool;
	html: string;
	input: Record<string, unknown>;
	result: { content: Array<Record<string, unknown>>; structuredContent?: Record<string, unknown>; isError?: boolean };
	csp?: {
		connectDomains?: string[];
		resourceDomains?: string[];
		frameDomains?: string[];
		baseUriDomains?: string[];
	};
}
