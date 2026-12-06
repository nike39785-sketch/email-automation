"use client";

import { useRef } from "react";

type HtmlEmailEditorProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
};

const formattingOptions = [
  { label: "Bold", open: "<strong>", close: "</strong>" },
  { label: "Italic", open: "<em>", close: "</em>" },
  { label: "Heading", open: "<h2>", close: "</h2>" },
  { label: "Paragraph", open: "<p>", close: "</p>" },
  { label: "List", open: "<ul>\n  <li>", close: "</li>\n</ul>" },
  { label: "Link", open: '<a href="https://example.com">', close: "</a>" },
];

export function HtmlEmailEditor({ label, value, onChange, rows = 10 }: HtmlEmailEditorProps) {
  const editorRef = useRef<HTMLTextAreaElement>(null);

  function insertFormatting(openTag: string, closeTag: string) {
    const editor = editorRef.current;
    if (!editor) return;
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const selected = value.slice(start, end);
    const content = selected || "Text";
    const nextValue = `${value.slice(0, start)}${openTag}${content}${closeTag}${value.slice(end)}`;
    onChange(nextValue);
    requestAnimationFrame(() => {
      editor.focus();
      editor.setSelectionRange(start + openTag.length, start + openTag.length + content.length);
    });
  }

  return (
    <label className="block">
      <span className="mb-2 block text-sm font-medium text-slate-700">{label}</span>
      <span className="mb-2 flex flex-wrap gap-2" role="toolbar" aria-label={`${label} formatting`}>
        {formattingOptions.map((option) => (
          <button
            key={option.label}
            type="button"
            onClick={() => insertFormatting(option.open, option.close)}
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {option.label}
          </button>
        ))}
      </span>
      <textarea
        ref={editorRef}
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={rows}
        className="w-full rounded-xl border border-slate-300 p-3 font-mono text-sm"
      />
    </label>
  );
}
