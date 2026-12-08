import { api, type Status } from './client';

// Shared, polled indexing status.
export const indexing = $state<{ status: Status | null }>({ status: null });

let timer: ReturnType<typeof setInterval> | null = null;

export async function refreshStatus() {
	try {
		indexing.status = await api<Status>('/api/status');
	} catch {
		/* server restarting; keep the last value */
	}
}

export function startStatusPolling() {
	if (timer) return;
	void refreshStatus();
	timer = setInterval(refreshStatus, 3000);
}

export async function control(body: Record<string, unknown>) {
	indexing.status = await api<Status>('/api/status', body);
}
