import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';

interface CodeBlockProps {
  title: string;
  language: string;
  code: string;
  filename?: string;
}

export function CodeBlock({ title, language, code, filename }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const handleDownload = () => {
    if (!filename) return;
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] overflow-hidden bg-[#0f1d26] dark:bg-[#070c10]">
      <div className="flex items-center justify-between gap-4 px-4 py-2.5 border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#070c10]/60">
        <div className="flex items-center gap-2 text-xs text-[#63a0ab] dark:text-[#6698a0] min-w-0">
          <span className="font-medium text-[#a4dce6] dark:text-[#8fe3ee] truncate">{title}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono">{language}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {filename && (
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#63a0ab] dark:text-[#8cc0c7] hover:text-[#a4dce6] dark:hover:text-white border border-[#1f3b47] dark:border-[#2b4850] rounded-md transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#63a0ab] dark:text-[#8cc0c7] hover:text-[#a4dce6] dark:hover:text-white border border-[#1f3b47] dark:border-[#2b4850] rounded-md transition-colors whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>
      <pre className="p-4 text-xs leading-relaxed font-mono text-[#8ecdd7] dark:text-[#b4dce2] overflow-x-auto max-h-[460px]">
        <code>{code}</code>
      </pre>
    </div>
  );
}
