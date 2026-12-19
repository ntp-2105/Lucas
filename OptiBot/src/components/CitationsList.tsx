import React from "react";
import { BookOpen, ExternalLink } from "lucide-react";
import type { Citation } from "../types/chat";

interface CitationsListProps {
  citations: Citation[];
}

export const CitationsList: React.FC<CitationsListProps> = ({ citations }) => {
  if (!citations || citations.length === 0) return null;

  return (
    <div className="mt-4 pt-3 border-t border-slate-200">
      <div className="flex items-center gap-2 text-xs font-medium text-slate-500 mb-2">
        <BookOpen className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
        <span>Sources</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono tabular-nums">{citations.length}</span>
      </div>

      <ol className="space-y-1.5">
        {citations.map((citation, index) => {
          const isExternal = Boolean(citation.uri && /^https?:\/\//i.test(citation.uri));

          return (
            <li
              key={citation.id}
              className="flex items-baseline gap-2 text-xs text-slate-600 leading-relaxed"
            >
              <span className="font-mono tabular-nums text-slate-400 shrink-0">
                [{index + 1}]
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  {isExternal ? (
                    <a
                      href={citation.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:text-emerald-800 underline decoration-emerald-700/30 underline-offset-2 transition-colors"
                    >
                      <span className="break-words">{citation.title}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                    </a>
                  ) : (
                    <span className="font-medium text-slate-800 break-words">
                      {citation.title}
                    </span>
                  )}

                  {citation.source && citation.source !== citation.title && (
                    <>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 break-all">
                        {citation.source}
                      </span>
                    </>
                  )}

                  {typeof citation.pageNumber === "number" && (
                    <>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono tabular-nums text-slate-500">
                        p. {citation.pageNumber}
                      </span>
                    </>
                  )}
                </div>

                {citation.excerpt && (
                  <p className="text-[11px] text-slate-500 leading-relaxed line-clamp-2">
                    {citation.excerpt}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
};
