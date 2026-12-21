"use client";

import { Children, isValidElement, memo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { CodeBlock } from "../code-block";
import { ExternalLink } from "../external-link";

// Keep component identities stable while streamed text changes.
const components: Components = {
  pre: ({ children }) => {
    const code = Children.toArray(children).find((child) => isValidElement(child));
    const language = isValidElement<{ className?: string; children?: ReactNode }>(code)
      ? /language-([^\s]+)/.exec(code.props.className ?? "")?.[1]
      : undefined;
    return <CodeBlock title={language || "코드"}>{children}</CodeBlock>;
  },
  a: ({ children, href }) => href
    ? <ExternalLink href={href}>{children}</ExternalLink>
    : <a>{children}</a>,
  table: ({ children }) => <div className="markdown-table-wrap" role="region" aria-label="답변 표" tabIndex={0}><table>{children}</table></div>,
};
const remarkPlugins = [remarkGfm];
const rehypePlugins: NonNullable<Parameters<typeof ReactMarkdown>[0]["rehypePlugins"]> = [
  [rehypeHighlight, { detect: false, plainText: ["text", "plaintext"] }],
];

export const MessageContent = memo(function MessageContent({ content }: { content: string }) {
  return <div className="markdown-body">
    <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
      {content}
    </ReactMarkdown>
  </div>;
});
