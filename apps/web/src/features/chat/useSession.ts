import { applyEvent, type SessionDetail, type SocketMessage } from "@allweave/protocol";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../services/api.ts";

export function useSession(id: string | undefined) {
	const client = useQueryClient();
	const [connection, setConnection] = useState<"connecting" | "connected" | "reconnecting">("connecting");
	const query = useQuery({
		queryKey: ["session", id],
		gcTime: 0,
		structuralSharing: false,
		enabled: Boolean(id),
		queryFn: async () => {
			const fetched = await api<SessionDetail>(`/sessions/${id}`);
			const current = client.getQueryData<SessionDetail>(["session", id]);
			return current && current.sequence > fetched.sequence ? current : fetched;
		},
	});
	useEffect(() => {
		if (!id) return;
		let active = true;
		let socket: WebSocket | undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let attempt = 0;
		let after = 0;
		const connect = () => {
			if (!active) return;
			setConnection(attempt ? "reconnecting" : "connecting");
			socket = new WebSocket(
				`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/sessions/${id}?after=${after}`,
			);
			socket.onopen = () => {
				attempt = 0;
				setConnection("connected");
			};
			socket.onmessage = (event) => {
				if (!active) return;
				const message = JSON.parse(String(event.data)) as SocketMessage;
				after = Math.max(after, message.type === "session.snapshot" ? message.session.sequence : message.eventId);
				client.setQueryData<SessionDetail>(["session", id], (previous) => {
					if (message.type === "session.snapshot")
						return !previous || message.session.sequence >= previous.sequence ? message.session : previous;
					return previous ? applyEvent(previous, message) : previous;
				});
				if (message.type !== "message.delta" && message.type !== "tool.updated") {
					void client.invalidateQueries({ queryKey: ["sessions"] });
				}
				if (message.type === "tool.completed") {
					void client.invalidateQueries({ queryKey: ["git"] });
					void client.invalidateQueries({ queryKey: ["tree"] });
					void client.invalidateQueries({ queryKey: ["file"] });
					void client.invalidateQueries({ queryKey: ["tasks"] });
				}
				if (message.type === "session.started" || message.type === "session.updated") {
					void client.invalidateQueries({ queryKey: ["usage"] });
				}
			};
			socket.onclose = () => {
				if (!active) return;
				setConnection("reconnecting");
				timer = setTimeout(connect, Math.min(1000 * 2 ** attempt++, 15_000));
			};
			socket.onerror = () => socket?.close();
		};
		connect();
		return () => {
			active = false;
			if (timer) clearTimeout(timer);
			socket?.close();
		};
	}, [id, client]);
	return { ...query, connection };
}
