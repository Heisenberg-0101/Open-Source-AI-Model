import { Children, isValidElement, ReactNode, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

function extractPlainText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractPlainText).join('');
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return Children.toArray(node).map(extractPlainText).join('');
}

function isSafeHref(href: string | undefined): boolean {
  if (!href) return false;
  const trimmed = href.trim();
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('#')
  );
}

function CodeFence({
  language,
  codeText,
  children,
}: {
  language: string;
  codeText: string;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="my-3 rounded-md border border-[#1f3b47] dark:border-[#233c44] overflow-hidden bg-[#0b161d] dark:bg-[#05080b]">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-[#1f3b47] dark:border-[#233c44] bg-[#12232d]/80 dark:bg-[#070c10]">
        <span className="text-[11px] font-mono text-[#63a0ab] dark:text-[#6698a0]">
          {language || 'text'}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#63a0ab] dark:text-[#8cc0c7] hover:text-[#a4dce6] dark:hover:text-white transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 text-xs leading-relaxed font-mono overflow-x-auto">{children}</pre>
    </div>
  );
}

export function MarkdownMessage({ content }: { content: string }) {
  return (
    <div className="text-sm leading-relaxed text-[#8ecdd7] dark:text-[#b4dce2] space-y-2.5 break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          h1: ({ children }) => (
            <h1 className="font-display text-lg font-semibold text-[#a4dce6] dark:text-[#a5f3fc] mt-3 first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="font-display text-base font-semibold text-[#a4dce6] dark:text-[#a5f3fc] mt-3 first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="font-display text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee] mt-2.5 first:mt-0">
              {children}
            </h3>
          ),
          p: ({ children }) => <p className="leading-relaxed last:mb-0">{children}</p>,
          ul: ({ children }) => (
            <ul className="list-disc pl-5 space-y-1 text-[#8ecdd7] dark:text-[#b4dce2]">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal pl-5 space-y-1 text-[#8ecdd7] dark:text-[#b4dce2]">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 px-3.5 py-2 rounded-md border border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b]/60 text-[#63a0ab] dark:text-[#8cc0c7] text-xs">
              {children}
            </blockquote>
          ),
          a: ({ href, children }) =>
            isSafeHref(href) ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 dark:text-blue-400 underline underline-offset-2 hover:opacity-80"
              >
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto border border-[#1f3b47] dark:border-[#233c44] rounded-md">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-[#0b161d] dark:bg-[#05080b] border-b border-[#1f3b47] dark:border-[#233c44] text-[#63a0ab] dark:text-[#8cc0c7]">
              {children}
            </thead>
          ),
          th: ({ children }) => <th className="px-3 py-2 font-medium">{children}</th>,
          td: ({ children }) => (
            <td className="px-3 py-2 border-t border-[#1f3b47] dark:border-[#233c44]">
              {children}
            </td>
          ),
          hr: () => <hr className="my-3 border-[#1f3b47] dark:border-[#233c44]" />,
          pre: ({ children }) => {
            const childArray = Children.toArray(children);
            const first = childArray[0];
            let language = 'text';
            if (isValidElement<{ className?: string }>(first)) {
              const cls = first.props.className || '';
              const match = cls.match(/language-([\w-]+)/);
              if (match) language = match[1];
            }
            const codeText = extractPlainText(children).replace(/\n$/, '');
            return (
              <CodeFence language={language} codeText={codeText}>
                {children}
              </CodeFence>
            );
          },
          code: ({ className, children, ...props }) => {
            const isBlock = Boolean(className && className.includes('hljs'));
            if (isBlock) {
              return (
                <code className={className} {...props}>
                  {children}
                </code>
              );
            }
            return (
              <code
                className="px-1.5 py-0.5 rounded bg-[#12232d] dark:bg-[#0d1c22] text-[#a4dce6] dark:text-[#8fe3ee] font-mono text-[12px]"
                {...props}
              >
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
