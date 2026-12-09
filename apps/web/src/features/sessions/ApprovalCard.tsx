import type { Approval } from "@allweave/protocol";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { useToast } from "../../components/ui.tsx";
import { api, errorMessage } from "../../services/api.ts";
import { toolCommand, toolLabel, toolPath } from "./ToolCard.tsx";

export function ApprovalCard({ sessionId, approval }: { sessionId: string; approval: Approval }) {
	const client = useQueryClient();
	const toast = useToast();
	const command = toolCommand(approval);
	const path = toolPath(approval);
	const writes = Boolean(approval.hunks?.length);
	const mutation = useMutation({
		mutationFn: (approved: boolean) => api(`/sessions/${sessionId}/approvals/${approval.id}`, { approved }),
		onSuccess: (_data, approved) => {
			toast.push(approved ? "已允许本次操作" : "已拒绝本次操作");
			void client.invalidateQueries({ queryKey: ["session", sessionId] });
		},
		onError: (error) => toast.push(errorMessage(error), "error"),
	});
	const body = writes ? (
		<div className="approval-card__files">
			<div className="approval-card__file">
				<span className="mono">{path || toolLabel(approval.name)}</span>
				<span className="approval-card__hunks">{approval.hunks?.length ?? 0} 个改动块</span>
			</div>
			<div className="approval-card__hunk-list">
				{approval.hunks?.slice(0, 4).map((hunk) => (
					<span key={hunk.index} className="approval-card__hunk">
						<span className="mono">{hunk.header}</span>
						<span className="muted">{hunk.path}</span>
					</span>
				))}
			</div>
		</div>
	) : command ? (
		<div className="command-block">
			<code>{command}</code>
		</div>
	) : (
		<div className="command-block">
			<code>{path || toolLabel(approval.name)}</code>
		</div>
	);

	return (
		<div className="approval-card">
			<div className="approval-card__head">
				<ShieldAlert size={14} />
				<span className="approval-card__title">
					需要审批 · {writes ? "修改文件" : command ? "执行命令" : toolLabel(approval.name)}
				</span>
				<span className="approval-card__scope">本次会话</span>
			</div>
			{body}
			{approval.reason ? <div className="approval-card__reason">自动审查未通过：{approval.reason}</div> : null}
			<div className="approval-card__actions">
				<button
					type="button"
					className="btn btn--primary btn--sm"
					disabled={mutation.isPending}
					onClick={() => mutation.mutate(true)}
				>
					{writes ? "允许修改" : "允许执行"}
				</button>
				<button
					type="button"
					className="btn btn--danger btn--sm"
					disabled={mutation.isPending}
					onClick={() => mutation.mutate(false)}
				>
					拒绝
				</button>
			</div>
		</div>
	);
}
