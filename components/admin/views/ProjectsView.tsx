"use client";

import { useState, useEffect, type ReactNode } from "react";
import { useAuth } from "@/lib/auth";
import { permsFor, money, type Project, type ProjectPhoto } from "@/lib/admin";
import { Card, THead, Table, Pill, PrimaryBtn, Modal, Field, inputCls, SearchInput, Spinner } from "../ui";
import { dropRing, notifyDropIssue, useImageDrop } from "../DropZone";
import PhotoTileControls from "../PhotoTileControls";
import { getStorageUrl } from "@/lib/storage-url";
import { movePhoto, savePhotoOrder } from "@/lib/photo-order";

const CATEGORIES = ["", "ICI", "Residential"];
const PURPOSE_TYPES = ["", "Education", "Emergency Services", "Retail", "Recreation", "Transportation", "Maintenance Yard", "Storage", "Other"];
const CONSTRUCTION_TYPES = ["", "New Construction", "Renovation", "Retrofit", "Restoration", "Interior Fit-out", "Addition", "Demolition"];
const CONTRACT_TYPES = ["", "General Contracting", "Construction Management", "Prime Contractor", "Design-Build", "Cost-Plus", "Project Management", "Private"];

function FilterSelect({
  value,
  onChange,
  children,
  active,
  widthCls = "max-w-[11rem]",
}: {
  value: string;
  onChange: (v: string) => void;
  children: ReactNode;
  active?: boolean;
  widthCls?: string;
}) {
  const isActive = active ?? value !== "All";
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${widthCls} cursor-pointer appearance-none truncate rounded-md border py-1.5 pl-3 pr-8 text-sm outline-none transition-colors focus:ring-1 focus:ring-brand-500 ${
          isActive
            ? "border-brand-300 bg-brand-50 font-medium text-brand-800"
            : "border-concrete-200 bg-surface text-ink hover:border-concrete-300"
        }`}
      >
        {children}
      </select>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        className={`pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${isActive ? "text-brand-500" : "text-concrete-400"}`}
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </div>
  );
}

const empty = () => ({
  name: "", location: "",
  category: "", type: "", constructionType: "", dateCompleted: "", owner: "", architect: "",
  contractType: "", value: "", grossFloorArea: "", description: "",
});

export default function ProjectsView() {
  const { user } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [fCategory, setFCategory] = useState("All");
  const [fType, setFType] = useState("All");
  const [sort, setSort] = useState("filter");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;

  // Staged photos for new-project create flow
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);

  // Live photos for edit flow
  const [editPhotos, setEditPhotos] = useState<ProjectPhoto[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [reorderingPhotos, setReorderingPhotos] = useState(false);

  useEffect(() => {
    if (!user) return;
    fetch(`/api/projects?userId=${user.id}`)
      .then((r) => r.json())
      .then((d) => setProjects(Array.isArray(d) ? d : []))
      .catch(() => setProjects([]));
  }, [user]);

  // Reset to the first page whenever the filters, search, or sort change.
  useEffect(() => { setPage(1); }, [q, fCategory, fType, sort]);

  // The Type filter only applies to ICI; reset it when leaving ICI.
  useEffect(() => { if (fCategory !== "ICI") setFType("All"); }, [fCategory]);

  const resetPhotos = () => {
    previews.forEach((url) => URL.revokeObjectURL(url));
    setPendingFiles([]);
    setPreviews([]);
  };

  const openCreate = () => {
    setForm(empty());
    setEditingId(null);
    resetPhotos();
    setSaving(false);
    setOpen(true);
  };

  const openEdit = (p: Project) => {
    setForm({
      name: p.name, location: p.location,
      category: p.category ?? "", type: p.type, constructionType: p.constructionType ?? "", dateCompleted: p.dateCompleted, owner: p.owner,
      architect: p.architect, contractType: p.contractType,
      value: p.value ? String(p.value) : "", grossFloorArea: p.grossFloorArea,
      description: p.description,
    });
    setEditPhotos(p.photos ?? []);
    setEditingId(p.id);
    setSaving(false);
    setOpen(true);
  };

  const closeModal = () => {
    setOpen(false);
    setSaving(false);
    resetPhotos();
  };

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const handleUploadEditPhoto = async (files: File[]) => {
    if (!files.length || !editingId) return;
    setUploadingPhoto(true);
    try {
      for (const file of files) {
        const fd = new FormData();
        fd.append("file", file);
        if (user?.id) fd.append("userId", user.id);
        const res = await fetch(`/api/projects/${editingId}/photos`, { method: "POST", body: fd });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          notifyDropIssue(data.error ?? "Upload failed. Please try again.");
          break;
        }
        const photo = await res.json();
        setEditPhotos((prev) => [...prev, photo]);
      }
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleDeleteEditPhoto = async (photoId: number) => {
    if (!editingId) return;
    const res = await fetch(`/api/projects/${editingId}/photos/${photoId}`, { method: "DELETE" });
    if (!res.ok) {
      alert("Could not delete the photo. Please try again.");
      return;
    }
    setEditPhotos((prev) => prev.filter((p) => p.id !== photoId));
  };

  // Saved as soon as it's moved, like the uploads and deletions beside it —
  // the photo section of this dialog has always worked on the live project
  // rather than waiting for Save.
  const handleMoveEditPhoto = async (from: number, to: number) => {
    if (!editingId || reorderingPhotos) return;
    const previous = editPhotos;
    const next = movePhoto(editPhotos, from, to);
    if (next === previous) return;
    setEditPhotos(next);
    setReorderingPhotos(true);
    const ok = await savePhotoOrder(editingId, next.map((p) => p.id));
    if (!ok) {
      setEditPhotos(previous);
      alert("Could not save the new photo order. Please try again.");
    }
    setReorderingPhotos(false);
  };

  const addFiles = (files: File[]) => {
    if (!files.length) return;
    const newPreviews = files.map((f) => URL.createObjectURL(f));
    setPendingFiles((prev) => [...prev, ...files]);
    setPreviews((prev) => [...prev, ...newPreviews]);
  };

  const removeFile = (i: number) => {
    URL.revokeObjectURL(previews[i]);
    setPendingFiles((prev) => prev.filter((_, idx) => idx !== i));
    setPreviews((prev) => prev.filter((_, idx) => idx !== i));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingId) {
        const res = await fetch(`/api/projects/${editingId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(form),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          alert(data.error ?? "Could not save changes. Please try again.");
          return;
        }
        const updated = await res.json();
        setProjects((prev) => prev.map((p) => p.id === editingId ? { ...p, ...updated, photos: editPhotos } : p));
      } else {
        const res = await fetch("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...form, userId: user?.id }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          alert(data.error ?? "Could not create the project. Please try again.");
          return;
        }
        const created = await res.json();

        // Upload any staged photos now that we have the project ID
        if (pendingFiles.length > 0) {
          const uploaded: { id: number; path: string; order: number }[] = [];
          for (const file of pendingFiles) {
            const fd = new FormData();
            fd.append("file", file);
            const pr = await fetch(`/api/projects/${created.id}/photos`, { method: "POST", body: fd });
            if (pr.ok) uploaded.push(await pr.json());
          }
          created.photos = uploaded;
        }

        setProjects((prev) => [created, ...prev]);
      }
      closeModal();
    } catch {
      alert("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (deletingId) return;
    if (!confirm("Delete this project? All related data (photos, tasks, milestones) will be deleted too.")) return;
    setDeletingId(id);
    await fetch(`/api/projects/${id}`, { method: "DELETE" });
    setProjects((prev) => prev.filter((p) => p.id !== id));
    setDeletingId(null);
  };

  const editPhotoDrop = useImageDrop({ onFiles: handleUploadEditPhoto, disabled: uploadingPhoto });
  const newPhotoDrop = useImageDrop({ onFiles: addFiles });

  if (!user) return null;
  const perms = permsFor(user.role);

  // Filter options derived from the actual data.
  const categoryOptions = Array.from(new Set(projects.map((p) => p.category).filter(Boolean))).sort() as string[];
  // Purpose types apply to commercial (non-residential) projects only.
  const typeOptions = Array.from(
    new Set(projects.filter((p) => p.category !== "Residential").map((p) => p.type).filter(Boolean))
  ).sort() as string[];

  const needle = q.trim().toLowerCase();
  const filtered = projects.filter((x) => {
    if (needle && ![x.name, x.location, x.type, x.contractType].some((v) => (v ?? "").toLowerCase().includes(needle))) return false;
    if (fCategory !== "All" && x.category !== fCategory) return false;
    if (fType !== "All" && x.type !== fType) return false;
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    switch (sort) {
      case "value-asc": return (a.value || 0) - (b.value || 0);
      case "name-asc": return a.name.localeCompare(b.name);
      case "completed-asc":
      case "completed-desc": {
        const av = a.dateCompleted, bv = b.dateCompleted;
        if (!av && !bv) return 0;
        if (!av) return 1; // projects with no completion date sort last
        if (!bv) return -1;
        return sort === "completed-desc" ? bv.localeCompare(av) : av.localeCompare(bv);
      }
      default: return 0;
    }
  });

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paged = sorted.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const clearFilters = () => { setFCategory("All"); setFType("All"); setSort("filter"); setQ(""); };

  return (
    <>
      <Card title="All projects" right={
        <div className="flex items-center gap-3">
          <SearchInput value={q} onChange={setQ} placeholder="Search projects…" />
          {perms.editProjects && <PrimaryBtn onClick={openCreate}>+ New project</PrimaryBtn>}
        </div>
      }>
        <div className="flex flex-wrap items-center gap-2.5 border-b border-concrete-100 px-5 py-4">
          <FilterSelect value={fCategory} onChange={setFCategory}>
            <option value="All">All categories</option>
            {categoryOptions.map((c) => <option key={c} value={c}>{c}</option>)}
          </FilterSelect>
          {fCategory === "ICI" && (
            <FilterSelect value={fType} onChange={setFType}>
              <option value="All">All types</option>
              {typeOptions.map((t) => <option key={t} value={t}>{t}</option>)}
            </FilterSelect>
          )}
          <button
            onClick={clearFilters}
            className="font-display text-xs font-medium text-concrete-500 transition-colors hover:text-ink hover:underline"
          >
            Clear filters
          </button>
          <div className="ml-auto flex items-center gap-2.5">
            <FilterSelect value={sort} onChange={setSort} active={sort !== "filter"} widthCls="w-auto">
              <option value="filter">Filter</option>
              <option value="completed-desc">Newest</option>
              <option value="completed-asc">Oldest</option>
              <option value="name-asc">Name (A → Z)</option>
              <option value="value-asc">Value (min → max)</option>
            </FilterSelect>
            <span className="font-mono text-[11px] text-concrete-500">
              {sorted.length} of {projects.length}
            </span>
          </div>
        </div>
        <Table>
          <THead cols={["Project", "Type", "Contract", "Value", "Completed", ""]} />
          <tbody>
            {paged.map((x) => (
              <tr key={x.id} className="border-b border-concrete-100 transition-colors last:border-0 hover:bg-brand-50/40">
                <td
                  className="cursor-pointer px-5 py-3"
                  onClick={() => (location.href = `/admin/projects/${x.id}`)}
                >
                  <div className="font-display font-semibold text-ink">{x.name}</div>
                  <div className="font-mono text-[11px] text-concrete-500">{x.location}</div>
                </td>
                <td className="px-5 py-3">
                  {x.category === "Residential"
                    ? <Pill text="Residential" />
                    : x.type ? <Pill text={x.type} /> : <span className="text-concrete-400">—</span>}
                </td>
                <td className="px-5 py-3 text-concrete-500">{x.contractType || "—"}</td>
                <td className="px-5 py-3 font-mono text-xs text-concrete-500">{x.value > 0 ? money(x.value) : "—"}</td>
                <td className="px-5 py-3 font-mono text-xs text-concrete-500">{x.dateCompleted ? x.dateCompleted.slice(0, 4) : "—"}</td>
                <td className="px-5 py-3 text-right">
                  {perms.editProjects && (
                    <div className="flex items-center justify-end gap-3">
                      <button
                        onClick={(e) => { e.stopPropagation(); openEdit(x); }}
                        className="font-display text-xs font-semibold text-brand-700 hover:text-brand-800"
                      >
                        Edit
                      </button>
                      <button
                        onClick={(e) => handleDelete(e, x.id)}
                        disabled={!!deletingId}
                        className="font-display text-xs font-semibold text-red-600 transition-opacity hover:text-red-700 disabled:opacity-50"
                      >
                        {deletingId === x.id ? "…" : "Delete"}
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>

        {sorted.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-concrete-100 px-5 py-3">
            <span className="font-mono text-[11px] text-concrete-500">
              Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, sorted.length)} of {sorted.length}
            </span>
            {totalPages > 1 && (
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setPage(currentPage - 1)}
                  disabled={currentPage === 1}
                  className="rounded-md border border-concrete-200 px-2.5 py-1 font-display text-xs font-semibold text-concrete-600 transition-colors hover:border-concrete-300 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Prev
                </button>
                {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                  <button
                    key={p}
                    onClick={() => setPage(p)}
                    className={`min-w-[2rem] rounded-md px-2.5 py-1 font-display text-xs font-semibold transition-colors ${
                      p === currentPage
                        ? "bg-brand-700 text-white"
                        : "border border-concrete-200 text-concrete-600 hover:border-concrete-300"
                    }`}
                  >
                    {p}
                  </button>
                ))}
                <button
                  onClick={() => setPage(currentPage + 1)}
                  disabled={currentPage === totalPages}
                  className="rounded-md border border-concrete-200 px-2.5 py-1 font-display text-xs font-semibold text-concrete-600 transition-colors hover:border-concrete-300 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        )}
      </Card>

      {open && (
        <Modal title={editingId ? "Edit project" : "New project"} onClose={closeModal}>
          <form onSubmit={handleSubmit} className="space-y-4">
            <Field label="Project name">
              <input
                required
                className={inputCls}
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder="e.g. Riverside Office Tower"
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Location">
                <input
                  className={inputCls}
                  value={form.location}
                  onChange={(e) => set("location", e.target.value)}
                  placeholder="e.g. Toronto, ON"
                />
              </Field>
              <Field label="Category">
                <select className={inputCls} value={form.category} onChange={(e) => set("category", e.target.value)}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c || "Select category…"}</option>)}
                </select>
              </Field>
              {form.category === "ICI" && (
                <Field label="Purpose type">
                  <select className={inputCls} value={form.type} onChange={(e) => set("type", e.target.value)}>
                    {PURPOSE_TYPES.map((t) => <option key={t} value={t}>{t || "Select purpose…"}</option>)}
                  </select>
                </Field>
              )}
              <Field label="Construction type">
                <select className={inputCls} value={form.constructionType} onChange={(e) => set("constructionType", e.target.value)}>
                  {CONSTRUCTION_TYPES.map((t) => <option key={t} value={t}>{t || "Select construction type…"}</option>)}
                </select>
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Owner">
                <input
                  className={inputCls}
                  value={form.owner}
                  onChange={(e) => set("owner", e.target.value)}
                  placeholder="e.g. City of Toronto"
                />
              </Field>
              <Field label="Architect">
                <input
                  className={inputCls}
                  value={form.architect}
                  onChange={(e) => set("architect", e.target.value)}
                  placeholder="e.g. Smith Architects Inc."
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Contract type">
                <select className={inputCls} value={form.contractType} onChange={(e) => set("contractType", e.target.value)}>
                  {CONTRACT_TYPES.map((t) => <option key={t} value={t}>{t || "Select contract…"}</option>)}
                </select>
              </Field>
              <Field label="Contract value ($)">
                <input
                  type="number"
                  min="0"
                  className={inputCls}
                  value={form.value}
                  onChange={(e) => set("value", e.target.value)}
                  placeholder="e.g. 5000000"
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Gross floor area">
                <input
                  className={inputCls}
                  value={form.grossFloorArea}
                  onChange={(e) => set("grossFloorArea", e.target.value)}
                  placeholder="e.g. 12,500 sq ft"
                />
              </Field>
              <Field label="Year completed">
                <input
                  type="number"
                  min="1900"
                  max="2100"
                  className={inputCls}
                  value={form.dateCompleted}
                  onChange={(e) => set("dateCompleted", e.target.value)}
                  placeholder="e.g. 2023"
                />
              </Field>
            </div>
            <Field label="Description">
              <textarea
                rows={3}
                className={inputCls}
                value={form.description}
                onChange={(e) => set("description", e.target.value)}
                placeholder="Brief project description…"
              />
            </Field>

            {/* Photos — edit mode: real-time upload/delete */}
            {editingId && (
              <Field label="Photos">
                <div {...editPhotoDrop.dropProps} className={`rounded-md ${dropRing(editPhotoDrop.dragging)}`}>
                {editPhotos.length > 0 && (
                  <>
                    <div className="mb-3 grid grid-cols-4 gap-2">
                      {editPhotos.map((ph, i) => (
                        <div key={ph.id} className="group relative aspect-square overflow-hidden rounded-lg bg-concrete-100">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={getStorageUrl(ph.path)} alt="" className="h-full w-full object-cover" />
                          <PhotoTileControls
                            index={i}
                            total={editPhotos.length}
                            busy={reorderingPhotos}
                            compact
                            onMove={handleMoveEditPhoto}
                            onDelete={() => handleDeleteEditPhoto(ph.id)}
                          />
                        </div>
                      ))}
                    </div>
                    {editPhotos.length > 1 && (
                      <p className="mb-3 text-[11px] text-concrete-400">
                        The first photo is the one the projects page shows on the card. Use the
                        arrows on a photo to move it; the order saves as you go.
                      </p>
                    )}
                  </>
                )}
                <label className={`flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-concrete-300 px-4 py-3 text-sm text-concrete-500 hover:border-brand-400 hover:text-brand-700 ${uploadingPhoto ? "pointer-events-none opacity-60" : ""}`}>
                  {uploadingPhoto
                    ? <Spinner className="h-4 w-4 shrink-0" />
                    : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 shrink-0">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="17 8 12 3 7 8" />
                        <line x1="12" y1="3" x2="12" y2="15" />
                      </svg>
                  }
                  {uploadingPhoto ? "Uploading…" : "Add photos, or drag them here"}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="sr-only"
                    disabled={uploadingPhoto}
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []).filter((f) => f.type.startsWith("image/"));
                      e.target.value = "";
                      handleUploadEditPhoto(files);
                    }}
                  />
                </label>
                </div>
              </Field>
            )}

            {/* Photos — only shown when creating */}
            {!editingId && (
              <Field label="Photos">
                <div {...newPhotoDrop.dropProps} className={`rounded-md ${dropRing(newPhotoDrop.dragging)}`}>
                <label className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-concrete-300 px-4 py-3 text-sm text-concrete-500 hover:border-brand-400 hover:text-brand-700">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 shrink-0">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="17 8 12 3 7 8" />
                    <line x1="12" y1="3" x2="12" y2="15" />
                  </svg>
                  {pendingFiles.length === 0
                    ? "Click to add photos, or drag them here"
                    : `${pendingFiles.length} photo${pendingFiles.length > 1 ? "s" : ""} selected, add more`}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="sr-only"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []).filter((f) => f.type.startsWith("image/"));
                      e.target.value = "";
                      addFiles(files);
                    }}
                  />
                </label>
                {previews.length > 0 && (
                  <div className="mt-3 grid grid-cols-4 gap-2">
                    {previews.map((src, i) => (
                      <div key={i} className="group relative aspect-square overflow-hidden rounded-lg bg-concrete-100">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={src} alt="" className="h-full w-full object-cover" />
                        <button
                          type="button"
                          onClick={() => removeFile(i)}
                          className="absolute right-1 top-1 hidden rounded-full bg-black/60 p-1 text-white group-hover:flex hover:bg-black/80"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-3 w-3">
                            <path d="M18 6 6 18M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                </div>
              </Field>
            )}

            <div className="flex justify-end gap-2 border-t border-concrete-100 pt-4">
              <button
                type="button"
                onClick={closeModal}
                className="rounded-md px-4 py-2 text-sm font-medium text-concrete-600 hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-md bg-brand-700 px-4 py-2 font-display text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
              >
                {saving
                  ? editingId
                    ? "Saving…"
                    : pendingFiles.length > 0
                      ? "Creating & uploading…"
                      : "Creating…"
                  : editingId
                    ? "Save changes"
                    : "Create project"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
