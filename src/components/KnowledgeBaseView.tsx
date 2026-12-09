import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  FileText,
  Loader2,
  Plus,
  Search,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiPostJson, apiUploadFile } from '../lib/api';
import { KnowledgeDoc, RagCitation } from '../types';

interface KnowledgeBaseViewProps {
  docs: KnowledgeDoc[];
  onSaveDoc: (input: {
    title: string;
    fileName: string;
    fileType: 'pdf' | 'docx' | 'txt' | 'md';
    category: string;
    content: string;
    summary: string;
    tags: string[];
    wordCount: number;
  }) => Promise<string | undefined>;
  onDeleteDoc: (docId: string) => Promise<void>;
}

const CATEGORIES = [
  'All',
  'Customer Support',
  'IT Operations',
  'Billing & Finance',
  'HR Management',
  'Sales Ops',
  'Security & Compliance',
];

export const KnowledgeBaseView: React.FC<KnowledgeBaseViewProps> = ({
  docs,
  onSaveDoc,
  onDeleteDoc,
}) => {
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [uploadCategory, setUploadCategory] = useState('Customer Support');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [selectedDoc, setSelectedDoc] = useState<KnowledgeDoc | null>(null);
  const [showManualModal, setShowManualModal] = useState(false);

  const [manualTitle, setManualTitle] = useState('');
  const [manualCategory, setManualCategory] = useState('Customer Support');
  const [manualContent, setManualContent] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [askQuery, setAskQuery] = useState('');
  const [asking, setAsking] = useState(false);
  const [answerState, setAnswerState] = useState<{
    answer: string;
    sources: RagCitation[];
  } | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const filteredDocs = useMemo(() => {
    return docs.filter((d) => {
      if (selectedCategory !== 'All' && d.category !== selectedCategory) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          d.title.toLowerCase().includes(q) ||
          d.summary.toLowerCase().includes(q) ||
          d.content.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [docs, selectedCategory, searchQuery]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);

    try {
      const parsed = await apiUploadFile<{
        fileName: string;
        fileType: 'pdf' | 'docx' | 'txt' | 'md';
        wordCount: number;
        text: string;
      }>('/api/documents/parse', file);

      const content = parsed.text.trim();
      const summary = content.slice(0, 220) + (content.length > 220 ? '...' : '');
      await onSaveDoc({
        title: parsed.fileName.replace(/\.[^.]+$/, ''),
        fileName: parsed.fileName,
        fileType: parsed.fileType,
        category: uploadCategory,
        content,
        summary,
        tags: [uploadCategory.toLowerCase()],
        wordCount: parsed.wordCount,
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not upload file.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleManualSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualTitle.trim() || !manualContent.trim()) return;
    const words = manualContent.trim().split(/\s+/).length;
    await onSaveDoc({
      title: manualTitle.trim(),
      fileName: `${manualTitle.trim().toLowerCase().replace(/\s+/g, '-')}.txt`,
      fileType: 'txt',
      category: manualCategory,
      content: manualContent.trim(),
      summary: manualContent.trim().slice(0, 220),
      tags: [manualCategory.toLowerCase()],
      wordCount: words,
    });
    setManualTitle('');
    setManualContent('');
    setShowManualModal(false);
  };

  const handleAskDocs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!askQuery.trim() || asking) return;
    setAsking(true);
    setAskError(null);
    try {
      const res = await apiPostJson<{
        answer: string;
        citations: RagCitation[];
      }>('/api/rag/ask', {
        question: askQuery.trim(),
        documents: docs.map((d) => ({
          id: d.id,
          title: d.title,
          category: d.category,
          content: d.content,
        })),
      });
      setAnswerState({ answer: res.answer, sources: res.citations || [] });
    } catch (err) {
      setAskError(err instanceof Error ? err.message : 'Could not search your documents.');
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-8 pb-14 pt-2">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111111] dark:text-[#F5F5F5]">
            Knowledge
          </h1>
          <p className="text-xs text-[#737373] mt-0.5">
            Upload playbooks, policies, and notes (PDF, DOCX, or TXT).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowManualModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-black/15 dark:border-white/15 text-xs font-medium text-[#111111] dark:text-white cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Write note</span>
          </button>

          <select
            value={uploadCategory}
            onChange={(e) => setUploadCategory(e.target.value)}
            aria-label="Category for upload"
            className="px-3 py-2 rounded-full bg-black/[0.04] dark:bg-white/[0.06] text-xs font-medium"
          >
            {CATEGORIES.filter((c) => c !== 'All').map((c) => (
              <option key={c} value={c} className="bg-white dark:bg-[#161616]">
                {c}
              </option>
            ))}
          </select>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.md"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            <span>{uploading ? 'Uploading...' : 'Upload file'}</span>
          </button>
        </div>
      </header>

      {uploadError && (
        <div role="alert" className="px-4 py-2.5 rounded-xl bg-red-500/10 text-red-600 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{uploadError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left: Document Library */}
        <div className="lg:col-span-7 space-y-5">
          <div className="relative">
            <Search className="w-4 h-4 text-[#737373] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search documents..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] text-sm focus:outline-none focus:ring-2 focus:ring-black/20 dark:focus:ring-white/20"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  selectedCategory === cat
                    ? 'bg-[#111111] dark:bg-white text-white dark:text-[#111111]'
                    : 'bg-black/[0.04] dark:bg-white/[0.05] text-[#6B6B6B] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {filteredDocs.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <BookOpen className="w-6 h-6 text-[#737373] mx-auto" />
              <p className="text-sm font-medium text-[#111111] dark:text-[#F5F5F5]">
                No documents here yet.
              </p>
              <p className="text-xs text-[#737373]">
                Upload a PDF, DOCX, or TXT file above to get started.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
              {filteredDocs.map((doc) => (
                <div
                  key={doc.id}
                  className="group py-3.5 px-2 flex items-start justify-between gap-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] rounded-xl transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedDoc(doc)}
                    className="flex items-start gap-3 min-w-0 text-left flex-1 cursor-pointer"
                  >
                    <FileText className="w-4 h-4 text-[#737373] mt-0.5 shrink-0" />
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-medium text-[#111111] dark:text-[#F5F5F5] truncate">
                        {doc.title}
                      </div>
                      <div className="text-xs text-[#737373] line-clamp-1">{doc.summary}</div>
                      <div className="text-[11px] text-[#737373]">
                        {doc.category} · {doc.wordCount} words
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeleteDoc(doc.id)}
                    aria-label={`Delete ${doc.title}`}
                    className="p-1 text-[#737373] hover:text-red-600 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Ask your documents */}
        <aside className="lg:col-span-5 rounded-2xl bg-black/[0.025] dark:bg-white/[0.03] p-5 space-y-4 h-fit">
          <div>
            <h2 className="font-display text-base font-semibold text-[#111111] dark:text-[#F5F5F5]">
              Ask your documents
            </h2>
            <p className="text-xs text-[#737373] mt-0.5">
              Get short answers directly from your uploaded files with source links.
            </p>
          </div>

          <form onSubmit={(e) => void handleAskDocs(e)} className="space-y-2.5">
            <textarea
              rows={3}
              value={askQuery}
              onChange={(e) => setAskQuery(e.target.value)}
              placeholder="Ask about internal policies, checklists, or SLAs..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#161616] text-xs focus:outline-none focus:ring-2 focus:ring-black/20 dark:focus:ring-white/20"
            />
            <button
              type="submit"
              disabled={asking || !askQuery.trim() || docs.length === 0}
              className="w-full py-2.5 rounded-full bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              {asking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>{asking ? 'Searching...' : 'Ask'}</span>
            </button>
          </form>

          {askError && (
            <div role="alert" className="text-xs text-red-600 dark:text-red-400">
              {askError}
            </div>
          )}

          {answerState && (
            <div className="pt-3 border-t border-black/[0.06] dark:border-white/[0.06] space-y-3 text-xs">
              <p className="text-[#111111] dark:text-[#F5F5F5] leading-relaxed">
                {answerState.answer}
              </p>
              {answerState.sources.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-[#737373]">Sources</div>
                  {answerState.sources.map((src, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        const matched = docs.find((d) => d.title === src.docTitle);
                        if (matched) setSelectedDoc(matched);
                      }}
                      className="block w-full text-left px-3 py-2 rounded-lg bg-white dark:bg-[#161616] hover:underline text-[#111111] dark:text-white cursor-pointer"
                    >
                      {src.docTitle}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Document Reader Modal */}
      {selectedDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="max-w-2xl w-full max-h-[85vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#141414] p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                  {selectedDoc.title}
                </h3>
                <div className="text-xs text-[#737373]">
                  {selectedDoc.category} · {selectedDoc.wordCount} words
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDoc(null)}
                className="p-1 text-[#737373] hover:text-[#111111] dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-[#404040] dark:text-[#D4D4D4] whitespace-pre-wrap leading-relaxed">
              {selectedDoc.content}
            </div>
          </div>
        </div>
      )}

      {/* Write Note Modal */}
      {showManualModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <form
            onSubmit={(e) => void handleManualSave(e)}
            className="max-w-lg w-full rounded-2xl bg-white dark:bg-[#141414] p-6 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#111111] dark:text-white">
                Write a document
              </h3>
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                className="p-1 text-[#737373] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              required
              value={manualTitle}
              onChange={(e) => setManualTitle(e.target.value)}
              placeholder="Document title"
              className="w-full px-3.5 py-2.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.05] focus:outline-none"
            />
            <select
              value={manualCategory}
              onChange={(e) => setManualCategory(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.05] focus:outline-none"
            >
              {CATEGORIES.filter((c) => c !== 'All').map((c) => (
                <option key={c} value={c} className="bg-white dark:bg-[#161616]">
                  {c}
                </option>
              ))}
            </select>
            <textarea
              rows={6}
              required
              value={manualContent}
              onChange={(e) => setManualContent(e.target.value)}
              placeholder="Write your playbook, policy, or notes..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.05] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                className="px-4 py-2 rounded-full text-[#737373] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-full bg-[#111111] dark:bg-white text-white dark:text-[#111111] font-semibold cursor-pointer"
              >
                Save document
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
