import { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FileText, Trash2, Upload, X } from 'lucide-react';
import { fetchRealSampleBatch } from '../api/hireiqApi';
import { validateResumeUploadBatch } from '../engine/workflowEngine';
import { UploadedResumeFile } from '../types/hireiq';

interface NewRunModalProps {
  open: boolean;
  isSubmitting?: boolean;
  onClose: () => void;
  onLaunchRun: (payload: {
    title: string;
    department: string;
    location: string;
    description: string;
    icalUrl?: string;
    interviewMode: 'online' | 'in_person';
    files: UploadedResumeFile[];
    rawFiles: File[];
  }) => Promise<void> | void;
}

export function NewRunModal({ open, isSubmitting = false, onClose, onLaunchRun }: NewRunModalProps) {
  const [title, setTitle] = useState('');
  const [department, setDepartment] = useState('Engineering');
  const [location, setLocation] = useState('Bengaluru, IN (Hybrid)');
  const [description, setDescription] = useState('');
  const [icalUrl, setIcalUrl] = useState('');
  const [interviewMode, setInterviewMode] = useState<'online' | 'in_person'>('online');
  const [rawFiles, setRawFiles] = useState<Array<{ name: string; sizeKb: number; file?: File }>>([]);
  const [loadingSample, setLoadingSample] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const validation = validateResumeUploadBatch(rawFiles);

  const handleFilePick = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const added = Array.from(fileList).map((f) => ({
      name: f.name,
      sizeKb: Math.max(1, Math.round(f.size / 1024)),
      file: f,
    }));
    setRawFiles((prev) => [...prev, ...added]);
    setFormError(null);
  };

  const handleLoadSampleBatch = async () => {
    setFormError(null);
    setLoadingSample(true);
    try {
      const sample = await fetchRealSampleBatch();
      if (sample.files.length === 0) {
        setFormError('No sample resume files found on backend (/api/sample-data). Please upload files directly.');
        return;
      }
      setRawFiles(
        sample.files.map((f) => ({
          name: f.name,
          sizeKb: Math.max(1, Math.round(f.size / 1024)),
          file: f,
        }))
      );
      if (!title.trim()) {
        setTitle('Senior Full-Stack AI Engineer');
      }
      if (!description.trim() && sample.jobDescription) {
        setDescription(sample.jobDescription);
      }
    } catch (err: any) {
      setFormError(err?.message || 'Sign in to load real sample resumes from the backend.');
    } finally {
      setLoadingSample(false);
    }
  };

  const handleRemoveFile = (index: number) => {
    setRawFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setFormError('Please enter a job title before launching the workflow.');
      return;
    }
    if (description.trim().length < 20) {
      setFormError('Please enter a job description (at least 20 characters) for Agent 1 to extract weights.');
      return;
    }
    if (validation.validCount === 0) {
      setFormError('Please upload at least one valid .pdf, .docx, .txt, or .zip resume (or load the sample batch).');
      return;
    }

    const actualFiles = rawFiles
      .map((item) => item.file)
      .filter((f): f is File => Boolean(f));

    try {
      await onLaunchRun({
        title: title.trim(),
        department: department.trim() || 'Engineering',
        location: location.trim() || 'Remote',
        description: description.trim(),
        icalUrl: icalUrl.trim() || undefined,
        interviewMode,
        files: validation.items,
        rawFiles: actualFiles,
      });

      // Reset form
      setTitle('');
      setDescription('');
      setIcalUrl('');
      setRawFiles([]);
      setFormError(null);
      onClose();
    } catch (err: any) {
      setFormError(err?.message || 'Failed to launch hiring workflow.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-run-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2
              id="new-run-modal-title"
              className="font-display text-lg font-bold text-slate-900"
            >
              Launch New Hiring Workflow
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Feeds START: Recruiter UI and dispatches parallel LangGraph preparation branches.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 text-slate-400 hover:text-slate-700 rounded-lg focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto px-6 py-5 space-y-5">
          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="job-title-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Job Title
              </label>
              <input
                id="job-title-input"
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setFormError(null);
                }}
                placeholder="e.g. Senior Backend & AI Engineer"
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label htmlFor="job-dept-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Department
              </label>
              <input
                id="job-dept-input"
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label htmlFor="job-loc-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Location
              </label>
              <input
                id="job-loc-input"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div>
            <label htmlFor="job-desc-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Job Description (Input to 1. JD Analysis Agent)
            </label>
            <textarea
              id="job-desc-input"
              rows={4}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setFormError(null);
              }}
              placeholder="Paste required skills, responsibilities, and evaluation criteria..."
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
            />
          </div>

          {/* Resume Upload Dropzone + Pre-validation */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700">
                Candidate Resumes (Checked by Input Validation)
              </label>
              <button
                type="button"
                onClick={handleLoadSampleBatch}
                disabled={loadingSample}
                className="text-xs font-medium text-blue-700 hover:text-blue-900 disabled:opacity-50"
              >
                {loadingSample ? 'Fetching sample files...' : 'Load sample resumes from server (real PDF/DOCX)'}
              </button>
            </div>

            <div className="border border-dashed border-slate-300 rounded-xl p-5 bg-slate-50/70 text-center">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,.txt,.zip"
                onChange={(e) => handleFilePick(e.target.files)}
                className="hidden"
                aria-label="Upload resume files"
              />
              <Upload className="h-5 w-5 text-slate-400 mx-auto" />
              <p className="mt-2 text-sm text-slate-700">
                Select multiple resumes in <span className="font-mono text-xs">.pdf</span> or{' '}
                <span className="font-mono text-xs">.docx</span> format
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-3 px-4 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
              >
                Choose Files
              </button>
            </div>

            {validation.items.length > 0 && (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">
                    Validation Preview
                  </span>
                  <span className="font-mono text-slate-600 tabular-nums">
                    {validation.validCount} valid · {validation.duplicateCount} duplicate ·{' '}
                    {validation.invalidTypeCount} unsupported
                  </span>
                </div>
                <ul className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                  {validation.items.map((item, idx) => (
                    <li
                      key={`${item.id}-${idx}`}
                      className="px-4 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {item.valid ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <AlertCircle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                        )}
                        <FileText className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="font-mono text-slate-800 truncate">{item.name}</span>
                        {item.issue && (
                          <span className="text-rose-700 truncate">({item.issue})</span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono text-slate-400 tabular-nums">
                          {item.sizeKb} KB
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveFile(idx)}
                          aria-label={`Remove ${item.name}`}
                          className="text-slate-400 hover:text-rose-600 p-1 rounded"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Optional Scheduling Config */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="job-ical-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Recruiter iCal URL (Optional · Agent 5)
              </label>
              <input
                id="job-ical-input"
                type="url"
                value={icalUrl}
                onChange={(e) => setIcalUrl(e.target.value)}
                placeholder="https://calendar.google.com/calendar/ical/..."
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label htmlFor="job-mode-select" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Interview Mode
              </label>
              <select
                id="job-mode-select"
                value={interviewMode}
                onChange={(e) => setInterviewMode(e.target.value as 'online' | 'in_person')}
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
              >
                <option value="online">Online (Google Meet)</option>
                <option value="in_person">In-Person</option>
              </select>
            </div>
          </div>

          {/* Footer Buttons */}
          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors"
            >
              {isSubmitting ? 'Running LangGraph Pipeline...' : 'Start Multi-Agent Workflow'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
