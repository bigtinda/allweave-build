import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";

export function Markdown({ text }: { text: string }) {
	return (
		<div className="md">
			<ReactMarkdown
				remarkPlugins={[remarkGfm]}
				rehypePlugins={[rehypeHighlight]}
				components={{
					a: ({ href, children }) => (
						<a href={href} target="_blank" rel="noreferrer">
							{children}
						</a>
					),
					pre: ({ children }) => <pre className="md__pre">{children}</pre>,
					code: ({ className, children }) => <code className={className}>{children}</code>,
				}}
			>
				{text}
			</ReactMarkdown>
		</div>
	);
}
