import type { ModelOption, ProviderOption } from "@allweave/protocol";
import { useQuery } from "@tanstack/react-query";
import { Box, Check, ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../services/api.ts";

const PAGE_SIZE = 6;

interface ModelGroup {
	provider: string;
	label: string;
	models: ModelOption[];
}

function providerLabel(providers: ProviderOption[] | undefined, id: string): string {
	return providers?.find((provider) => provider.id === id)?.name ?? id;
}

export function ModelPicker({
	models,
	current,
	onSelect,
	searchPlaceholder = "搜索模型或供应商",
	emptyLabel = "没有可用模型",
}: {
	models: ModelOption[];
	current?: { provider: string; id: string };
	onSelect: (model: ModelOption) => void;
	searchPlaceholder?: string;
	emptyLabel?: string;
}) {
	const providers = useQuery({
		queryKey: ["providers"],
		queryFn: () => api<ProviderOption[]>("/providers"),
		staleTime: 60_000,
	});
	const [query, setQuery] = useState("");
	const [openProvider, setOpenProvider] = useState<string | undefined>(current?.provider ?? models[0]?.provider);
	const [pages, setPages] = useState<Record<string, number>>({});
	const needle = query.trim().toLowerCase();

	const groups = useMemo<ModelGroup[]>(() => {
		const map = new Map<string, ModelOption[]>();
		for (const model of models) {
			const matches =
				!needle ||
				`${model.name} ${model.id} ${model.provider}`.toLowerCase().includes(needle) ||
				providerLabel(providers.data, model.provider).toLowerCase().includes(needle);
			if (!matches) continue;
			const list = map.get(model.provider) ?? [];
			list.push(model);
			map.set(model.provider, list);
		}
		return [...map.entries()].map(([provider, entries]) => ({
			provider,
			label: providerLabel(providers.data, provider),
			models: entries.sort((left, right) => left.name.localeCompare(right.name)),
		}));
	}, [models, needle, providers.data]);

	useEffect(() => {
		if (groups.length === 0) {
			if (openProvider !== undefined) setOpenProvider(undefined);
			return;
		}
		// Keep an explicitly collapsed list collapsed; only move to a visible
		// provider when the current selection disappears after filtering.
		if (openProvider !== undefined && !groups.some((group) => group.provider === openProvider)) {
			setOpenProvider(groups[0]?.provider);
		}
	}, [groups, openProvider]);

	const groupsRef = useRef<HTMLDivElement>(null);
	const revealGroup = (element: HTMLElement) => {
		const container = groupsRef.current;
		if (!container) return;
		requestAnimationFrame(() => {
			const target = element.closest(".model-picker__group");
			if (!(target instanceof HTMLElement)) return;
			container.scrollTo({ top: Math.max(0, target.offsetTop - 2), behavior: "smooth" });
		});
	};
	const pageOf = (provider: string) => pages[provider] ?? 1;

	return (
		<div className="model-picker">
			<div className="model-picker__search">
				<Search size={12} />
				<input
					value={query}
					onChange={(event) => {
						setQuery(event.target.value);
						setPages({});
					}}
					placeholder={searchPlaceholder}
					spellCheck={false}
					aria-label={searchPlaceholder}
				/>
			</div>
			{groups.length === 0 ? (
				<div className="pop__empty">{needle ? "没有匹配的模型" : emptyLabel}</div>
			) : (
				<div className="model-picker__groups" ref={groupsRef}>
					{groups.map((group) => {
						const open = group.provider === openProvider;
						const pageCount = Math.max(1, Math.ceil(group.models.length / PAGE_SIZE));
						const page = Math.min(pageOf(group.provider), pageCount);
						const visible = group.models.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
						return (
							<div className="model-picker__group" key={group.provider}>
								<button
									type="button"
									className={`model-picker__provider ${open ? "model-picker__provider--open" : ""}`}
									onClick={(event) => {
										if (open) {
											setOpenProvider(undefined);
											return;
										}
										setOpenProvider(group.provider);
										revealGroup(event.currentTarget);
									}}
									aria-expanded={open}
								>
									<Box size={12} />
									<span className="model-picker__provider-name">{group.label}</span>
									<span className="model-picker__provider-count">{group.models.length}</span>
									<ChevronDown size={11} className="model-picker__provider-chevron" />
								</button>
								{open ? (
									<div className="model-picker__models">
										{visible.map((model) => {
											const active = current?.provider === model.provider && current?.id === model.id;
											return (
												<button
													type="button"
													key={`${model.provider}:${model.id}`}
													className={`model-option ${active ? "model-option--active" : ""}`}
													onClick={() => onSelect(model)}
												>
													<span className="model-option__body">
														<span className="model-option__name">{model.name}</span>
														<span className="model-option__meta">
															<span className="mono">{model.id}</span>
															{model.reasoning ? <span>推理</span> : null}
															{model.image ? <span>图像</span> : null}
														</span>
													</span>
													{active ? <Check size={13} className="model-option__check" /> : null}
												</button>
											);
										})}
										{pageCount > 1 ? (
											<div className="model-picker__pager">
												<button
													type="button"
													aria-label="上一页"
													disabled={page <= 1}
													onClick={() =>
														setPages((currentPages) => ({
															...currentPages,
															[group.provider]: Math.max(1, page - 1),
														}))
													}
												>
													<ChevronLeft size={12} />
												</button>
												<span>
													{page} / {pageCount}
												</span>
												<button
													type="button"
													aria-label="下一页"
													disabled={page >= pageCount}
													onClick={() =>
														setPages((currentPages) => ({
															...currentPages,
															[group.provider]: Math.min(pageCount, page + 1),
														}))
													}
												>
													<ChevronRight size={12} />
												</button>
											</div>
										) : null}
									</div>
								) : null}
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
}
