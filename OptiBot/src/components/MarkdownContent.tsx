import React, { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";

interface MarkdownContentProps {
  content: string;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches: [label](url), `code`, **bold**, *italic*
  const tokenRegex = /\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let partIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    if (match[1] !== undefined && match[2] !== undefined) {
      const label = match[1];
      const href = match[2];
      if (isSafeHttpUrl(href)) {
        nodes.push(
          <a
            key={`${keyPrefix}-link-${partIdx++}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-emerald-700 underline decoration-emerald-700/40 underline-offset-2 hover:text-emerald-800 hover:decoration-emerald-800 transition-colors"
          >
            <span>{label}</span>
            <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
          </a>
        );
      } else {
        nodes.push(label);
      }
    } else if (match[3] !== undefined) {
      nodes.push(
        <code
          key={`${keyPrefix}-code-${partIdx++}`}
          className="font-mono text-[13px] bg-slate-100 text-slate-800 px-1.5 py-0.5 rounded border border-slate-200/80"
        >
          {match[3]}
        </code>
      );
    } else if (match[4] !== undefined) {
      nodes.push(
        <strong key={`${keyPrefix}-bold-${partIdx++}`} className="font-semibold text-slate-900">
          {match[4]}
        </strong>
      );
    } else if (match[5] !== undefined) {
      nodes.push(
        <em key={`${keyPrefix}-em-${partIdx++}`} className="italic text-slate-800">
          {match[5]}
        </em>
      );
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div className="my-3 rounded-lg border border-slate-200 bg-slate-950 text-slate-100 overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-800 bg-slate-900">
        <span className="font-mono text-xs text-slate-400">
          {language || "text"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded px-1.5 py-0.5"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[13px] leading-relaxed font-mono">
        <code>{code}</code>
      </pre>
    </div>
  );
};

export const MarkdownContent: React.FC<MarkdownContentProps> = ({ content }) => {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].match(/^```\s*$/)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing fence
      elements.push(<CodeBlock key={`block-${elements.length}`} language={lang} code={codeLines.join("\n")} />);
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      elements.push(<hr key={`hr-${elements.length}`} className="my-4 border-slate-200" />);
      i++;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2].trim();
      const key = `h-${elements.length}`;
      if (level === 1) {
        elements.push(
          <h2 key={key} className="text-lg font-semibold text-slate-900 mt-4 mb-2 first:mt-0">
            {renderInline(text, key)}
          </h2>
        );
      } else if (level === 2) {
        elements.push(
          <h3 key={key} className="text-base font-semibold text-slate-900 mt-4 mb-1.5 first:mt-0">
            {renderInline(text, key)}
          </h3>
        );
      } else {
        elements.push(
          <h4 key={key} className="text-[15px] font-semibold text-slate-900 mt-3 mb-1 first:mt-0">
            {renderInline(text, key)}
          </h4>
        );
      }
      i++;
      continue;
    }

    // Markdown table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const parseCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((cell) => cell.trim());

      const headers = parseCells(line);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        rows.push(parseCells(lines[i]));
        i++;
      }

      const tableKey = `tbl-${elements.length}`;
      elements.push(
        <div key={tableKey} className="my-3 overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50">
                {headers.map((h, colIdx) => (
                  <th key={`${tableKey}-th-${colIdx}`} className="px-3.5 py-2 font-semibold text-slate-900">
                    {renderInline(h, `${tableKey}-th-${colIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 tabular-nums">
              {rows.map((row, rIdx) => (
                <tr key={`${tableKey}-row-${rIdx}`} className="hover:bg-slate-50/70">
                  {headers.map((_, colIdx) => (
                    <td key={`${tableKey}-cell-${rIdx}-${colIdx}`} className="px-3.5 py-2 text-slate-700">
                      {renderInline(row[colIdx] ?? "", `${tableKey}-c-${rIdx}-${colIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Blockquote
    if (line.trimStart().startsWith("> ")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith("> ")) {
        quoteLines.push(lines[i].trimStart().slice(2));
        i++;
      }
      const qKey = `quote-${elements.length}`;
      elements.push(
        <blockquote
          key={qKey}
          className="my-3 rounded-lg border border-slate-200 bg-slate-50/80 px-4 py-2.5 text-sm text-slate-700 leading-relaxed"
        >
          {renderInline(quoteLines.join(" "), qKey)}
        </blockquote>
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i++;
      }
      const listKey = `ul-${elements.length}`;
      elements.push(
        <ul key={listKey} className="my-2.5 space-y-1.5 pl-5 list-disc marker:text-slate-400">
          {items.map((item, idx) => (
            <li key={`${listKey}-li-${idx}`} className="text-[15px] leading-[1.65] text-slate-800 pl-1">
              {renderInline(item, `${listKey}-li-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      const listKey = `ol-${elements.length}`;
      elements.push(
        <ol key={listKey} className="my-2.5 space-y-1.5 pl-5 list-decimal marker:text-slate-500 marker:font-mono marker:text-xs">
          {items.map((item, idx) => (
            <li key={`${listKey}-li-${idx}`} className="text-[15px] leading-[1.65] text-slate-800 pl-1">
              {renderInline(item, `${listKey}-li-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (collect consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].match(/^```/) &&
      !lines[i].match(/^#{1,4}\s+/) &&
      !lines[i].match(/^\s*[-*]\s+/) &&
      !lines[i].match(/^\s*\d+\.\s+/) &&
      !lines[i].trimStart().startsWith("> ") &&
      !lines[i].trim().match(/^(-{3,}|\*{3,})$/)
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    const pKey = `p-${elements.length}`;
    elements.push(
      <p key={pKey} className="my-2.5 first:mt-0 last:mb-0 text-[15px] leading-[1.65] text-slate-800">
        {renderInline(paraLines.join(" "), pKey)}
      </p>
    );
  }

  return <div className="space-y-1">{elements}</div>;
};
