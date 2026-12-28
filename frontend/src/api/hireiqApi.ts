export interface BackendUser {
  id: number;
  username: string;
  email: string;
  company_name?: string;
  role: string;
  created_at?: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: BackendUser;
}

export interface BootstrapResponse {
  user: BackendUser;
  sessions: any[];
  statistics: {
    total_sessions: number;
    total_candidates: number;
    recent_sessions: any[];
  };
  audit_logs: any[];
  dispatched_emails: any[];
}

export interface RunWorkflowPayload {
  sessionName: string;
  jobDescription: string;
  department?: string;
  location?: string;
  icalUrl?: string;
  interviewMode?: 'online' | 'in_person';
  files: File[];
}

export interface IncrementalDecisionPayload {
  runId: string;
  candidateUid: string;
  decision: 'APPROVE INTERVIEW' | 'REJECT' | 'HOLD';
  notes?: string;
  selectedSlot?: string;
  subject?: string;
  body?: string;
}

export interface BatchDecisionItemPayload {
  candidate_uid: string;
  decision: 'APPROVE INTERVIEW' | 'REJECT' | 'HOLD';
  notes?: string;
  selected_slot?: string;
  subject?: string;
  body?: string;
}

const TOKEN_STORAGE_KEY = 'hireiq_access_token';
const API_BASE = (import.meta as any).env?.VITE_API_BASE_URL || '';

export function getStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors in restricted environments
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const errData = await res.json();
      if (errData?.detail) {
        detail = typeof errData.detail === 'string' ? errData.detail : JSON.stringify(errData.detail);
      }
    } catch {
      // ignore non-json errors
    }
    throw new Error(detail);
  }

  return res.json() as Promise<T>;
}

export async function checkBackendHealth(): Promise<{ status: string; llm_configured: boolean; gemini_model: string }> {
  return apiFetch('/api/health');
}

export async function loginUser(username: string, password: string): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  setStoredToken(data.access_token);
  return data;
}

export async function registerUser(payload: {
  username: string;
  email: string;
  companyName: string;
  password: string;
}): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: payload.username,
      email: payload.email,
      company_name: payload.companyName,
      password: payload.password,
    }),
  });
  setStoredToken(data.access_token);
  return data;
}

export async function fetchCurrentUser(): Promise<{ user: BackendUser }> {
  return apiFetch('/api/auth/me');
}

export async function fetchDashboardBootstrap(): Promise<BootstrapResponse> {
  return apiFetch('/api/dashboard/bootstrap');
}

export async function launchBackendWorkflow(payload: RunWorkflowPayload): Promise<any> {
  const formData = new FormData();
  formData.append('session_name', payload.sessionName);
  formData.append('job_description', payload.jobDescription);
  formData.append('department', payload.department || 'Engineering');
  formData.append('location', payload.location || 'Remote');
  formData.append('interview_mode', payload.interviewMode || 'online');
  if (payload.icalUrl) {
    formData.append('ical_url', payload.icalUrl);
  }
  for (const file of payload.files) {
    formData.append('files', file, file.name);
  }

  return apiFetch('/api/workflows/run', {
    method: 'POST',
    body: formData,
  });
}

export async function startBackendWorkflowAsync(
  payload: RunWorkflowPayload
): Promise<{ run_id: string; session_id: number; status: string; current_step: string }> {
  const formData = new FormData();
  formData.append('session_name', payload.sessionName);
  formData.append('job_description', payload.jobDescription);
  formData.append('department', payload.department || 'Engineering');
  formData.append('location', payload.location || 'Remote');
  formData.append('interview_mode', payload.interviewMode || 'online');
  if (payload.icalUrl) {
    formData.append('ical_url', payload.icalUrl);
  }
  for (const file of payload.files) {
    formData.append('files', file, file.name);
  }

  return apiFetch('/api/workflows/start', {
    method: 'POST',
    body: formData,
  });
}

export function subscribeWorkflowEvents(
  runId: string,
  handlers: {
    onEvent: (event: any) => void;
    onStatus: (statusData: { status: string; current_node?: string }) => void;
    onError?: (err: any) => void;
  },
  options?: { skipHistory?: boolean }
): () => void {
  const token = getStoredToken() || '';
  const skipParam = options?.skipHistory ? '&skip_history=1' : '';
  const url = `${API_BASE}/api/workflows/${encodeURIComponent(runId)}/events?token=${encodeURIComponent(token)}${skipParam}`;
  const es = new EventSource(url);

  es.onmessage = (msg) => {
    try {
      const parsed = JSON.parse(msg.data);
      handlers.onEvent(parsed);
    } catch {
      // ignore malformed frames
    }
  };

  es.addEventListener('status', (msg: MessageEvent) => {
    try {
      const parsed = JSON.parse(msg.data);
      handlers.onStatus(parsed);
    } catch {
      handlers.onStatus({ status: 'awaiting_review' });
    }
    es.close();
  });

  es.onerror = (err) => {
    if (handlers.onError) {
      handlers.onError(err);
    }
    es.close();
  };

  return () => es.close();
}

export async function deleteBackendSession(sessionId: number): Promise<void> {
  await apiFetch(`/api/dashboard/sessions/${sessionId}`, { method: 'DELETE' });
}

export async function exportSessionCsv(sessionId: number): Promise<string> {
  const token = getStoredToken();
  const resp = await fetch(`${API_BASE}/api/dashboard/sessions/${sessionId}/export.csv`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!resp.ok) {
    throw new Error(`CSV export failed (HTTP ${resp.status})`);
  }
  const disposition = resp.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] || `hireiq_session_${sessionId}.csv`;
  const blob = await resp.blob();
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.URL.revokeObjectURL(url);
  return filename;
}

export async function fetchRealSampleBatch(): Promise<{ jobDescription: string; files: File[] }> {
  const manifest = await apiFetch<{
    job_description: string;
    files: Array<{ name: string; size_bytes: number; download_url: string }>;
  }>('/api/sample-data');

  const token = getStoredToken();
  const realFiles: File[] = [];
  for (const item of manifest.files || []) {
    const resp = await fetch(`${API_BASE}${item.download_url}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) continue;
    const blob = await resp.blob();
    realFiles.push(new File([blob], item.name, { type: blob.type || 'application/octet-stream' }));
  }

  return {
    jobDescription: manifest.job_description || '',
    files: realFiles,
  };
}

export interface ParsedJdFileResponse {
  filename: string;
  job_title: string;
  department: string;
  work_location: string;
  description: string;
  raw_text: string;
  requirements: string[];
  qualifications: string[];
  experience: string;
  key_responsibilities: string[];
  ai_extracted: boolean;
}

export async function parseJdFile(file: File): Promise<ParsedJdFileResponse> {
  const formData = new FormData();
  formData.append('file', file, file.name);
  return apiFetch('/api/jd/parse-file', {
    method: 'POST',
    body: formData,
  });
}

export async function submitBatchDecisions(payload: {
  runId: string;
  decisions: BatchDecisionItemPayload[];
  autoConfirmSlots?: boolean;
  background?: boolean;
}): Promise<any> {
  return apiFetch(`/api/workflows/${encodeURIComponent(payload.runId)}/review-decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      incremental: true,
      auto_confirm_slots: payload.autoConfirmSlots ?? true,
      background: payload.background ?? false,
      decisions: payload.decisions,
    }),
  });
}

export async function submitManualReviewDecisions(payload: {
  runId: string;
  items: Array<{ candidate_uid: string; action: 'APPROVE' | 'REJECT'; notes?: string }>;
}): Promise<any> {
  return apiFetch(`/api/workflows/${encodeURIComponent(payload.runId)}/manual-review-decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: payload.items,
    }),
  });
}

export async function submitIncrementalDecision(payload: IncrementalDecisionPayload): Promise<any> {
  return apiFetch(`/api/workflows/${encodeURIComponent(payload.runId)}/review-decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      incremental: true,
      auto_confirm_slots: true,
      decisions: [
        {
          candidate_uid: payload.candidateUid,
          decision: payload.decision,
          notes: payload.notes || '',
          selected_slot: payload.selectedSlot,
          subject: payload.subject,
          body: payload.body,
        },
      ],
    }),
  });
}

export async function confirmWorkflowSlots(payload: {
  runId: string;
  action: 'confirm' | 'request_new_availability' | 'return_to_recruiter';
  confirmedCandidateUids?: string[];
  newIcalUrl?: string;
  manualSlots?: Array<Record<string, any>>;
  background?: boolean;
}): Promise<any> {
  return apiFetch(`/api/workflows/${encodeURIComponent(payload.runId)}/confirm-slots`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: payload.action,
      confirmed_candidate_uids: payload.confirmedCandidateUids,
      new_ical_url: payload.newIcalUrl || undefined,
      manual_slots: payload.manualSlots || undefined,
      background: payload.background ?? false,
    }),
  });
}

export interface SmtpSettings {
  sender_email: string;
  sender_name: string;
  smtp_server: string;
  smtp_port: number;
  smtp_username: string;
  has_credentials: boolean;
  imap_server: string;
  imap_port: number;
  use_tls: boolean;
  test_mode: boolean;
}

export async function fetchSmtpSettings(): Promise<SmtpSettings> {
  return apiFetch('/api/settings/smtp');
}

export async function saveSmtpSettings(payload: {
  sender_email: string;
  sender_name: string;
  smtp_server: string;
  smtp_port: number;
  smtp_username?: string;
  smtp_password?: string;
  imap_server?: string;
  imap_port?: number;
  use_tls: boolean;
  test_mode: boolean;
}): Promise<SmtpSettings> {
  return apiFetch('/api/settings/smtp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function sendSmtpTestEmail(toEmail: string): Promise<{
  test_mode: boolean;
  emails_sent: number;
  sent_emails: any[];
  failed_emails: any[];
}> {
  return apiFetch('/api/settings/smtp/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ to_email: toEmail }),
  });
}

export interface CalendarSettings {
  ical_url: string;
  google_calendar_id: string;
  timezone: string;
  interview_duration_minutes: number;
  buffer_minutes: number;
  work_hours_start: string;
  work_hours_end: string;
  allow_fallback_slots: boolean;
  has_google_credentials: boolean;
}

export async function fetchCalendarSettings(): Promise<CalendarSettings> {
  return apiFetch('/api/settings/calendar');
}

export async function saveCalendarSettings(payload: {
  ical_url?: string;
  google_calendar_id?: string;
  google_client_id?: string;
  google_client_secret?: string;
  google_refresh_token?: string;
  timezone: string;
  interview_duration_minutes: number;
  buffer_minutes: number;
  work_hours_start: string;
  work_hours_end: string;
  allow_fallback_slots: boolean;
}): Promise<CalendarSettings> {
  return apiFetch('/api/settings/calendar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function submitInboundCandidateReply(payload: {
  runId: string;
  candidateEmail: string;
  subject: string;
  body: string;
  candidateUid?: string;
}): Promise<any> {
  return apiFetch(`/api/workflows/${encodeURIComponent(payload.runId)}/inbound-reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      candidate_email: payload.candidateEmail,
      subject: payload.subject,
      body: payload.body,
      candidate_uid: payload.candidateUid || undefined,
    }),
  });
}

export async function pollCandidateImapReplies(runId: string): Promise<any> {
  return apiFetch(`/api/workflows/${encodeURIComponent(runId)}/poll-replies`, {
    method: 'POST',
  });
}
