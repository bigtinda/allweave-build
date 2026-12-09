import { randomUUID } from "node:crypto";
import type { Approval, ApprovalHunk, SessionDetail } from "../../../shared/src/protocol.ts";
import type { AdaptedEvent } from "../adapter.ts";
import { HttpError } from "../security.ts";

export interface ApprovalRequest {
	toolCallId: string;
	name: string;
	input: unknown;
	/** Why an automatic review escalated this call to the user. */
	reason?: string;
	/** Reviewable change fragments for file writes. */
	hunks?: ApprovalHunk[];
}

/** What the user decided: deny, run the whole call, or apply selected hunks. */
export interface ApprovalDecision {
	approved: boolean;
	hunks?: number[];
}

export interface ApprovalStore {
	createApproval(sessionId: string, approval: Approval, toolCallId: string): void;
	settleApproval(id: string, status: "approved" | "denied" | "expired"): void;
	expireApprovals(sessionId?: string): number;
}

export interface ToolAuthorizationOptions {
	/** Durable approval records; pending rows are expired at startup. */
	approvals?: ApprovalStore;
	/** Persist and broadcast a session change. */
	emit(sessionId: string, change: AdaptedEvent, mutate?: (draft: SessionDetail) => void): void;
	/** Approvals are only accepted while the session is running. */
	canRequest(sessionId: string): boolean;
	/** Deadline of a pending approval. */
	timeoutMs?: number;
}

interface PendingApproval {
	sessionId: string;
	resolve: (decision: ApprovalDecision) => void;
}

const approvalTimeoutMs = 300_000;

/**
 * Owns the approval flow of tool calls: the policy decision, the pending
 * approval, its five minute deadline and the approve/deny/cancel paths.
 * It never touches the transport: changes are handed to the session owner.
 */
export class ToolAuthorization {
	private approvals = new Map<string, PendingApproval>();
	private options: ToolAuthorizationOptions;
	private timeoutMs: number;

	constructor(options: ToolAuthorizationOptions) {
		this.options = options;
		this.timeoutMs = options.timeoutMs ?? approvalTimeoutMs;
	}

	/** Ask the user to approve a tool call. Resolves a denial when it is not granted. */
	request(sessionId: string, request: ApprovalRequest): Promise<ApprovalDecision> {
		if (!this.options.canRequest(sessionId)) return Promise.resolve({ approved: false });
		const approval: Approval = {
			id: randomUUID(),
			toolCallId: request.toolCallId,
			name: request.name,
			input: request.input,
			...(request.reason ? { reason: request.reason } : {}),
			expiresAt: new Date(Date.now() + this.timeoutMs).toISOString(),
			...(request.hunks?.length ? { hunks: request.hunks } : {}),
		};
		this.options.approvals?.createApproval(sessionId, approval, request.toolCallId);
		return new Promise((resolve) => {
			const timer = setTimeout(() => this.settle(approval.id, false, true), this.timeoutMs);
			this.approvals.set(approval.id, {
				sessionId,
				resolve: (decision) => {
					clearTimeout(timer);
					resolve(decision);
				},
			});
			this.options.emit(
				sessionId,
				{
					type: "approval.requested",
					tool: {
						id: request.toolCallId,
						name: request.name,
						input: request.input,
						status: "approval",
						startedAt: new Date().toISOString(),
					},
				},
				(draft) => {
					draft.approvals.push(approval);
					draft.status = "approval";
				},
			);
		});
	}

	/** Grant or deny a pending approval, optionally only for selected hunks. */
	approve(sessionId: string, approvalId: string, allowed: boolean, hunks?: number[]): void {
		const approval = this.approvals.get(approvalId);
		if (!approval || approval.sessionId !== sessionId) throw new HttpError(404, "Approval expired or not found");
		this.settle(approvalId, allowed, false, hunks);
	}

	/** Reject every pending approval of a session. */
	cancel(sessionId: string): void {
		for (const [id, approval] of [...this.approvals]) {
			if (approval.sessionId === sessionId) this.settle(id, false);
		}
	}

	/** Reject every pending approval. */
	cancelAll(): void {
		for (const id of [...this.approvals.keys()]) this.settle(id, false);
	}

	private settle(approvalId: string, approved: boolean, expired = false, hunks?: number[]): void {
		const approval = this.approvals.get(approvalId);
		if (!approval) return;
		this.approvals.delete(approvalId);
		this.options.approvals?.settleApproval(approvalId, expired ? "expired" : approved ? "approved" : "denied");
		this.options.emit(approval.sessionId, { type: expired ? "approval.expired" : "agent.status" }, (draft) => {
			draft.approvals = draft.approvals.filter((item) => item.id !== approvalId);
			draft.status = draft.approvals.length ? "approval" : "running";
		});
		approval.resolve({
			approved,
			...(approved && hunks ? { hunks } : {}),
		});
	}
}
