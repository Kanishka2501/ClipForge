import { useState } from 'react';
import { Check, ExternalLink, Globe, Pencil, Plus, Power, Sparkles, Trash2, X } from 'lucide-react';
import {
  SOURCE_CATEGORIES,
  SOURCE_TYPES,
  type CampaignSource,
  type SourceCategory,
  type SourceType,
} from '../types/clipforge';
import {
  createCampaignSource,
  deleteCampaignSource,
  updateCampaignSource,
} from '../lib/firestoreService';
import { extractReadableFirestoreError } from '../lib/firebase';
import { SUGGESTED_SOURCES } from '../utils/demoData';
import { sanitizeHref } from '../utils/scoring';

interface SourcesViewProps {
  uid: string;
  sources: CampaignSource[];
}

export function SourcesView({ uid, sources }: SourcesViewProps) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [category, setCategory] = useState<SourceCategory>('Clipping marketplaces');
  const [sourceType, setSourceType] = useState<SourceType>('Public Web');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('All');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editCategory, setEditCategory] = useState<SourceCategory>('Clipping marketplaces');
  const [editType, setEditType] = useState<SourceType>('Public Web');
  const [editDesc, setEditDesc] = useState('');

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !url.trim()) {
      setError('Please enter both a source name and URL.');
      return;
    }
    if (!sanitizeHref(url.trim())) {
      setError('Please enter a valid http:// or https:// URL.');
      return;
    }

    setSaving(true);
    try {
      await createCampaignSource(uid, {
        name: name.trim(),
        url: url.trim(),
        category,
        description: description.trim(),
        sourceType,
        isActive: true,
        isSuggested: false,
      });
      setName('');
      setUrl('');
      setDescription('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save source.');
    } finally {
      setSaving(false);
    }
  };

  const startEditing = (src: CampaignSource) => {
    setEditingId(src.id);
    setEditName(src.name);
    setEditUrl(src.url);
    setEditCategory(src.category);
    setEditType(src.sourceType);
    setEditDesc(src.description);
    setError(null);
  };

  const handleSaveEdit = async (src: CampaignSource) => {
    if (!editName.trim() || !sanitizeHref(editUrl.trim())) {
      setError('Valid source name and http/https URL are required.');
      return;
    }
    setSaving(true);
    try {
      await updateCampaignSource(src.id, {
        name: editName.trim(),
        url: editUrl.trim(),
        category: editCategory,
        sourceType: editType,
        description: editDesc.trim(),
        isActive: src.isActive,
      });
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update source.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddSuggested = async () => {
    setSaving(true);
    setError(null);
    try {
      const existingUrls = new Set(sources.map((s) => s.url.toLowerCase()));
      for (const s of SUGGESTED_SOURCES) {
        if (!existingUrls.has(s.url.toLowerCase())) {
          await createCampaignSource(uid, s);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add suggested sources.');
    } finally {
      setSaving(false);
    }
  };

  const filteredSources = sources.filter((s) =>
    categoryFilter === 'All' ? true : s.category === categoryFilter,
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-blue-400">Discovery Infrastructure</p>
          <h1 className="font-display text-2xl font-bold text-white tracking-tight">
            Dynamic Source Directory
          </h1>
          <p className="text-sm text-slate-400 max-w-2xl">
            Add any marketplace, creator reward page, social search, or community directory. CLIPFORGE never assumes a fixed platform list or private API.
          </p>
        </div>

        <button
          type="button"
          onClick={handleAddSuggested}
          disabled={saving}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200 transition-colors whitespace-nowrap shrink-0"
        >
          <Sparkles className="w-3.5 h-3.5 text-violet-400" />
          <span>Add Optional Suggested Sources</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleAddSource}
          className="lg:col-span-4 bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-white">Add Custom Source</h2>

          {error && (
            <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">Source Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Creator Clips Discord Board"
              className="w-full px-3 py-2 text-sm bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">Source URL</label>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/campaigns"
              className="w-full px-3 py-2 text-sm bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as SourceCategory)}
                className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white focus:outline-none focus:border-blue-500"
              >
                {SOURCE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Source Type</label>
              <select
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value as SourceType)}
                className="w-full px-3 py-2 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white focus:outline-none focus:border-blue-500"
              >
                {SOURCE_TYPES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-300">Description</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Notes on what campaigns or creators appear on this source..."
              className="w-full px-3 py-2 text-sm bg-[#080A0F] border border-white/10 rounded-lg text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500 resize-none"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>{saving ? 'Saving Source...' : 'Add to Directory'}</span>
          </button>
        </form>

        <div className="lg:col-span-8 bg-[#10131C] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-3">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-blue-400" />
              <h2 className="font-display text-base font-semibold text-white">
                Configured Sources ({filteredSources.length})
              </h2>
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-slate-200 focus:outline-none focus:border-blue-500"
            >
              <option value="All">All Categories</option>
              {SOURCE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {filteredSources.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm text-slate-300">No sources configured yet.</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Add your own clipping portals, creator pages, or Discord/Telegram references on the left—or optionally load the suggested starter sources above.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {filteredSources.map((src) => {
                const safeUrl = sanitizeHref(src.url);
                const isEditing = editingId === src.id;

                if (isEditing) {
                  return (
                    <div key={src.id} className="py-4 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="px-3 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
                        />
                        <input
                          type="url"
                          value={editUrl}
                          onChange={(e) => setEditUrl(e.target.value)}
                          className="px-3 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
                        />
                        <select
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as SourceCategory)}
                          className="px-3 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
                        >
                          {SOURCE_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>{cat}</option>
                          ))}
                        </select>
                        <select
                          value={editType}
                          onChange={(e) => setEditType(e.target.value as SourceType)}
                          className="px-3 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
                        >
                          {SOURCE_TYPES.map((st) => (
                            <option key={st} value={st}>{st}</option>
                          ))}
                        </select>
                      </div>
                      <input
                        type="text"
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                        placeholder="Description"
                        className="w-full px-3 py-1.5 text-xs bg-[#080A0F] border border-white/10 rounded-lg text-white"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(src)}
                          disabled={saving}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Save</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-white/[0.06] text-slate-300"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Cancel</span>
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={src.id}
                    className="py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <p className="text-sm font-medium text-white truncate">{src.name}</p>
                        <span
                          className={`text-[11px] font-medium ${
                            src.isActive ? 'text-emerald-400' : 'text-slate-500'
                          }`}
                        >
                          {src.isActive ? 'Active' : 'Inactive'}
                        </span>
                        {src.isSuggested && (
                          <span className="text-[11px] text-violet-400">Suggested</span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400">
                        {src.category} · {src.sourceType}
                      </p>
                      {src.description && (
                        <p className="text-xs text-slate-500 line-clamp-2">{src.description}</p>
                      )}
                      {safeUrl && (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 truncate max-w-full"
                        >
                          <span className="truncate">{safeUrl}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          setError(null);
                          try {
                            await updateCampaignSource(src.id, { isActive: !src.isActive });
                          } catch (err) {
                            setError(extractReadableFirestoreError(err, 'Failed to toggle source status.'));
                          }
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          src.isActive
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                            : 'bg-white/[0.04] border-white/10 text-slate-400 hover:text-white'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>{src.isActive ? 'Active' : 'Paused'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditing(src)}
                        className="p-2 text-slate-400 hover:text-blue-400 rounded-lg border border-white/[0.08] hover:border-blue-500/30 transition-colors"
                        aria-label={`Edit ${src.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setError(null);
                          try {
                            await deleteCampaignSource(src.id);
                          } catch (err) {
                            setError(extractReadableFirestoreError(err, 'Failed to delete source.'));
                          }
                        }}
                        className="p-2 text-slate-400 hover:text-rose-400 rounded-lg border border-white/[0.08] hover:border-rose-500/30 transition-colors"
                        aria-label={`Delete ${src.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

