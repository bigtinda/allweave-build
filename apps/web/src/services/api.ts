export class ApiError extends Error {
	status: number;

	constructor(status: number, message: string) {
		super(message);
		this.status = status;
		this.name = "ApiError";
	}
}

export async function api<T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
	const response = await fetch(`/api${path}`, {
		method,
		credentials: "same-origin",
		headers: body === undefined ? undefined : { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const data: unknown = await response.json().catch(() => null);
	if (!response.ok) {
		const message =
			typeof data === "object" && data && "error" in data ? String(data.error) : response.statusText || "请求失败";
		throw new ApiError(response.status, message);
	}
	return data as T;
}

export function errorMessage(error: unknown): string {
	if (error instanceof ApiError) return error.message;
	if (error instanceof Error) return error.message;
	return String(error);
}

/** Subscribe to server-sent file changes of one workspace. Returns an unsubscribe function. */
export function watchWorkspace(workspaceId: string, onChange: () => void): () => void {
	const source = new EventSource(`/api/workspaces/${workspaceId}/events`);
	source.onmessage = () => onChange();
	source.onerror = () => {
		// EventSource retries on its own; keep the subscription quiet.
	};
	return () => source.close();
}
