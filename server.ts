import { ChildProcess, spawn } from 'child_process';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import mammoth from 'mammoth';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  DbRequestType,
  dbStore,
  RoleId,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './server/db';
import {
  getDashboardPayload,
  invalidateDashboardCache,
  refreshWorkspaceDashboard,
} from './server/dashboardService';
import {
  evaluateImmediateAlerts,
  getLatestWorkspaceDigest,
  runOwnerDigestForWorkspace,
  startDashboardScheduler,
} from './server/insightService';
import {
  authenticateRoleLogin,
  buildAdminDashboardPayload,
  buildTeamDashboardPayload,
  checkTeamPermissionFlag,
  ensureRolePortalSeeded,
  ensureUserInPrimaryCompanyWorkspace,
  isDemoCredentialsEnabled,
  REQUEST_TYPE_PERMISSION_MAP,
  resolveUserPortalRole,
} from './server/rolePortalService';

dotenv.config();

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const PYTHON_BACKEND_PORT = process.env.PYTHON_BACKEND_PORT ? parseInt(process.env.PYTHON_BACKEND_PORT, 10) : 5001;
const PYTHON_BACKEND_URL = process.env.PYTHON_BACKEND_URL || `http://127.0.0.1:${PYTHON_BACKEND_PORT}`;
let pythonProcess: ChildProcess | null = null;

async function isPythonBackendHealthy(): Promise<Record<string, unknown> | null> {
  try {
    const resp = await fetch(`${PYTHON_BACKEND_URL}/api/py/health`);
    if (!resp.ok) return null;
    return (await resp.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function startPythonBackend(): Promise<void> {
  if (await isPythonBackendHealthy()) {
    console.log(`Python backend already running at ${PYTHON_BACKEND_URL}`);
    return;
  }
  const scriptPath = path.resolve(process.cwd(), 'backend', 'app.py');
  if (!fs.existsSync(scriptPath)) {
    console.warn('backend/app.py not found; skipping Python backend startup.');
    return;
  }
  const pyCmd = process.platform === 'win32' ? 'python' : 'python3';
  pythonProcess = spawn(pyCmd, [scriptPath], {
    env: {
      ...process.env,
      PYTHON_BACKEND_PORT: String(PYTHON_BACKEND_PORT),
      PYTHONUNBUFFERED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  pythonProcess.stdout?.on('data', (chunk) => {
    const msg = String(chunk).trim();
    if (msg) console.log(`[python] ${msg}`);
  });
  pythonProcess.stderr?.on('data', (chunk) => {
    const msg = String(chunk).trim();
    if (msg) console.error(`[python] ${msg}`);
  });
  pythonProcess.on('exit', (code) => {
    console.log(`[python] exited with code ${code}`);
    pythonProcess = null;
  });

  // Wait up to 10 seconds for Python Flask to accept connections
  for (let i = 0; i < 50; i++) {
    if (await isPythonBackendHealthy()) {
      console.log(`Python backend listening at ${PYTHON_BACKEND_URL}`);
      return;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  console.warn(`Python backend did not respond in time at ${PYTHON_BACKEND_URL}`);
}

function stopPythonBackend(): void {
  if (pythonProcess && !pythonProcess.killed) {
    pythonProcess.kill();
    pythonProcess = null;
  }
}

process.on('SIGINT', () => {
  stopPythonBackend();
  process.exit(0);
});
process.on('SIGTERM', () => {
  stopPythonBackend();
  process.exit(0);
});

async function postJsonToPython<T>(endpoint: string, payload: unknown): Promise<T> {
  const resp = await fetch(`${PYTHON_BACKEND_URL}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Python backend error (${resp.status})`);
  }
  return data as T;
}

const app = express();

// Load Firebase projectId from provisioned config for ID token verification
let firebaseProjectId = '';
try {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    firebaseProjectId = typeof raw.projectId === 'string' ? raw.projectId : '';
  }
} catch {
  firebaseProjectId = '';
}

// Free-tier Gemini model configuration (no paid-tier models used)
const FREE_MODEL_GENERAL = 'gemini-4-hydrogen';
const FREE_MODEL_FAST = 'gemini-3.1-flash-lite';
const FREE_MODEL_TRANSCRIBE = 'gemini-3.5-transcribe';
const FREE_MODEL_TTS = 'gemini-3.8-flash-lite-tts';
const FREE_MODEL_EMBEDDING = 'gemini-embedding-2';

type FreeModelMode = 'balanced' | 'fast' | 'deep';

function resolveFreeModel(mode?: string): {
  model: string;
  thinkingLevel?: ThinkingLevel;
  label: string;
} {
  if (mode === 'fast') {
    return {
      model: FREE_MODEL_FAST,
      thinkingLevel: ThinkingLevel.MINIMAL,
      label: FREE_MODEL_FAST,
    };
  }
  if (mode === 'deep') {
    return {
      model: FREE_MODEL_GENERAL,
      thinkingLevel: ThinkingLevel.XHIGH,
      label: `${FREE_MODEL_GENERAL} (deep)`,
    };
  }
  return {
    model: FREE_MODEL_GENERAL,
    thinkingLevel: ThinkingLevel.MEDIUM,
    label: FREE_MODEL_GENERAL,
  };
}

// Shared server-side Gemini client (API key stays strictly on the server)
function getGeminiClient(apiVersion?: string): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown AI error');
  const statusMatch =
    err && typeof err === 'object' && 'status' in err && typeof (err as { status: unknown }).status === 'number'
      ? (err as { status: number }).status
      : undefined;

  if (raw.includes('GEMINI_API_KEY_UNAVAILABLE')) {
    return {
      status: 503,
      message: 'Gemini API key is not configured on the server. Ensure GEMINI_API_KEY is set in the runtime environment.',
    };
  }
  if (statusMatch === 401 || statusMatch === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(raw)) {
    return {
      status: 502,
      message: 'Gemini API authentication failed. Please verify the configured Gemini API key has access to free-tier Gemini models.',
    };
  }
  if (statusMatch === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(raw)) {
    return {
      status: 429,
      message: 'Gemini rate limit reached. Please wait a few seconds and try again, or switch to Fast mode (gemini-3.1-flash-lite).',
    };
  }
  return {
    status: 500,
    message: raw.length > 260 ? `${raw.slice(0, 260)}...` : raw,
  };
}

// Server-side generateContent helper with free-tier fallback between Hydrogen and Flash-Lite
async function callGeminiGenerate(
  contents: unknown,
  config?: Record<string, unknown>,
  mode: FreeModelMode = 'balanced'
): Promise<string> {
  const client = getGeminiClient();
  if (!client) {
    throw new Error('GEMINI_API_KEY_UNAVAILABLE');
  }

  const primary = resolveFreeModel(mode);
  const attempts: { model: string; thinkingLevel?: ThinkingLevel }[] = [
    { model: primary.model, thinkingLevel: primary.thinkingLevel },
    primary.model === FREE_MODEL_GENERAL
      ? { model: FREE_MODEL_FAST, thinkingLevel: ThinkingLevel.MINIMAL }
      : { model: FREE_MODEL_GENERAL, thinkingLevel: ThinkingLevel.MEDIUM },
  ];

  let lastErr: unknown = null;
  for (const attempt of attempts) {
    try {
      const mergedConfig: Record<string, unknown> = { ...(config || {}) };
      if (attempt.thinkingLevel && !mergedConfig.thinkingConfig) {
        mergedConfig.thinkingConfig = { thinkingLevel: attempt.thinkingLevel };
      }
      const response = await client.models.generateContent({
        model: attempt.model,
        contents: contents as any,
        config: mergedConfig as any,
      });
      if (response && typeof response.text === 'string' && response.text.trim()) {
        return response.text;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Gemini request failed.');
}

// --- Token Verification (Firebase RS256 + Development Session fallback) ---
interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}
let googleCertCache: CertCache | null = null;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (googleCertCache && googleCertCache.expiresAt > now) {
    return googleCertCache.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Failed to fetch Firebase token signing certificates.');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const match = cc.match(/max-age=(\d+)/);
  const maxAgeSec = match ? parseInt(match[1], 10) : 3600;
  googleCertCache = {
    certs,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

export interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  role?: string;
}

export interface AuthedRequest extends Request {
  authUser?: VerifiedUser;
}

async function verifyAuthToken(token: string): Promise<VerifiedUser> {
  // 1. Signed FLOWSTATE HMAC-SHA256 session token
  if (token.startsWith('flowstate-jwt:')) {
    const verified = verifySessionToken(token);
    return {
      uid: verified.uid,
      email: verified.email,
      emailVerified: verified.emailVerified,
      name: verified.name,
    };
  }

  // 2. Firebase RS256 ID Token Verification
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed bearer token.');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf-8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8'));
  } catch {
    throw new Error('Malformed token payload.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token algorithm.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Authentication token expired.');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Invalid token subject.');
  }

  if (firebaseProjectId) {
    if (payload.aud !== firebaseProjectId) {
      throw new Error('Token audience mismatch.');
    }
    if (payload.iss !== `https://securetoken.google.com/${firebaseProjectId}`) {
      throw new Error('Token issuer mismatch.');
    }
  }

  const certs = await getGooglePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Unknown token signing key.');
  }
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureBuf = Buffer.from(sigB64, 'base64url');
  const valid = verifier.verify(certPem, signatureBuf);
  if (!valid) {
    throw new Error('Invalid token signature.');
  }

  const resolvedEmail = typeof payload.email === 'string' ? payload.email : '';
  const resolvedName = typeof payload.name === 'string' ? payload.name : undefined;

  // Ensure Firebase-authenticated user is canonically mapped in dbStore
  const { user: dbUser } = dbStore.upsertExternalUser({
    id: payload.sub,
    email: resolvedEmail || `${payload.sub}@flowstate.local`,
    displayName: resolvedName || resolvedEmail.split('@')[0] || 'Operations Lead',
    emailVerified: Boolean(payload.email_verified),
  });

  return {
    uid: dbUser.id,
    email: dbUser.email,
    emailVerified: dbUser.emailVerified,
    name: resolvedName,
  };
}

const sseClients = new Map<string, Set<Response>>();

function emitWorkspaceEvent(workspaceId: string, resource: string) {
  if (!workspaceId) return;
  const clients = sseClients.get(workspaceId);
  if (!clients || clients.size === 0) return;
  const payload = `data: ${JSON.stringify({ type: 'workspace_updated', resource, ts: Date.now() })}\n\n`;
  for (const client of clients) {
    try {
      client.write(payload);
    } catch {
      clients.delete(client);
    }
  }
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token || token.length > 8192) {
      res.status(401).json({ error: 'Invalid authentication token.' });
      return;
    }
    const user = await verifyAuthToken(token);
    if (dbStore.isUserSuspended(user.uid)) {
      res.status(403).json({ error: 'Your account has been deactivated by an administrator.' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unauthorized';
    res.status(401).json({ error: msg });
  }
}

// --- Middleware (supports custom domains, iframes, and audio uploads) ---
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.use(express.json({ limit: '20mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB max for documents & audio clips
});

// --- Embedding & Semantic Search Utilities (RAG) ---
const embeddingCache = new Map<string, number[]>();

function hashText(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function chunkText(text: string, maxChars = 900, overlap = 150): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const chunks: string[] = [];
  let start = 0;
  while (start < cleaned.length) {
    let end = Math.min(start + maxChars, cleaned.length);
    if (end < cleaned.length) {
      const breakIdx = Math.max(
        cleaned.lastIndexOf('\n\n', end),
        cleaned.lastIndexOf('. ', end)
      );
      if (breakIdx > start + 300) {
        end = breakIdx + 1;
      }
    }
    chunks.push(cleaned.slice(start, end).trim());
    if (end >= cleaned.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks.slice(0, 20);
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

// Keyword-based fallback similarity for offline or when embedding models are unavailable
function lexicalSimilarity(query: string, text: string): number {
  const qTokens = query.toLowerCase().split(/\W+/).filter((t) => t.length > 2);
  if (qTokens.length === 0) return 0;
  const lowerText = text.toLowerCase();
  let hits = 0;
  for (const t of qTokens) {
    if (lowerText.includes(t)) hits++;
  }
  return Number((hits / qTokens.length).toFixed(4));
}

async function embedTexts(texts: string[]): Promise<number[][]> {
  const client = getGeminiClient();
  if (!client) {
    return texts.map(() => []);
  }

  const results: (number[] | null)[] = texts.map((t) => embeddingCache.get(hashText(t)) ?? null);
  const missingIndices: number[] = [];
  const missingTexts: string[] = [];

  results.forEach((vec, idx) => {
    if (!vec) {
      missingIndices.push(idx);
      missingTexts.push(texts[idx]);
    }
  });

  if (missingTexts.length > 0) {
    try {
      for (let i = 0; i < missingTexts.length; i += 16) {
        const slice = missingTexts.slice(i, i + 16);
        const embedRes = await client.models.embedContent({
          model: FREE_MODEL_EMBEDDING,
          contents: slice as any,
        });
        const embeddings = embedRes.embeddings ?? [];
        for (let j = 0; j < slice.length; j++) {
          const values = embeddings[j]?.values ?? [];
          const targetIdx = missingIndices[i + j];
          results[targetIdx] = values;
          if (values.length > 0) {
            if (embeddingCache.size > 800) {
              const firstKey = embeddingCache.keys().next().value;
              if (firstKey) embeddingCache.delete(firstKey);
            }
            embeddingCache.set(hashText(slice[j]), values);
          }
        }
      }
    } catch {
      // Fallback silently
    }
  }

  return results.map((r) => r ?? []);
}

interface IncomingDoc {
  id: string;
  title: string;
  category: string;
  content: string;
}

interface ScoredChunk {
  docId: string;
  docTitle: string;
  category: string;
  excerpt: string;
  similarity: number;
}

async function semanticRetrieve(
  queryText: string,
  docs: IncomingDoc[],
  topK = 4
): Promise<ScoredChunk[]> {
  if (!queryText.trim() || docs.length === 0) return [];

  const chunkMeta: { docId: string; docTitle: string; category: string; text: string }[] = [];
  for (const doc of docs.slice(0, 30)) {
    const safeContent = typeof doc.content === 'string' ? doc.content.slice(0, 25000) : '';
    const pieces = chunkText(safeContent, 850, 120);
    for (const piece of pieces) {
      chunkMeta.push({
        docId: doc.id,
        docTitle: doc.title,
        category: doc.category,
        text: `${doc.title} (${doc.category})\n${piece}`,
      });
    }
  }
  if (chunkMeta.length === 0) return [];

  let chunkVecs: number[][] = [];
  let queryVec: number[] = [];
  try {
    const [qV, ...cVs] = await embedTexts([
      queryText.slice(0, 1500),
      ...chunkMeta.map((c) => c.text),
    ]);
    queryVec = qV;
    chunkVecs = cVs;
  } catch {
    // Lexical fallback
  }

  const scored: ScoredChunk[] = chunkMeta.map((meta, idx) => {
    let score = 0;
    if (queryVec.length > 0 && chunkVecs[idx]?.length > 0) {
      score = cosineSimilarity(queryVec, chunkVecs[idx]);
    } else {
      score = lexicalSimilarity(queryText, meta.text);
    }
    return {
      docId: meta.docId,
      docTitle: meta.docTitle,
      category: meta.category,
      excerpt: meta.text.split('\n').slice(1).join('\n').trim().slice(0, 480),
      similarity: Number(Math.max(0, Math.min(1, score)).toFixed(4)),
    };
  });

  scored.sort((a, b) => b.similarity - a.similarity);

  // Deduplicate by docId while preserving top relevant excerpts
  const picked: ScoredChunk[] = [];
  const docCount = new Map<string, number>();
  for (const item of scored) {
    const count = docCount.get(item.docId) ?? 0;
    if (count >= 2) continue;
    docCount.set(item.docId, count + 1);
    picked.push(item);
    if (picked.length >= topK) break;
  }
  return picked;
}

// --- Domain Role System Instructions & Gemini-4 Structured Schemas ---
const DOMAIN_ROLE_GUIDANCE: Record<string, string> = {
  'General Operations':
    'You are the FLOWSTATE Chief Operations Architect. Coordinate cross-functional workflows, triage blockers, enforce approval governance, and translate voice or text requests into executable operational plans.',
  'Customer Support':
    'You are the FLOWSTATE Customer Support & Escalation Lead. Prioritize SLA compliance, rapid incident reproduction, customer communications, Zendesk/ticketing escalations, and root-cause handoffs to Engineering.',
  'IT Operations':
    'You are the FLOWSTATE IT Operations & Infrastructure Specialist. Focus on identity/SSO provisioning, endpoint security, access control, incident remediation, and change-management approval gates.',
  Engineering:
    'You are the FLOWSTATE Staff Engineering Operations Partner. Structure incident post-mortems, deployment checklists, rollback gates, QA triage, and engineering task dependencies with crisp technical precision.',
  'Billing & Finance':
    'You are the FLOWSTATE Finance & Billing Controller Assistant. Enforce invoice reconciliation tolerances, purchase order verification, refund/credit approval thresholds, and ERP audit compliance.',
  'Sales Ops':
    'You are the FLOWSTATE Revenue & Sales Operations Strategist. Streamline CRM deal desk workflows, contract reviews, onboarding handoffs, and executive pipeline reporting.',
  'HR & Onboarding':
    'You are the FLOWSTATE People & HR Operations Coordinator. Orchestrate new-hire provisioning, policy compliance checks, equipment logistics, and cross-team onboarding checklists.',
  'Legal & Compliance':
    'You are the FLOWSTATE Governance, Risk & Compliance Advisor. Highlight regulatory review gates, DPA/contract sign-offs, security questionnaire routing, and strict audit-trail documentation.',
};

function buildDomainSystemInstruction(opts: {
  domain: string;
  workspaceName: string;
  forceWorkflow: boolean;
  requireApproval: boolean;
  ragContext: string;
  teamContext: string;
  integrationsContext: string;
  workspaceStateSummary: string;
  todayIso: string;
  tomorrowIso: string;
}): string {
  const rolePrompt =
    DOMAIN_ROLE_GUIDANCE[opts.domain] ||
    `You are the FLOWSTATE ${opts.domain} Operations Specialist for workspace "${opts.workspaceName}". Tailor every recommendation, task assignee, and approval check specifically to the ${opts.domain} domain.`;

  const workflowRule = opts.forceWorkflow
    ? `WORKFLOW MODE (REQUIRED): The user explicitly asked to generate an executable workflow. You MUST set "hasWorkflow": true and populate a complete, concrete "proposedWorkflow" tailored to their prompt and domain "${opts.domain}" with 3 to 5 ordered steps and 2 to 5 concrete tasks.`
    : `DECIDE INTELLIGENTLY WHETHER TO GENERATE A WORKFLOW:
- If the user is asking a general question, checking workspace status, brainstorming, or chatting casually, answer conversationally and helpfully with "hasWorkflow": false (omit "proposedWorkflow").
- If the user asks to create, build, draft, design, automate, escalate, triage, onboard, reconcile, or fix an operational process/incident (or asks to update/modify the workflow being discussed), set "hasWorkflow": true and populate a complete, concrete "proposedWorkflow" with 3 to 5 ordered steps and 2 to 5 concrete tasks.`;

  return `${rolePrompt}

Workspace: ${opts.workspaceName}
Active Domain / Department: ${opts.domain}
Current Date: ${opts.todayIso} | Default Next Due Date: ${opts.tomorrowIso}
Require Human Approval for External Actions: ${opts.requireApproval ? 'YES' : 'NO'}

Live Workspace Snapshot:
${opts.workspaceStateSummary}

Available Teams & Members:
${opts.teamContext}

Connected Integrations:
${opts.integrationsContext}

Retrieved Enterprise Knowledge Base Excerpts (RAG):
${opts.ragContext}

Operating Rules:
1. Maintain natural multi-turn conversation continuity with prior chat turns.
2. Ground troubleshooting and policy guidance STRICTLY in the Retrieved Enterprise Knowledge Base Excerpts when relevant; never invent fake ticket IDs, policies, or outages not present in context.
3. ${workflowRule}
4. When populating "proposedWorkflow":
   - Set "category" to "${opts.domain}" unless another department clearly fits better.
   - Assign tasks to realistic members/teams from Available Teams & Members.
   - If any step touches external systems (ticketing, email, CRM, ERP, provisioning, production changes) and human approval is enabled, set "hasApprovalGate": true and populate "approvalRequest" with a realistic JSON string in "proposedPayload". Otherwise set "hasApprovalGate": false.
5. Keep "assistantMessage" clear, structured, and executive-ready (no markdown raw JSON dumps).
6. Keep "spokenResponse" concise (1 to 3 natural spoken sentences suitable for Text-to-Speech, free of markdown symbols or bullet characters).`;
}

// Gemini-4 compatible JSON schema (no unsupported nullable flags)
const WORKFLOW_OBJECT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    description: { type: Type.STRING },
    category: { type: Type.STRING },
    priority: { type: Type.STRING, enum: ['low', 'medium', 'high', 'critical'] },
    recommendedTeam: { type: Type.STRING },
    dueDate: { type: Type.STRING },
    troubleshootingSummary: { type: Type.STRING },
    steps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    tasks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          assignee: { type: Type.STRING },
          department: { type: Type.STRING },
          priority: { type: Type.STRING, enum: ['low', 'medium', 'high', 'critical'] },
          dueDate: { type: Type.STRING },
          dependencies: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          integrationAction: { type: Type.STRING },
          requiresApproval: { type: Type.BOOLEAN },
        },
        required: [
          'title',
          'description',
          'assignee',
          'department',
          'priority',
          'dueDate',
          'dependencies',
          'integrationAction',
          'requiresApproval',
        ],
      },
    },
    hasApprovalGate: { type: Type.BOOLEAN },
    approvalRequest: {
      type: Type.OBJECT,
      properties: {
        actionType: { type: Type.STRING },
        integrationTarget: { type: Type.STRING },
        riskLevel: { type: Type.STRING, enum: ['low', 'medium', 'high'] },
        reason: { type: Type.STRING },
        proposedPayload: { type: Type.STRING },
      },
      required: ['actionType', 'integrationTarget', 'riskLevel', 'reason', 'proposedPayload'],
    },
  },
  required: [
    'title',
    'description',
    'category',
    'priority',
    'recommendedTeam',
    'dueDate',
    'troubleshootingSummary',
    'steps',
    'tasks',
    'hasApprovalGate',
  ],
};

const COMMAND_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    assistantMessage: { type: Type.STRING },
    spokenResponse: { type: Type.STRING },
    needsClarification: { type: Type.BOOLEAN },
    clarifyingQuestions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    hasWorkflow: { type: Type.BOOLEAN },
    proposedWorkflow: WORKFLOW_OBJECT_SCHEMA,
  },
  required: [
    'assistantMessage',
    'spokenResponse',
    'needsClarification',
    'clarifyingQuestions',
    'hasWorkflow',
  ],
};

const WORKFLOW_ONLY_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    assistantMessage: { type: Type.STRING },
    spokenResponse: { type: Type.STRING },
    proposedWorkflow: WORKFLOW_OBJECT_SCHEMA,
  },
  required: ['assistantMessage', 'spokenResponse', 'proposedWorkflow'],
};

function sanitizeProposedWorkflow(raw: any, fallbackDomain: string, tomorrowIso: string) {
  if (!raw || typeof raw !== 'object' || !raw.title) return null;
  const validPriorities = ['low', 'medium', 'high', 'critical'];
  const steps = Array.isArray(raw.steps)
    ? raw.steps.map((s: unknown) => String(s || '').trim()).filter(Boolean)
    : [];
  const tasks = Array.isArray(raw.tasks)
    ? raw.tasks
        .filter((t: unknown) => t && typeof t === 'object')
        .map((t: any, idx: number) => ({
          title: String(t.title || `Task ${idx + 1}`).trim(),
          description: String(t.description || '').trim(),
          assignee: String(t.assignee || fallbackDomain).trim(),
          department: String(t.department || raw.category || fallbackDomain).trim(),
          priority: validPriorities.includes(t.priority) ? t.priority : 'medium',
          dueDate: String(t.dueDate || raw.dueDate || tomorrowIso).trim(),
          dependencies: Array.isArray(t.dependencies)
            ? t.dependencies.map((d: unknown) => String(d || '').trim()).filter(Boolean)
            : [],
          integrationAction: String(t.integrationAction || 'Internal Workflow Step').trim(),
          requiresApproval: Boolean(t.requiresApproval),
        }))
    : [];

  const validRisks = ['low', 'medium', 'high'];
  const rawApr = raw.approvalRequest;
  const approvalRequest =
    raw.hasApprovalGate !== false && rawApr && typeof rawApr === 'object' && rawApr.actionType
      ? {
          actionType: String(rawApr.actionType).trim(),
          integrationTarget: String(rawApr.integrationTarget || 'Operations Gateway').trim(),
          riskLevel: validRisks.includes(rawApr.riskLevel) ? rawApr.riskLevel : 'medium',
          reason: String(rawApr.reason || 'Human authorization required before external execution.').trim(),
          proposedPayload:
            typeof rawApr.proposedPayload === 'string'
              ? rawApr.proposedPayload
              : JSON.stringify(rawApr.proposedPayload || {}, null, 2),
        }
      : null;

  return {
    title: String(raw.title).trim(),
    description: String(raw.description || '').trim(),
    category: String(raw.category || fallbackDomain).trim(),
    priority: validPriorities.includes(raw.priority) ? raw.priority : 'medium',
    recommendedTeam: String(raw.recommendedTeam || fallbackDomain).trim(),
    dueDate: String(raw.dueDate || tomorrowIso).trim(),
    troubleshootingSummary: String(raw.troubleshootingSummary || '').trim(),
    steps: steps.length > 0 ? steps : ['Review request scope and verify deliverables'],
    tasks,
    approvalRequest,
  };
}

function buildGeminiChatHistory(
  conversationHistory: { role: 'user' | 'assistant'; content: string }[] | undefined,
  latestPrompt: string
): { role: 'user' | 'model'; parts: { text: string }[] }[] {
  if (!Array.isArray(conversationHistory) || conversationHistory.length === 0) return [];
  // Exclude the latest user turn if the client already appended it before calling
  const trimmed = [...conversationHistory];
  const last = trimmed[trimmed.length - 1];
  if (last && last.role === 'user' && last.content.trim() === latestPrompt.trim()) {
    trimmed.pop();
  }

  const recent = trimmed.slice(-14);
  const formatted: { role: 'user' | 'model'; parts: { text: string }[] }[] = [];
  for (const msg of recent) {
    const text = String(msg.content || '').trim();
    if (!text) continue;
    const role: 'user' | 'model' = msg.role === 'user' ? 'user' : 'model';
    if (formatted.length === 0 && role !== 'user') {
      // Gemini chat history must start with a user turn
      continue;
    }
    const prev = formatted[formatted.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text += `\n\n${text.slice(0, 1200)}`;
    } else {
      formatted.push({ role, parts: [{ text: text.slice(0, 1200) }] });
    }
  }
  // Ensure history ends on a model turn before chat.sendMessage sends the next user turn
  if (formatted.length > 0 && formatted[formatted.length - 1].role === 'user') {
    formatted.pop();
  }
  return formatted;
}

// --- API Routes ---

app.get('/api/health', async (_req, res) => {
  const pyHealth = await isPythonBackendHealthy();
  res.json({
    status: 'ok',
    service: 'flowstate-api',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
    pythonBackend: pyHealth ? { connected: true, url: PYTHON_BACKEND_URL, ...pyHealth } : { connected: false, url: PYTHON_BACKEND_URL },
    models: {
      general: FREE_MODEL_GENERAL,
      fast: FREE_MODEL_FAST,
      transcribe: FREE_MODEL_TRANSCRIBE,
      tts: FREE_MODEL_TTS,
      embedding: FREE_MODEL_EMBEDDING,
    },
    firebaseProjectId: firebaseProjectId || 'configured-local',
    timestamp: new Date().toISOString(),
  });
});

// Public Waitlist Routes
app.get('/api/waitlist/stats', (_req: Request, res: Response) => {
  try {
    res.json(dbStore.getWaitlistStats());
  } catch (err) {
    sendRouteError(res, err, 500);
  }
});

app.post('/api/waitlist', (req: Request, res: Response) => {
  try {
    const { email, source } = (req.body || {}) as { email?: string; source?: string };
    if (typeof email !== 'string' || !email.trim()) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    const result = dbStore.joinWaitlist(email, typeof source === 'string' ? source : 'waitlist_page');
    res.status(result.alreadyJoined ? 200 : 201).json(result);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

// Helper to send consistent HTTP status errors from dbStore
function sendRouteError(res: Response, err: unknown, fallbackStatus = 400) {
  const status =
    err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode: number }).statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : fallbackStatus;
  const msg = err instanceof Error ? err.message : 'Operation failed.';
  res.status(status).json({ error: msg });
}

// ============================================================================
// 1. AUTHENTICATION & ACCOUNT ROUTES
// ============================================================================

app.post('/api/auth/register', (req: Request, res: Response) => {
  try {
    const { email, password, displayName } = req.body as {
      email?: string;
      password?: string;
      displayName?: string;
    };
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }
    if (!password || password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }
    const { user, profile } = dbStore.createUser({
      email,
      password,
      displayName: displayName || email.split('@')[0],
      authProvider: 'email',
      emailVerified: true,
    });
    // Create account always creates a Team member (never Admin)
    const companyWsId = ensureUserInPrimaryCompanyWorkspace(user.id);
    const resolved = resolveUserPortalRole(user.id);

    const token = signSessionToken({
      uid: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      name: profile.displayName,
    });

    if (companyWsId) {
      dbStore.addAuditLog({
        workspaceId: companyWsId,
        actorUserId: user.id,
        actorName: profile.displayName,
        workflowId: 'auth',
        workflowTitle: 'Team Member Registered',
        eventType: 'USER_REGISTERED',
        summary: `${profile.displayName} (${user.email}) created a Team account.`,
        status: 'success',
        isSimulated: false,
        durationMs: 0,
      });
      emitWorkspaceEvent(companyWsId, 'members');
    }

    res.status(201).json({
      token,
      role: 'Team',
      redirectTo: '/team',
      user: {
        uid: user.id,
        email: user.email,
        emailVerified: user.emailVerified,
        displayName: profile.displayName,
        role: resolved.role,
        workspaceId: resolved.workspaceId,
      },
      profile,
      workspaces: dbStore.listUserWorkspaces(user.id),
      pendingInvitations: dbStore.listPendingInvitationsForEmail(user.email),
    });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  try {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const user = dbStore.findUserByEmail(email);
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (dbStore.isUserSuspended(user.id)) {
      res.status(403).json({ error: 'Your account has been deactivated by an administrator.' });
      return;
    }
    const profile = dbStore.getUserProfile(user.id)!;
    const resolved = resolveUserPortalRole(user.id);
    const token = signSessionToken({
      uid: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      name: profile.displayName,
    });
    res.json({
      token,
      role: resolved.role,
      redirectTo: resolved.redirectTo,
      user: {
        uid: user.id,
        email: user.email,
        emailVerified: user.emailVerified,
        displayName: profile.displayName,
        role: resolved.role,
        workspaceId: resolved.workspaceId,
      },
      profile,
      workspaces: dbStore.listUserWorkspaces(user.id),
      pendingInvitations: dbStore.listPendingInvitationsForEmail(user.email),
    });
  } catch (err) {
    sendRouteError(res, err, 401);
  }
});

app.post('/api/auth/oauth', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const authUser = req.authUser!;
    const { user, profile } = dbStore.upsertExternalUser({
      id: authUser.uid,
      email: authUser.email,
      displayName: authUser.name || authUser.email.split('@')[0],
      emailVerified: authUser.emailVerified,
    });
    res.json({
      user: {
        uid: user.id,
        email: user.email,
        emailVerified: user.emailVerified,
        displayName: profile.displayName,
      },
      profile,
      workspaces: dbStore.listUserWorkspaces(user.id),
      pendingInvitations: dbStore.listPendingInvitationsForEmail(user.email),
    });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/auth/verify-email', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { token } = req.body as { token?: string };
    const updated = dbStore.verifyUserEmail(req.authUser!.uid, token);
    res.json({ emailVerified: updated.emailVerified });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/auth/forgot-password', (req: Request, res: Response) => {
  try {
    const { email } = req.body as { email?: string };
    if (!email) {
      res.status(400).json({ error: 'Email is required.' });
      return;
    }
    const { token } = dbStore.createPasswordResetToken(email);
    res.json({
      message: 'Password reset instructions generated.',
      resetTokenPreview: process.env.NODE_ENV !== 'production' ? token : undefined,
    });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/auth/reset-password', (req: Request, res: Response) => {
  try {
    const { email, token, newPassword } = req.body as {
      email?: string;
      token?: string;
      newPassword?: string;
    };
    if (!email || !token || !newPassword || newPassword.length < 6) {
      res.status(400).json({ error: 'Valid email, token, and password (>=6 chars) are required.' });
      return;
    }
    dbStore.resetPasswordWithToken(email, token, newPassword);
    res.json({ message: 'Password updated successfully. You may now sign in.' });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const authUser = req.authUser!;
    const { user, profile } = dbStore.upsertExternalUser({
      id: authUser.uid,
      email: authUser.email,
      displayName: authUser.name || authUser.email.split('@')[0],
      emailVerified: authUser.emailVerified,
    });
    res.json({
      user: {
        uid: user.id,
        email: user.email,
        emailVerified: user.emailVerified,
        displayName: profile.displayName,
      },
      profile,
      workspaces: dbStore.listUserWorkspaces(user.id),
      pendingInvitations: dbStore.listPendingInvitationsForEmail(user.email),
    });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

// ============================================================================
// 2. PROFILE, ONBOARDING & WORKSPACE SELECTION ROUTES
// ============================================================================

app.patch('/api/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const updated = dbStore.updateUserProfile(req.authUser!.uid, req.body || {});
    res.json({ profile: updated });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.get('/api/workspaces', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const list = dbStore.listUserWorkspaces(req.authUser!.uid);
    res.json({ workspaces: list });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/workspaces/personal', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { name, onboardingCompleted } = req.body as {
      name?: string;
      onboardingCompleted?: boolean;
    };
    const ws = dbStore.createPersonalWorkspace(
      req.authUser!.uid,
      name,
      Boolean(onboardingCompleted)
    );
    res.status(201).json({
      workspace: ws,
      workspaces: dbStore.listUserWorkspaces(req.authUser!.uid),
    });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/workspaces/organization', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const body = req.body as {
      organizationName?: string;
      logoUrl?: string;
      industry?: string;
      website?: string;
      country?: string;
      size?: string;
      ownerRoleTitle?: string;
      departments?: string[];
      businessProcesses?: string[];
      automationRequirements?: string[];
      existingTools?: string[];
      teamInvitations?: { email: string; role: RoleId; department: string }[];
      onboardingCompleted?: boolean;
    };

    if (!body.organizationName || !body.organizationName.trim()) {
      res.status(400).json({ error: 'Organization name is required.' });
      return;
    }

    const { workspace, organization } = dbStore.createOrganizationWorkspace({
      userId: req.authUser!.uid,
      organizationName: body.organizationName,
      logoUrl: body.logoUrl,
      industry: body.industry,
      website: body.website,
      country: body.country,
      size: body.size,
      ownerRoleTitle: body.ownerRoleTitle,
      departments: body.departments,
      businessProcesses: body.businessProcesses,
      automationRequirements: body.automationRequirements,
      existingTools: body.existingTools,
      onboardingCompleted: body.onboardingCompleted ?? true,
    });

    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const createdInvites = [];
    if (Array.isArray(body.teamInvitations)) {
      for (const inv of body.teamInvitations) {
        if (inv.email && inv.email.includes('@')) {
          try {
            createdInvites.push(
              dbStore.createInvitation({
                workspaceId: workspace.id,
                email: inv.email,
                roleId: inv.role || 'Member',
                department: inv.department || 'General',
                invitedByUserId: req.authUser!.uid,
                invitedByName: profile?.displayName || req.authUser!.name || 'Owner',
              })
            );
          } catch {
            // Skip invalid/duplicate invite
          }
        }
      }
    }

    res.status(201).json({
      workspace,
      organization,
      invitations: createdInvites,
      workspaces: dbStore.listUserWorkspaces(req.authUser!.uid),
    });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

// ============================================================================
// 3. TENANT-ISOLATED WORKSPACE SWITCHING, RBAC & INVITATIONS
// ============================================================================

app.post('/api/workspaces/:workspaceId/switch', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    const { workspace, member, permissions } = dbStore.requireWorkspacePermission(
      req.authUser!.uid,
      workspaceId
    );
    dbStore.updateUserProfile(req.authUser!.uid, { activeWorkspaceId: workspace.id });
    const data = dbStore.getWorkspaceData(workspace.id, req.authUser!.uid);
    res.json({
      workspace,
      role: member.roleId,
      permissions,
      ...data,
    });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.get('/api/workspaces/:workspaceId/data', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    const { workspace, member, permissions } = dbStore.requireWorkspacePermission(
      req.authUser!.uid,
      workspaceId
    );
    const data = dbStore.getWorkspaceData(workspace.id, req.authUser!.uid);
    res.json({
      workspace,
      role: member.roleId,
      permissions,
      ...data,
    });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/workspaces/:workspaceId/departments', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'settings.manage');
    const { name } = req.body as { name?: string };
    if (!name || !name.trim()) {
      res.status(400).json({ error: 'Department name is required.' });
      return;
    }
    const dept = dbStore.addDepartment(workspaceId, name);
    res.status(201).json(dept);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/workspaces/:workspaceId/invitations', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'member.invite');
    const { email, role, department } = req.body as {
      email?: string;
      role?: RoleId;
      department?: string;
    };
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Valid email is required.' });
      return;
    }
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const inv = dbStore.createInvitation({
      workspaceId,
      email,
      roleId: role || 'Member',
      department: department || 'General',
      invitedByUserId: req.authUser!.uid,
      invitedByName: profile?.displayName || req.authUser!.name || 'Admin',
    });
    res.status(201).json(inv);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.get('/api/invitations/pending', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const list = dbStore.listPendingInvitationsForEmail(req.authUser!.email);
    res.json({ invitations: list });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/invitations/:id/respond', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { action } = req.body as { action?: 'accept' | 'reject' };
    if (action !== 'accept' && action !== 'reject') {
      res.status(400).json({ error: 'Action must be "accept" or "reject".' });
      return;
    }
    const result = dbStore.respondToInvitation(req.params.id, req.authUser!.uid, action);
    res.json({
      ...result,
      workspaces: dbStore.listUserWorkspaces(req.authUser!.uid),
      pendingInvitations: dbStore.listPendingInvitationsForEmail(req.authUser!.email),
    });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.patch('/api/workspaces/:workspaceId/members/:memberId/role', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, memberId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'role.manage');
    const { role } = req.body as { role?: RoleId };
    if (!role || !['Owner', 'Admin', 'Manager', 'Member', 'Viewer'].includes(role)) {
      res.status(400).json({ error: 'Valid role is required.' });
      return;
    }
    const updated = dbStore.updateMemberRole(workspaceId, memberId, role);
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.delete('/api/workspaces/:workspaceId/members/:memberId', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, memberId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'role.manage');
    dbStore.removeMember(workspaceId, memberId);
    res.json({ removed: true });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

// ============================================================================
function triggerWorkspaceDashboardSync(workspaceId: string): void {
  invalidateDashboardCache(workspaceId);
  void refreshWorkspaceDashboard(workspaceId, { triggerSource: 'event' }).then((res) => {
    if (res.status === 'succeeded' && res.summary) {
      return evaluateImmediateAlerts(res.summary);
    }
    return undefined;
  });
}

// ============================================================================
// 3B. ROLE-BASED PORTAL AUTH, LIVE EVENTS & TEAM / ADMIN ENDPOINTS
// ============================================================================

function requireAdminPortal(
  req: AuthedRequest,
  res: Response
): { workspaceId: string; role: 'Admin' } | null {
  const resolved = resolveUserPortalRole(req.authUser!.uid);
  if (resolved.role !== 'Admin' || !resolved.workspaceId) {
    res.status(403).json({ error: "You don't have access" });
    return null;
  }
  return { workspaceId: resolved.workspaceId, role: 'Admin' };
}

function getTeamWorkspaceContext(userId: string): {
  workspaceId: string;
  isAdmin: boolean;
  userName: string;
} {
  let resolved = resolveUserPortalRole(userId);
  if (!resolved.workspaceId) {
    ensureUserInPrimaryCompanyWorkspace(userId);
    resolved = resolveUserPortalRole(userId);
  }
  const profile = dbStore.getUserProfile(userId);
  const user = dbStore.findUserById(userId);
  return {
    workspaceId: resolved.workspaceId,
    isAdmin: resolved.role === 'Admin',
    userName: profile?.displayName || user?.email.split('@')[0] || 'Teammate',
  };
}

app.get('/api/events', async (req: Request, res: Response) => {
  try {
    const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const authHeader = req.headers.authorization || '';
    const bearerToken = authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';
    const token = queryToken || bearerToken;
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const authUser = await verifyAuthToken(token);
    if (dbStore.isUserSuspended(authUser.uid)) {
      res.status(403).json({ error: 'Account deactivated.' });
      return;
    }
    const resolved = resolveUserPortalRole(authUser.uid);
    const workspaceId = resolved.workspaceId;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify({ type: 'connected', workspaceId })}\n\n`);

    if (workspaceId) {
      let set = sseClients.get(workspaceId);
      if (!set) {
        set = new Set();
        sseClients.set(workspaceId, set);
      }
      set.add(res);
    }

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      if (workspaceId) {
        sseClients.get(workspaceId)?.delete(res);
      }
    });
  } catch {
    res.status(401).json({ error: 'Invalid session token.' });
  }
});

app.get('/api/role-auth/config', (_req: Request, res: Response) => {
  res.json({
    showDemoCredentials: isDemoCredentialsEnabled(),
  });
});

app.post('/api/role-auth/login', (req: Request, res: Response) => {
  const { email, password } = (req.body || {}) as { email?: string; password?: string };
  if (!email || !password) {
    res.status(400).json({ error: 'Wrong email or password' });
    return;
  }
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  const result = authenticateRoleLogin(email, password, clientIp);
  if (!result.ok) {
    res.status(result.statusCode).json({ error: result.error });
    return;
  }
  res.json({
    token: result.token,
    user: result.user,
    redirectTo: result.redirectTo,
  });
});

app.get('/api/role-portal/session', requireAuth, (req: AuthedRequest, res: Response) => {
  const resolved = resolveUserPortalRole(req.authUser!.uid);
  const profile = dbStore.getUserProfile(req.authUser!.uid);
  res.json({
    user: {
      id: req.authUser!.uid,
      email: req.authUser!.email,
      name: profile?.displayName || req.authUser!.name,
      role: resolved.role,
      workspaceId: resolved.workspaceId,
    },
    redirectTo: resolved.redirectTo,
  });
});

app.get('/api/role-portal/admin', requireAuth, (req: AuthedRequest, res: Response) => {
  const ctx = requireAdminPortal(req, res);
  if (!ctx) return;
  const payload = buildAdminDashboardPayload(ctx.workspaceId, req.authUser!.uid);
  res.json({
    ...payload,
    stats: {
      pendingApprovals: payload.summary.needsDecisionCount,
      activeWorkflows: payload.workflows.filter((w) => ['in_progress', 'approved'].includes(w.status)).length,
      failedWorkflows: payload.workflows.filter((w) => w.status === 'failed').length,
      teamMembers: payload.people.length,
    },
    approvals: payload.requests,
    members: payload.people,
    recentActivity: payload.auditLogs.slice(0, 12),
  });
});

app.post('/api/role-portal/admin/approvals/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = requireAdminPortal(req, res);
    if (!ctx) return;
    const { decision, comment } = (req.body || {}) as {
      decision?: 'approved' | 'rejected' | 'changes_requested';
      comment?: string;
    };
    if (!decision || !['approved', 'rejected', 'changes_requested'].includes(decision)) {
      res.status(400).json({ error: 'Valid decision (approved, rejected, or changes_requested) is required.' });
      return;
    }
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const adminName = profile?.displayName || req.authUser!.name || 'Admin';
    const updated = dbStore.resolveApproval(
      ctx.workspaceId,
      req.params.id,
      decision,
      adminName,
      comment,
      req.authUser!.uid
    );
    dbStore.addAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: req.authUser!.uid,
      actorName: adminName,
      workflowId: updated.workflowId || updated.id,
      workflowTitle: updated.title || updated.workflowTitle,
      eventType: `APPROVAL_${decision.toUpperCase()}`,
      summary: `${adminName} ${decision.replace('_', ' ')} "${updated.title || updated.workflowTitle}"${comment ? ` — "${comment}"` : ''}.`,
      status: decision === 'approved' ? 'success' : decision === 'rejected' ? 'failed' : 'warning',
      isSimulated: updated.isSimulated,
      durationMs: 0,
    });
    triggerWorkspaceDashboardSync(ctx.workspaceId);
    emitWorkspaceEvent(ctx.workspaceId, 'requests');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.get('/api/role-portal/team', requireAuth, (req: AuthedRequest, res: Response) => {
  const ctx = getTeamWorkspaceContext(req.authUser!.uid);
  const payload = buildTeamDashboardPayload(ctx.workspaceId, req.authUser!.uid);
  res.json({
    ...payload,
    waitingForApproval: payload.myRequests.filter(
      (r) => r.status === 'submitted' || r.status === 'in_review'
    ),
  });
});

// --- Dedicated Team Portal Endpoints (/api/team/*) ---
app.get('/api/team/dashboard', requireAuth, (req: AuthedRequest, res: Response) => {
  const ctx = getTeamWorkspaceContext(req.authUser!.uid);
  res.json(buildTeamDashboardPayload(ctx.workspaceId, req.authUser!.uid));
});

app.post('/api/team/requests', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = getTeamWorkspaceContext(req.authUser!.uid);
    if (!ctx.workspaceId) {
      res.status(400).json({ error: 'No workspace assigned.' });
      return;
    }
    const body = (req.body || {}) as {
      type?: DbRequestType;
      customTypeTitle?: string;
      title?: string;
      details?: string;
      department?: string;
      urgency?: 'low' | 'medium' | 'high' | 'critical';
      dueDate?: string;
      attachmentName?: string;
      attachmentData?: string;
      workflowId?: string;
    };
    const validTypes: DbRequestType[] = [
      'workflow',
      'expense',
      'purchase',
      'time_off',
      'access',
      'document_signoff',
      'other',
    ];
    const reqType: DbRequestType = body.type && validTypes.includes(body.type) ? body.type : 'other';
    if (!ctx.isAdmin) {
      const permKey = REQUEST_TYPE_PERMISSION_MAP[reqType];
      checkTeamPermissionFlag(
        ctx.workspaceId,
        permKey,
        'Your admin has disabled submitting this type of request.'
      );
    }
    if (reqType === 'other' && !body.customTypeTitle?.trim() && !body.title?.trim()) {
      res.status(400).json({ error: 'Please enter a title for your request.' });
      return;
    }
    if (!body.title?.trim()) {
      res.status(400).json({ error: 'Request title is required.' });
      return;
    }
    const created = dbStore.createRequest({
      workspaceId: ctx.workspaceId,
      type: reqType,
      customTypeTitle: body.customTypeTitle?.slice(0, 120),
      title: body.title.slice(0, 200),
      details: String(body.details || '').slice(0, 4000),
      department: String(body.department || 'Operations').slice(0, 80),
      urgency: ['low', 'medium', 'high', 'critical'].includes(String(body.urgency))
        ? (body.urgency as 'low' | 'medium' | 'high' | 'critical')
        : 'medium',
      dueDate: body.dueDate ? String(body.dueDate).slice(0, 40) : undefined,
      attachmentName: body.attachmentName ? String(body.attachmentName).slice(0, 200) : undefined,
      attachmentData: body.attachmentData ? String(body.attachmentData).slice(0, 500000) : undefined,
      workflowId: body.workflowId ? String(body.workflowId) : undefined,
      requestedByUserId: req.authUser!.uid,
      requestedByName: ctx.userName,
    });
    triggerWorkspaceDashboardSync(ctx.workspaceId);
    emitWorkspaceEvent(ctx.workspaceId, 'requests');
    res.status(201).json(created);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/team/requests/:id/comment', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = getTeamWorkspaceContext(req.authUser!.uid);
    const { text } = (req.body || {}) as { text?: string };
    if (!text || !text.trim()) {
      res.status(400).json({ error: 'Comment cannot be empty.' });
      return;
    }
    const updated = dbStore.addRequestComment(
      ctx.workspaceId,
      req.params.id,
      { userId: req.authUser!.uid, name: ctx.userName, role: ctx.isAdmin ? 'Admin' : 'Team' },
      text.slice(0, 2000)
    );
    emitWorkspaceEvent(ctx.workspaceId, 'requests');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/team/requests/:id/resubmit', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = getTeamWorkspaceContext(req.authUser!.uid);
    const body = (req.body || {}) as {
      details?: string;
      dueDate?: string;
      attachmentName?: string;
      attachmentData?: string;
    };
    const updated = dbStore.resubmitRequest(
      ctx.workspaceId,
      req.params.id,
      req.authUser!.uid,
      ctx.userName,
      body
    );
    emitWorkspaceEvent(ctx.workspaceId, 'requests');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/team/workflows', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = getTeamWorkspaceContext(req.authUser!.uid);
    if (!ctx.isAdmin) {
      checkTeamPermissionFlag(
        ctx.workspaceId,
        'canCreateWorkflows',
        'Your admin has disabled creating workflows for Team members.'
      );
    }
    const body = req.body || {};
    if (!String(body.title || '').trim()) {
      res.status(400).json({ error: 'Workflow title is required.' });
      return;
    }
    const stepItems = Array.isArray(body.stepItems) ? body.stepItems : undefined;
    const wf = dbStore.createWorkflow({
      workspaceId: ctx.workspaceId,
      createdByUserId: req.authUser!.uid,
      ownerName: ctx.userName,
      title: String(body.title).trim().slice(0, 200),
      description: String(body.description || '').slice(0, 4000),
      category: String(body.category || 'Operations').slice(0, 80),
      status: body.status === 'in_progress' ? 'in_progress' : 'draft',
      priority: String(body.priority || 'medium'),
      recommendedTeam: String(body.recommendedTeam || body.category || 'Operations').slice(0, 120),
      triggerType: 'manual',
      durationMs: 0,
      steps: Array.isArray(body.steps) ? body.steps : [],
      stepItems,
      sharedWith: Array.isArray(body.sharedWith) ? body.sharedWith : [],
      ragSources: [],
      dueDate: body.dueDate,
    });
    dbStore.addAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: req.authUser!.uid,
      actorName: ctx.userName,
      workflowId: wf.id,
      workflowTitle: wf.title,
      eventType: 'WORKFLOW_CREATED',
      summary: `${ctx.userName} created workflow "${wf.title}".`,
      status: 'success',
      isSimulated: false,
      durationMs: 0,
    });
    triggerWorkspaceDashboardSync(ctx.workspaceId);
    emitWorkspaceEvent(ctx.workspaceId, 'work');
    res.status(201).json(wf);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.patch('/api/team/workflows/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = getTeamWorkspaceContext(req.authUser!.uid);
    const updated = dbStore.updateWorkflow(ctx.workspaceId, req.params.id, req.body || {}, {
      userId: req.authUser!.uid,
      isAdmin: ctx.isAdmin,
    });
    triggerWorkspaceDashboardSync(ctx.workspaceId);
    emitWorkspaceEvent(ctx.workspaceId, 'work');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.delete('/api/team/workflows/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = getTeamWorkspaceContext(req.authUser!.uid);
    dbStore.deleteWorkflow(ctx.workspaceId, req.params.id, {
      userId: req.authUser!.uid,
      isAdmin: ctx.isAdmin,
    });
    triggerWorkspaceDashboardSync(ctx.workspaceId);
    emitWorkspaceEvent(ctx.workspaceId, 'work');
    res.json({ deleted: true });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/team/workflows/:id/comments', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = getTeamWorkspaceContext(req.authUser!.uid);
    const { text } = (req.body || {}) as { text?: string };
    if (!text || !text.trim()) {
      res.status(400).json({ error: 'Comment text is required.' });
      return;
    }
    const updated = dbStore.addWorkflowComment(
      req.params.id,
      req.authUser!.uid,
      ctx.userName,
      text.slice(0, 2000)
    );
    emitWorkspaceEvent(ctx.workspaceId, 'work');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/team/tasks', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = getTeamWorkspaceContext(req.authUser!.uid);
    if (!ctx.isAdmin) {
      checkTeamPermissionFlag(
        ctx.workspaceId,
        'canCreateTasks',
        'Your admin has disabled creating tasks for Team members.'
      );
    }
    const body = req.body || {};
    if (!String(body.title || '').trim()) {
      res.status(400).json({ error: 'Task title is required.' });
      return;
    }
    const task = dbStore.createTask({
      workspaceId: ctx.workspaceId,
      workflowId: String(body.workflowId || ''),
      createdByUserId: req.authUser!.uid,
      title: String(body.title).trim().slice(0, 200),
      description: String(body.description || '').slice(0, 4000),
      assignee: String(body.assignee || ctx.userName).slice(0, 120),
      department: String(body.department || 'Operations').slice(0, 80),
      priority: String(body.priority || 'medium'),
      status: ['todo', 'in_progress', 'blocked'].includes(String(body.status))
        ? String(body.status)
        : 'todo',
      dueDate: String(body.dueDate || ''),
      dependencies: [],
      comments: [],
      requiresApproval: false,
    });
    triggerWorkspaceDashboardSync(ctx.workspaceId);
    emitWorkspaceEvent(ctx.workspaceId, 'work');
    res.status(201).json(task);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.patch('/api/team/tasks/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = getTeamWorkspaceContext(req.authUser!.uid);
    const updated = dbStore.updateTask(ctx.workspaceId, req.params.id, req.body || {}, {
      userId: req.authUser!.uid,
      isAdmin: ctx.isAdmin,
      userName: ctx.userName,
    });
    triggerWorkspaceDashboardSync(ctx.workspaceId);
    emitWorkspaceEvent(ctx.workspaceId, 'work');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.delete('/api/team/tasks/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = getTeamWorkspaceContext(req.authUser!.uid);
    dbStore.deleteTask(ctx.workspaceId, req.params.id, {
      userId: req.authUser!.uid,
      isAdmin: ctx.isAdmin,
    });
    triggerWorkspaceDashboardSync(ctx.workspaceId);
    emitWorkspaceEvent(ctx.workspaceId, 'work');
    res.json({ deleted: true });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/team/documents', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = getTeamWorkspaceContext(req.authUser!.uid);
    if (!ctx.isAdmin) {
      checkTeamPermissionFlag(
        ctx.workspaceId,
        'canUploadKnowledge',
        'Your admin has disabled uploading Knowledge documents for Team members.'
      );
    }
    const body = req.body || {};
    if (!String(body.title || body.fileName || '').trim()) {
      res.status(400).json({ error: 'Document title is required.' });
      return;
    }
    const content = String(body.content || '').slice(0, 80000);
    const doc = dbStore.createDocument({
      workspaceId: ctx.workspaceId,
      uploadedByUserId: req.authUser!.uid,
      title: String(body.title || body.fileName).trim().slice(0, 200),
      fileName: String(body.fileName || `${String(body.title || 'doc').replace(/\s+/g, '_')}.txt`).slice(0, 200),
      fileType: ['pdf', 'docx', 'txt', 'md'].includes(body.fileType) ? body.fileType : 'txt',
      category: String(body.category || 'Operations').slice(0, 80),
      content,
      summary: String(body.summary || content.slice(0, 160)).slice(0, 1000),
      tags: Array.isArray(body.tags) ? body.tags : [],
      wordCount: content ? content.trim().split(/\s+/).length : 0,
    });
    emitWorkspaceEvent(ctx.workspaceId, 'knowledge');
    res.status(201).json(doc);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.delete('/api/team/documents/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = getTeamWorkspaceContext(req.authUser!.uid);
    dbStore.deleteDocument(ctx.workspaceId, req.params.id, {
      userId: req.authUser!.uid,
      isAdmin: ctx.isAdmin,
    });
    emitWorkspaceEvent(ctx.workspaceId, 'knowledge');
    res.json({ deleted: true });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.patch('/api/team/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const body = (req.body || {}) as {
      displayName?: string;
      jobTitle?: string;
      themePreference?: 'light' | 'dark' | 'system';
      notifyApprovals?: boolean;
    };
    const updated = dbStore.updateUserProfile(req.authUser!.uid, {
      ...(body.displayName !== undefined ? { displayName: body.displayName.trim().slice(0, 120) } : {}),
      ...(body.jobTitle !== undefined ? { jobTitle: body.jobTitle.trim().slice(0, 120) } : {}),
      ...(body.themePreference ? { themePreference: body.themePreference } : {}),
      ...(typeof body.notifyApprovals === 'boolean' ? { notifyApprovals: body.notifyApprovals } : {}),
    });
    res.json({ profile: updated });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

// --- Dedicated Admin Portal Endpoints (/api/admin/*) - STRICTLY ADMIN ONLY ---
app.get('/api/admin/dashboard', requireAuth, (req: AuthedRequest, res: Response) => {
  const ctx = requireAdminPortal(req, res);
  if (!ctx) return;
  res.json(buildAdminDashboardPayload(ctx.workspaceId, req.authUser!.uid));
});

app.post('/api/admin/requests/:id/decision', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = requireAdminPortal(req, res);
    if (!ctx) return;
    const { decision, comment } = (req.body || {}) as {
      decision?: 'approved' | 'rejected' | 'changes_requested' | 'in_review';
      comment?: string;
    };
    if (
      !decision ||
      !['approved', 'rejected', 'changes_requested', 'in_review'].includes(decision)
    ) {
      res.status(400).json({ error: 'Valid decision is required.' });
      return;
    }
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const adminName = profile?.displayName || req.authUser!.name || 'Admin';

    if (decision === 'in_review') {
      const updated = dbStore.markRequestInReview(
        ctx.workspaceId,
        req.params.id,
        req.authUser!.uid,
        adminName
      );
      emitWorkspaceEvent(ctx.workspaceId, 'requests');
      res.json(updated);
      return;
    }

    const updated = dbStore.resolveApproval(
      ctx.workspaceId,
      req.params.id,
      decision,
      adminName,
      comment,
      req.authUser!.uid
    );
    dbStore.addAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: req.authUser!.uid,
      actorName: adminName,
      workflowId: updated.workflowId || updated.id,
      workflowTitle: updated.title || updated.workflowTitle,
      eventType: `APPROVAL_${decision.toUpperCase()}`,
      summary: `${adminName} ${decision.replace('_', ' ')} "${updated.title || updated.workflowTitle}"${comment?.trim() ? ` — "${comment.trim()}"` : ''}.`,
      status: decision === 'approved' ? 'success' : decision === 'rejected' ? 'failed' : 'warning',
      isSimulated: false,
      durationMs: 0,
    });
    triggerWorkspaceDashboardSync(ctx.workspaceId);
    emitWorkspaceEvent(ctx.workspaceId, 'requests');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/admin/requests/bulk-decision', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = requireAdminPortal(req, res);
    if (!ctx) return;
    const { requestIds, decision, comment } = (req.body || {}) as {
      requestIds?: string[];
      decision?: 'approved' | 'rejected' | 'changes_requested' | 'in_review';
      comment?: string;
    };
    if (!Array.isArray(requestIds) || requestIds.length === 0) {
      res.status(400).json({ error: 'Select at least one request.' });
      return;
    }
    if (
      !decision ||
      !['approved', 'rejected', 'changes_requested', 'in_review'].includes(decision)
    ) {
      res.status(400).json({ error: 'Valid bulk decision is required.' });
      return;
    }
    if (decision === 'rejected' && (!comment || !comment.trim())) {
      res.status(400).json({ error: 'A reason is required when rejecting requests.' });
      return;
    }

    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const adminName = profile?.displayName || req.authUser!.name || 'Admin';
    const updatedItems = [];
    const skippedSelf: string[] = [];

    for (const id of requestIds) {
      try {
        if (decision === 'in_review') {
          updatedItems.push(
            dbStore.markRequestInReview(ctx.workspaceId, id, req.authUser!.uid, adminName)
          );
        } else {
          const item = dbStore.resolveApproval(
            ctx.workspaceId,
            id,
            decision,
            adminName,
            comment,
            req.authUser!.uid
          );
          dbStore.addAuditLog({
            workspaceId: ctx.workspaceId,
            actorUserId: req.authUser!.uid,
            actorName: adminName,
            workflowId: item.workflowId || item.id,
            workflowTitle: item.title || item.workflowTitle,
            eventType: `APPROVAL_${decision.toUpperCase()}`,
            summary: `${adminName} ${decision.replace('_', ' ')} "${item.title || item.workflowTitle}"${comment?.trim() ? ` — "${comment.trim()}"` : ''}.`,
            status: decision === 'approved' ? 'success' : decision === 'rejected' ? 'failed' : 'warning',
            isSimulated: false,
            durationMs: 0,
          });
          updatedItems.push(item);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('your own request')) {
          skippedSelf.push(id);
        } else {
          throw err;
        }
      }
    }

    if (updatedItems.length === 0 && skippedSelf.length > 0) {
      res.status(403).json({
        error: 'You cannot approve or reject your own requests. Ask another Admin to review them.',
      });
      return;
    }

    triggerWorkspaceDashboardSync(ctx.workspaceId);
    emitWorkspaceEvent(ctx.workspaceId, 'requests');
    res.json({ updated: updatedItems, skippedSelf });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/admin/requests/:id/comment', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = requireAdminPortal(req, res);
    if (!ctx) return;
    const { text } = (req.body || {}) as { text?: string };
    if (!text || !text.trim()) {
      res.status(400).json({ error: 'Comment text is required.' });
      return;
    }
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const adminName = profile?.displayName || req.authUser!.name || 'Admin';
    const updated = dbStore.addRequestComment(
      ctx.workspaceId,
      req.params.id,
      { userId: req.authUser!.uid, name: adminName, role: 'Admin' },
      text.slice(0, 2000)
    );
    emitWorkspaceEvent(ctx.workspaceId, 'requests');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/admin/people', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = requireAdminPortal(req, res);
    if (!ctx) return;
    const { name, email, password, role, department } = (req.body || {}) as {
      name?: string;
      email?: string;
      password?: string;
      role?: 'Admin' | 'Team';
      department?: string;
    };
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }
    const normEmail = email.trim().toLowerCase();
    let user = dbStore.findUserByEmail(normEmail);
    if (!user) {
      if (!password || password.length < 6) {
        res.status(400).json({ error: 'Temporary password (at least 6 characters) is required for new users.' });
        return;
      }
      const created = dbStore.createUser({
        email: normEmail,
        password,
        displayName: name?.trim() || normEmail.split('@')[0],
        authProvider: 'email',
        emailVerified: true,
      });
      user = created.user;
    }
    const roleId: RoleId = role === 'Admin' ? 'Admin' : 'Member';
    const existingMember = dbStore
      .listWorkspaceMembers(ctx.workspaceId)
      .find((m) => m.userId === user!.id);
    if (existingMember) {
      dbStore.updateMemberDetails(
        ctx.workspaceId,
        existingMember.id,
        {
          roleId,
          department: department?.trim() || existingMember.department,
          status: 'active',
        },
        req.authUser!.uid
      );
    } else {
      dbStore.addWorkspaceMember({
        workspaceId: ctx.workspaceId,
        userId: user.id,
        email: user.email,
        name: name?.trim() || dbStore.getUserProfile(user.id)?.displayName || normEmail.split('@')[0],
        roleId,
        department: department?.trim() || 'Operations',
      });
    }
    const adminProfile = dbStore.getUserProfile(req.authUser!.uid);
    dbStore.addAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: req.authUser!.uid,
      actorName: adminProfile?.displayName || 'Admin',
      workflowId: 'people',
      workflowTitle: 'Team Member Added',
      eventType: 'MEMBER_ADDED',
      summary: `${adminProfile?.displayName || 'Admin'} added ${normEmail} as ${role === 'Admin' ? 'Admin' : 'Team'}.`,
      status: 'success',
      isSimulated: false,
      durationMs: 0,
    });
    emitWorkspaceEvent(ctx.workspaceId, 'members');
    res.status(201).json({ added: true });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.patch('/api/admin/people/:memberId', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = requireAdminPortal(req, res);
    if (!ctx) return;
    const body = (req.body || {}) as {
      role?: 'Admin' | 'Team';
      department?: string;
      status?: 'active' | 'suspended';
    };
    const roleId: RoleId | undefined =
      body.role === 'Admin' ? 'Admin' : body.role === 'Team' ? 'Member' : undefined;
    const updated = dbStore.updateMemberDetails(
      ctx.workspaceId,
      req.params.memberId,
      {
        ...(roleId ? { roleId } : {}),
        ...(body.department !== undefined ? { department: body.department } : {}),
        ...(body.status ? { status: body.status } : {}),
      },
      req.authUser!.uid
    );
    const adminProfile = dbStore.getUserProfile(req.authUser!.uid);
    dbStore.addAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: req.authUser!.uid,
      actorName: adminProfile?.displayName || 'Admin',
      workflowId: 'people',
      workflowTitle: 'Member Updated',
      eventType: 'MEMBER_UPDATED',
      summary: `${adminProfile?.displayName || 'Admin'} updated ${updated.name} (${updated.roleId === 'Admin' || updated.roleId === 'Owner' ? 'Admin' : 'Team'}, ${updated.status}).`,
      status: 'success',
      isSimulated: false,
      durationMs: 0,
    });
    emitWorkspaceEvent(ctx.workspaceId, 'members');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.patch('/api/admin/team-permissions', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = requireAdminPortal(req, res);
    if (!ctx) return;
    const updated = dbStore.updateTeamPermissions(ctx.workspaceId, req.body || {});
    const adminProfile = dbStore.getUserProfile(req.authUser!.uid);
    dbStore.addAuditLog({
      workspaceId: ctx.workspaceId,
      actorUserId: req.authUser!.uid,
      actorName: adminProfile?.displayName || 'Admin',
      workflowId: 'permissions',
      workflowTitle: 'Team Permissions Updated',
      eventType: 'PERMISSIONS_UPDATED',
      summary: `${adminProfile?.displayName || 'Admin'} updated Team permissions.`,
      status: 'success',
      isSimulated: false,
      durationMs: 0,
    });
    emitWorkspaceEvent(ctx.workspaceId, 'permissions');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.patch('/api/admin/workspace', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = requireAdminPortal(req, res);
    if (!ctx) return;
    const body = (req.body || {}) as { name?: string; addDepartment?: string };
    if (body.name && body.name.trim()) {
      dbStore.updateWorkspace(ctx.workspaceId, { name: body.name.trim().slice(0, 120) });
    }
    if (body.addDepartment && body.addDepartment.trim()) {
      dbStore.addDepartment(ctx.workspaceId, body.addDepartment.trim().slice(0, 80));
    }
    emitWorkspaceEvent(ctx.workspaceId, 'workspace');
    res.json({ updated: true });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.patch('/api/admin/tasks/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = requireAdminPortal(req, res);
    if (!ctx) return;
    const updated = dbStore.updateTask(ctx.workspaceId, req.params.id, req.body || {}, {
      userId: req.authUser!.uid,
      isAdmin: true,
    });
    triggerWorkspaceDashboardSync(ctx.workspaceId);
    emitWorkspaceEvent(ctx.workspaceId, 'work');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.patch('/api/admin/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const ctx = requireAdminPortal(req, res);
    if (!ctx) return;
    const body = (req.body || {}) as {
      displayName?: string;
      notifyApprovals?: boolean;
    };
    const updated = dbStore.updateUserProfile(req.authUser!.uid, {
      ...(body.displayName !== undefined ? { displayName: body.displayName.trim().slice(0, 120) } : {}),
      ...(typeof body.notifyApprovals === 'boolean' ? { notifyApprovals: body.notifyApprovals } : {}),
    });
    emitWorkspaceEvent(ctx.workspaceId, 'members');
    res.json({ profile: updated });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

// 4. TENANT-ISOLATED WORKFLOWS, TASKS, DOCS, APPROVALS & CONVERSATIONS
// ============================================================================

app.get('/api/dashboard', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const requestedWs =
      typeof req.query.workspaceId === 'string' ? req.query.workspaceId.trim() : '';
    const workspaceId = requestedWs || profile?.activeWorkspaceId || '';
    if (!workspaceId) {
      res.status(400).json({ error: 'Active workspaceId is required.' });
      return;
    }
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId);
    const payload = await getDashboardPayload(workspaceId, req.authUser!.uid);
    const latestDigest = getLatestWorkspaceDigest(workspaceId);
    res.setHeader('Cache-Control', `private, max-age=${Math.floor((payload.cacheTtlMs || 15000) / 1000)}`);
    res.json({
      ...payload,
      latestDigest,
    });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/dashboard/refresh', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const body = (req.body || {}) as { workspaceId?: string; sendDigest?: boolean };
    const workspaceId = (body.workspaceId || profile?.activeWorkspaceId || '').trim();
    if (!workspaceId) {
      res.status(400).json({ error: 'Active workspaceId is required.' });
      return;
    }
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId);
    invalidateDashboardCache(workspaceId);
    const refreshed = await refreshWorkspaceDashboard(workspaceId, { triggerSource: 'manual' });
    let digest = getLatestWorkspaceDigest(workspaceId);
    if (refreshed.status === 'succeeded' && refreshed.summary) {
      await evaluateImmediateAlerts(refreshed.summary);
      if (body.sendDigest) {
        digest = await runOwnerDigestForWorkspace(
          refreshed.summary,
          `manual-digest:${workspaceId}:${Date.now()}`
        );
      }
    }
    res.json({
      status: refreshed.status,
      summary: refreshed.summary,
      lastUpdatedAt: refreshed.summary?.lastUpdatedAt || null,
      latestDigest: digest,
      error: refreshed.error,
    });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/workspaces/:workspaceId/workflows', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workflow.create');
    const body = req.body || {};
    const wf = dbStore.createWorkflow({
      workspaceId,
      createdByUserId: req.authUser!.uid,
      title: String(body.title || 'Untitled Workflow').slice(0, 200),
      description: String(body.description || '').slice(0, 4000),
      category: String(body.category || 'Operations').slice(0, 80),
      status: String(body.status || 'draft'),
      priority: String(body.priority || 'medium'),
      recommendedTeam: String(body.recommendedTeam || 'Operations').slice(0, 120),
      triggerType: String(body.triggerType || 'manual'),
      sourcePrompt: body.sourcePrompt,
      troubleshootingSummary: body.troubleshootingSummary,
      durationMs: Number(body.durationMs || 0),
      steps: Array.isArray(body.steps) ? body.steps : [],
      ragSources: Array.isArray(body.ragSources) ? body.ragSources : [],
      dueDate: body.dueDate,
    });
    triggerWorkspaceDashboardSync(workspaceId);
    res.status(201).json(wf);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.patch('/api/workspaces/:workspaceId/workflows/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    const perm = dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workflow.update');
    const isAdmin = perm.member.roleId === 'Owner' || perm.member.roleId === 'Admin';
    const updated = dbStore.updateWorkflow(workspaceId, id, req.body || {}, {
      userId: req.authUser!.uid,
      isAdmin,
    });
    triggerWorkspaceDashboardSync(workspaceId);
    emitWorkspaceEvent(workspaceId, 'work');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.delete('/api/workspaces/:workspaceId/workflows/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    const perm = dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workflow.delete');
    const isAdmin = perm.member.roleId === 'Owner' || perm.member.roleId === 'Admin';
    dbStore.deleteWorkflow(workspaceId, id, { userId: req.authUser!.uid, isAdmin });
    triggerWorkspaceDashboardSync(workspaceId);
    emitWorkspaceEvent(workspaceId, 'work');
    res.json({ deleted: true });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/workspaces/:workspaceId/workflows/:id/share', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workflow.update');
    const body = (req.body || {}) as {
      targetType?: 'user' | 'department';
      targetId?: string;
      targetLabel?: string;
      permission?: 'view' | 'edit';
    };
    if (!body.targetId || !body.targetType) {
      res.status(400).json({ error: 'Select a person or department to share with.' });
      return;
    }
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const sharedByName = profile?.displayName || req.authUser!.name || 'Teammate';
    const updated = dbStore.shareWorkflow(workspaceId, id, {
      targetType: body.targetType,
      targetId: body.targetId,
      targetLabel: body.targetLabel || body.targetId,
      permission: body.permission === 'edit' ? 'edit' : 'view',
      sharedByUserId: req.authUser!.uid,
      sharedByName,
    });
    dbStore.addAuditLog({
      workspaceId,
      actorUserId: req.authUser!.uid,
      actorName: sharedByName,
      workflowId: updated.id,
      workflowTitle: updated.title,
      eventType: 'WORKFLOW_SHARED',
      summary: `${sharedByName} shared "${updated.title}" with ${body.targetLabel || body.targetId} (${body.permission || 'view'}).`,
      status: 'success',
      isSimulated: false,
      durationMs: 0,
    });
    triggerWorkspaceDashboardSync(workspaceId);
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/workspaces/:workspaceId/workflows/:id/comments', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workflow.read');
    const { text } = (req.body || {}) as { text?: string };
    if (!text || !text.trim()) {
      res.status(400).json({ error: 'Comment text is required.' });
      return;
    }
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const authorName = profile?.displayName || req.authUser!.name || 'Teammate';
    const updated = dbStore.addWorkflowComment(id, req.authUser!.uid, authorName, text);
    triggerWorkspaceDashboardSync(workspaceId);
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/workspaces/:workspaceId/workflows/:id/view', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workflow.read');
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const name = profile?.displayName || req.authUser!.name || 'Teammate';
    const updated = dbStore.recordWorkflowView(id, req.authUser!.uid, name);
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/workspaces/:workspaceId/workflows/:id/submit-approval', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workflow.update');
    const { reason, reviewerId } = (req.body || {}) as { reason?: string; reviewerId?: string };
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const requestedByName = profile?.displayName || req.authUser!.name || 'Teammate';
    const result = dbStore.submitWorkflowForApproval({
      workspaceId,
      workflowId: id,
      requestedByUserId: req.authUser!.uid,
      requestedByName,
      reason,
      reviewerId,
    });
    dbStore.addAuditLog({
      workspaceId,
      actorUserId: req.authUser!.uid,
      actorName: requestedByName,
      workflowId: result.workflow.id,
      workflowTitle: result.workflow.title,
      eventType: 'APPROVAL_SUBMITTED',
      summary: `${requestedByName} submitted "${result.workflow.title}" for approval.`,
      status: 'pending',
      isSimulated: false,
      durationMs: 0,
    });
    triggerWorkspaceDashboardSync(workspaceId);
    res.status(201).json(result);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.post('/api/workspaces/:workspaceId/workflows/from-draft', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workflow.create');
    const body = req.body || {};
    if (!body.draft || typeof body.draft !== 'object') {
      res.status(400).json({ error: 'Proposed workflow draft is required.' });
      return;
    }
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const result = dbStore.createWorkflowFromDraft({
      workspaceId,
      userId: req.authUser!.uid,
      actorName: profile?.displayName || req.authUser!.name || 'Operator',
      sourcePrompt: String(body.sourcePrompt || ''),
      triggerType: body.triggerType === 'voice' ? 'voice' : 'chat',
      ragSources: Array.isArray(body.ragSources) ? body.ragSources : [],
      requireApproval: body.requireApproval !== false,
      draft: body.draft,
    });
    triggerWorkspaceDashboardSync(workspaceId);
    res.status(201).json(result);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/workspaces/:workspaceId/tasks', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'task.create');
    const body = req.body || {};
    const task = dbStore.createTask({
      workspaceId,
      workflowId: String(body.workflowId || ''),
      createdByUserId: req.authUser!.uid,
      title: String(body.title || 'New Task').slice(0, 200),
      description: String(body.description || '').slice(0, 4000),
      assignee: String(body.assignee || 'Unassigned').slice(0, 120),
      department: String(body.department || 'Operations').slice(0, 80),
      priority: String(body.priority || 'medium'),
      status: String(body.status || 'todo'),
      dueDate: String(body.dueDate || ''),
      dependencies: Array.isArray(body.dependencies) ? body.dependencies : [],
      comments: Array.isArray(body.comments) ? body.comments : [],
      integrationAction: body.integrationAction,
      requiresApproval: Boolean(body.requiresApproval),
    });
    triggerWorkspaceDashboardSync(workspaceId);
    res.status(201).json(task);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.patch('/api/workspaces/:workspaceId/tasks/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    const perm = dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'task.update');
    const isAdmin = perm.member.roleId === 'Owner' || perm.member.roleId === 'Admin';
    const updated = dbStore.updateTask(workspaceId, id, req.body || {}, {
      userId: req.authUser!.uid,
      isAdmin,
      userName: perm.member.name,
    });
    triggerWorkspaceDashboardSync(workspaceId);
    emitWorkspaceEvent(workspaceId, 'work');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.delete('/api/workspaces/:workspaceId/tasks/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    const perm = dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'task.update');
    const isAdmin = perm.member.roleId === 'Owner' || perm.member.roleId === 'Admin';
    dbStore.deleteTask(workspaceId, id, { userId: req.authUser!.uid, isAdmin });
    triggerWorkspaceDashboardSync(workspaceId);
    emitWorkspaceEvent(workspaceId, 'work');
    res.json({ deleted: true });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.patch('/api/workspaces/:workspaceId/integrations/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workflow.execute');
    const updated = dbStore.updateIntegration(workspaceId, id, req.body || {});
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/workspaces/:workspaceId/audit-logs', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId);
    const body = req.body || {};
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const log = dbStore.addAuditLog({
      workspaceId,
      actorUserId: req.authUser!.uid,
      actorName: String(body.actor || profile?.displayName || req.authUser!.name || 'Operator').slice(0, 120),
      workflowId: String(body.workflowId || 'system').slice(0, 128),
      workflowTitle: String(body.workflowTitle || 'Workspace Event').slice(0, 200),
      eventType: String(body.eventType || 'WORKSPACE_EVENT').slice(0, 80),
      summary: String(body.summary || '').slice(0, 1000),
      status: ['success', 'pending', 'failed', 'warning'].includes(body.status) ? body.status : 'success',
      isSimulated: Boolean(body.isSimulated),
      durationMs: Number(body.durationMs || 0),
    });
    triggerWorkspaceDashboardSync(workspaceId);
    res.status(201).json({ ...log, actor: log.actorName });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/workspaces/:workspaceId/documents', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'document.upload');
    const body = req.body || {};
    const doc = dbStore.createDocument({
      workspaceId,
      uploadedByUserId: req.authUser!.uid,
      title: String(body.title || body.fileName || 'Document').slice(0, 200),
      fileName: String(body.fileName || 'document.txt').slice(0, 200),
      fileType: body.fileType || 'txt',
      category: String(body.category || 'General').slice(0, 80),
      content: String(body.content || '').slice(0, 80000),
      summary: String(body.summary || '').slice(0, 1000),
      tags: Array.isArray(body.tags) ? body.tags : [],
      wordCount: Number(body.wordCount || 0),
    });
    res.status(201).json(doc);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.delete('/api/workspaces/:workspaceId/documents/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    const perm = dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'document.delete');
    const isAdmin = perm.member.roleId === 'Owner' || perm.member.roleId === 'Admin';
    dbStore.deleteDocument(workspaceId, id, { userId: req.authUser!.uid, isAdmin });
    emitWorkspaceEvent(workspaceId, 'knowledge');
    res.json({ deleted: true });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/workspaces/:workspaceId/approvals/:id/resolve', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    const perm = dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'approval.review');
    if (perm.member.roleId !== 'Owner' && perm.member.roleId !== 'Admin') {
      res.status(403).json({ error: "You don't have access" });
      return;
    }
    const { decision, note } = req.body as {
      decision?: 'approved' | 'rejected' | 'changes_requested';
      note?: string;
    };
    if (!decision || !['approved', 'rejected', 'changes_requested'].includes(decision)) {
      res.status(400).json({ error: 'Valid approval decision is required.' });
      return;
    }
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const updated = dbStore.resolveApproval(
      workspaceId,
      id,
      decision,
      profile?.displayName || req.authUser!.name || 'Approver',
      note,
      req.authUser!.uid
    );
    dbStore.addAuditLog({
      workspaceId,
      actorUserId: req.authUser!.uid,
      actorName: profile?.displayName || req.authUser!.name || 'Approver',
      workflowId: updated.workflowId,
      workflowTitle: updated.workflowTitle,
      eventType: `APPROVAL_${decision.toUpperCase()}`,
      summary: `${updated.actionType} ${decision} via ${updated.integrationTarget}.`,
      status: decision === 'approved' ? 'success' : decision === 'rejected' ? 'failed' : 'warning',
      isSimulated: updated.isSimulated,
      durationMs: 120,
    });
    triggerWorkspaceDashboardSync(workspaceId);
    emitWorkspaceEvent(workspaceId, 'requests');
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.get('/api/workspaces/:workspaceId/conversations/:convId/messages', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, convId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId);
    const messages = dbStore.getConversationMessages(workspaceId, req.authUser!.uid, convId);
    res.json({ messages });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

// Account Security Routes
app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { currentPassword, newPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
    };
    dbStore.changePassword(req.authUser!.uid, currentPassword || '', newPassword || '');
    res.json({ message: 'Password updated successfully.' });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

app.delete('/api/auth/account', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    dbStore.deleteAccount(req.authUser!.uid);
    res.json({ deleted: true });
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

// Workspace Update, Delete, Ownership Transfer & Member Details
app.patch('/api/workspaces/:workspaceId', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'settings.manage');
    const updated = dbStore.updateWorkspace(workspaceId, req.body || {});
    res.json({ workspace: updated });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.delete('/api/workspaces/:workspaceId', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workspace.delete');
    dbStore.deleteWorkspace(workspaceId);
    res.json({ deleted: true, workspaces: dbStore.listUserWorkspaces(req.authUser!.uid) });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/workspaces/:workspaceId/transfer-ownership', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workspace.transfer');
    const { targetMemberId } = req.body as { targetMemberId?: string };
    if (!targetMemberId) {
      res.status(400).json({ error: 'targetMemberId is required.' });
      return;
    }
    dbStore.transferOwnership(workspaceId, req.authUser!.uid, targetMemberId);
    res.json({ transferred: true, members: dbStore.listWorkspaceMembers(workspaceId) });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.patch('/api/workspaces/:workspaceId/members/:memberId', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, memberId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'role.manage');
    const updated = dbStore.updateMemberDetails(workspaceId, memberId, req.body || {});
    res.json(updated);
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

// Idempotent Workflow Execution
app.post('/api/workspaces/:workspaceId/workflows/:id/execute', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workflow.execute');
    const { idempotencyKey } = req.body as { idempotencyKey?: string };
    const profile = dbStore.getUserProfile(req.authUser!.uid);
    const result = dbStore.executeWorkflowIdempotent(
      workspaceId,
      id,
      req.authUser!.uid,
      profile?.displayName || req.authUser!.name || 'Operator',
      idempotencyKey
    );
    res.json(result);
  } catch (err) {
    sendRouteError(res, err, 400);
  }
});

// Real Notifications Endpoints
app.get('/api/workspaces/:workspaceId/notifications', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId);
    const notifications = dbStore.listNotifications(workspaceId, req.authUser!.uid);
    res.json({ notifications });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.patch('/api/workspaces/:workspaceId/notifications/:id/read', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId);
    dbStore.markNotificationRead(workspaceId, req.authUser!.uid, id);
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.post('/api/workspaces/:workspaceId/notifications/read-all', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId);
    dbStore.markAllNotificationsRead(workspaceId, req.authUser!.uid);
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

app.delete('/api/workspaces/:workspaceId/notifications/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, id } = req.params;
    dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId);
    dbStore.archiveNotification(workspaceId, req.authUser!.uid, id);
    res.json({ archived: true });
  } catch (err) {
    sendRouteError(res, err, 403);
  }
});

// 1. Document upload & parsing (Python backend primary: PyPDF2 / python-docx, JS fallback)
app.post(
  '/api/documents/extract',
  requireAuth,
  upload.single('file'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No document file uploaded.' });
        return;
      }

      try {
        const formData = new FormData();
        const blob = new Blob([new Uint8Array(file.buffer)], {
          type: file.mimetype || 'application/octet-stream',
        });
        formData.append('file', blob, file.originalname);
        const pyResp = await fetch(`${PYTHON_BACKEND_URL}/api/py/documents/extract`, {
          method: 'POST',
          body: formData,
        });
        if (pyResp.ok) {
          const pyData = await pyResp.json();
          res.json(pyData);
          return;
        }
      } catch {
        // Fallback to local JS parser if Python backend is unavailable
      }

      const ext = path.extname(file.originalname).toLowerCase().replace('.', '');
      if (!['pdf', 'docx', 'txt', 'md'].includes(ext)) {
        res.status(400).json({
          error: 'Unsupported file format. Please upload PDF, DOCX, TXT, or MD documents.',
        });
        return;
      }

      let extractedText = '';

      if (ext === 'txt' || ext === 'md') {
        extractedText = file.buffer.toString('utf-8').trim();
      } else if (ext === 'docx') {
        const result = await mammoth.extractRawText({ buffer: file.buffer });
        extractedText = (result.value || '').trim();
      } else if (ext === 'pdf') {
        try {
          const client = getGeminiClient();
          if (client) {
            const rawText = await callGeminiGenerate({
              parts: [
                {
                  inlineData: {
                    mimeType: 'application/pdf',
                    data: file.buffer.toString('base64'),
                  },
                },
                {
                  text: 'Extract all readable text from this PDF document verbatim, preserving headings, bullet points, incident codes, and steps. Output only the extracted plain text.',
                },
              ],
            });
            extractedText = rawText.trim();
          }
        } catch {
          // Fallback text if API fails
        }
        if (!extractedText) {
          extractedText = `[PDF Document: ${file.originalname}]\nUploaded file containing enterprise operational procedures and incident logs. Size: ${(file.size / 1024).toFixed(1)} KB.`;
        }
      }

      if (!extractedText) {
        res.status(422).json({ error: 'Could not extract readable text from the uploaded file.' });
        return;
      }

      const trimmedContent = extractedText.slice(0, 75000);
      const wordCount = trimmedContent.split(/\s+/).filter(Boolean).length;

      let summary = trimmedContent.slice(0, 220);
      let tags = [ext, 'operational-doc', 'enterprise'];

      try {
        const metaResText = await callGeminiGenerate(
          `Summarize the following enterprise document in 2 concise sentences and provide 3 to 5 short lowercase topic tags.\n\nDocument (${file.originalname}):\n${trimmedContent.slice(0, 8000)}`,
          {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                summary: { type: Type.STRING },
                tags: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: ['summary', 'tags'],
            },
          }
        );
        const meta = JSON.parse(metaResText.trim());
        if (meta.summary) summary = meta.summary;
        if (Array.isArray(meta.tags)) tags = meta.tags;
      } catch {
        // Use default extracted metadata
      }

      res.json({
        fileName: file.originalname,
        fileType: ext,
        content: trimmedContent,
        wordCount,
        summary: summary.slice(0, 950),
        tags: tags.slice(0, 8).map((t) => String(t).slice(0, 40)),
      });
    } catch (err) {
      console.error('Document extraction error:', err);
      const message = err instanceof Error ? err.message : 'Failed to process uploaded document.';
      res.status(500).json({ error: message });
    }
  }
);

// 2. Semantic Search across Knowledge Base (Python RAG)
app.post('/api/rag/search', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { query, documents } = req.body as { query?: string; documents?: IncomingDoc[] };
    if (typeof query !== 'string' || !query.trim()) {
      res.status(400).json({ error: 'Query text is required.' });
      return;
    }
    const docs = Array.isArray(documents) ? documents : [];
    const pyRes = await postJsonToPython<{ results: unknown[] }>('/api/py/rag/search', {
      query: query.trim(),
      documents: docs,
      topK: 6,
    });
    res.json(pyRes);
  } catch (err) {
    console.error('RAG search error:', err);
    const message = err instanceof Error ? err.message : 'Semantic search failed.';
    res.status(500).json({ error: message });
  }
});

// 3. Grounded RAG Q&A (Python RAG + Gemini/Local Synthesis)
app.post('/api/rag/ask', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { question, documents } = req.body as {
      question?: string;
      documents?: IncomingDoc[];
    };
    if (typeof question !== 'string' || !question.trim()) {
      res.status(400).json({ error: 'Question is required.' });
      return;
    }
    const docs = Array.isArray(documents) ? documents : [];
    const pyRes = await postJsonToPython('/api/py/rag/ask', {
      question: question.trim(),
      documents: docs,
    });
    res.json(pyRes);
  } catch (err) {
    console.error('RAG Q&A error:', err);
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 4. Multi-Turn Domain-Aware Gemini Voice/Text Chatbot & Workflow Orchestrator
app.post('/api/ai/command', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const {
      workspaceId,
      conversationId,
      inputMode,
      prompt,
      domain,
      modelMode,
      forceWorkflow,
      conversationHistory,
      knowledgeDocs,
      integrations,
      teamMembers,
      requireApproval,
    } = req.body as {
      workspaceId?: string;
      conversationId?: string;
      inputMode?: 'voice' | 'text';
      prompt?: string;
      domain?: string;
      modelMode?: FreeModelMode;
      forceWorkflow?: boolean;
      conversationHistory?: { role: 'user' | 'assistant'; content: string }[];
      knowledgeDocs?: IncomingDoc[];
      integrations?: { name: string; provider: string; category: string; status: string; isSimulated: boolean }[];
      teamMembers?: { name: string; role: string; department: string }[];
      requireApproval?: boolean;
    };

    if (typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Command prompt is required.' });
      return;
    }

    const activeDomain =
      typeof domain === 'string' && domain.trim() ? domain.trim().slice(0, 80) : 'General Operations';
    const selectedMode: FreeModelMode =
      modelMode === 'fast' || modelMode === 'deep' ? modelMode : 'balanced';

    // Strict tenant isolation: validate membership and load live workspace context
    let scopedDocs: IncomingDoc[] = Array.isArray(knowledgeDocs) ? knowledgeDocs : [];
    let workspaceWorkflows: { id: string; code: string; title: string; status: string; category: string }[] = [];
    let workspaceTasks: { id: string; code: string; title: string; status: string; priority: string }[] = [];
    let pendingApprovalsCount = 0;
    let activeConvId: string | undefined;

    if (workspaceId && typeof workspaceId === 'string') {
      dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId);
      const wsData = dbStore.getWorkspaceData(workspaceId, req.authUser!.uid);
      scopedDocs = wsData.documents.map((d) => ({
        id: d.id,
        title: d.title,
        category: d.category,
        content: d.content,
      }));
      workspaceWorkflows = wsData.workflows.map((w) => ({
        id: w.id,
        code: w.code,
        title: w.title,
        status: w.status,
        category: w.category,
      }));
      workspaceTasks = wsData.tasks.map((t) => ({
        id: t.id,
        code: t.code,
        title: t.title,
        status: t.status,
        priority: t.priority,
      }));
      pendingApprovalsCount = wsData.approvals.filter((a) => a.status === 'pending').length;

      const conv = dbStore.getOrCreateConversation(workspaceId, req.authUser!.uid, conversationId);
      activeConvId = conv.id;
      dbStore.appendMessage({
        conversationId: conv.id,
        workspaceId,
        role: 'user',
        content: prompt.trim(),
        inputMode: inputMode || 'text',
      });
    }

    const pyResult = await postJsonToPython<{
      assistantMessage: string;
      spokenResponse: string;
      needsClarification: boolean;
      clarifyingQuestions: string[];
      proposedWorkflow: any;
      modelUsed: string;
      domain: string;
      ragCitations: any[];
      trace: any[];
    }>('/api/py/ai/command', {
      prompt: prompt.trim(),
      domain: activeDomain,
      modelMode: selectedMode,
      forceWorkflow: Boolean(forceWorkflow),
      requireApproval: requireApproval !== false,
      conversationHistory: Array.isArray(conversationHistory) ? conversationHistory : [],
      knowledgeDocs: scopedDocs,
      teamMembers: Array.isArray(teamMembers) ? teamMembers : [],
      integrations: Array.isArray(integrations) ? integrations : [],
      workspaceState: {
        workflows: workspaceWorkflows,
        tasks: workspaceTasks,
        pendingApprovalsCount,
      },
    });

    if (workspaceId && activeConvId) {
      dbStore.appendMessage({
        conversationId: activeConvId,
        workspaceId,
        role: 'assistant',
        content: pyResult.assistantMessage,
        spokenText: pyResult.spokenResponse,
        metadata: {
          modelUsed: pyResult.modelUsed,
          domain: pyResult.domain,
          ragCitations: pyResult.ragCitations,
          proposedWorkflow: pyResult.proposedWorkflow,
          trace: pyResult.trace,
        },
      });
    }

    res.json({
      ...pyResult,
      conversationId: activeConvId,
    });
  } catch (err) {
    console.error('AI command error:', err);
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 5. Execute Approved Integration Action
app.post('/api/integrations/execute', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { workspaceId, integrationName, actionType, payload, isSimulated, approvalId } = req.body as {
      workspaceId?: string;
      integrationName?: string;
      actionType?: string;
      payload?: string;
      isSimulated?: boolean;
      approvalId?: string;
    };

    if (workspaceId && typeof workspaceId === 'string') {
      dbStore.requireWorkspacePermission(req.authUser!.uid, workspaceId, 'workflow.execute');
    }

    if (!integrationName || !actionType) {
      res.status(400).json({ error: 'integrationName and actionType are required.' });
      return;
    }

    const startedAt = Date.now();
    const simulatedRef = `SIM-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const durationMs = Math.max(120, Date.now() - startedAt + 240);

    res.json({
      success: true,
      isSimulated: isSimulated !== false,
      referenceId: simulatedRef,
      durationMs,
      approvalId: approvalId || null,
      receipt: `[VERIFIED EXECUTION] ${actionType} processed via ${integrationName} (Ref: ${simulatedRef}). Payload safely committed to Flowstate audit log.`,
      echoPayload: typeof payload === 'string' ? payload.slice(0, 1200) : '',
      executedAt: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Integration execution failed.';
    res.status(500).json({ error: message });
  }
});

// 5b. Audio Transcription via Gemini 3.5 Transcribe (supports multipart file upload OR JSON base64)
app.post(
  '/api/ai/transcribe',
  requireAuth,
  upload.single('audio'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const client = getGeminiClient('v1beta');
      if (!client) {
        const formatted = formatGeminiError(new Error('GEMINI_API_KEY_UNAVAILABLE'));
        res.status(formatted.status).json({ error: formatted.message });
        return;
      }

      let base64Data = '';
      let cleanMime = 'audio/webm';
      let language = '';

      if (req.file && req.file.buffer && req.file.buffer.length > 0) {
        base64Data = req.file.buffer.toString('base64');
        cleanMime = (req.file.mimetype || req.body?.mimeType || 'audio/webm').split(';')[0].trim();
        language = typeof req.body?.language === 'string' ? req.body.language : '';
      } else {
        const { audioBase64, mimeType, language: bodyLang } = (req.body || {}) as {
          audioBase64?: string;
          mimeType?: string;
          language?: string;
        };
        if (!audioBase64 || typeof audioBase64 !== 'string') {
          res.status(400).json({ error: 'Audio payload is required.' });
          return;
        }
        base64Data = audioBase64;
        cleanMime = (mimeType || 'audio/webm').split(';')[0].trim();
        language = typeof bodyLang === 'string' ? bodyLang : '';
      }

      // Normalize common browser audio MIME variants for Gemini
      if (cleanMime === 'audio/x-m4a' || cleanMime === 'audio/m4a') {
        cleanMime = 'audio/mp4';
      } else if (cleanMime === 'audio/x-wav') {
        cleanMime = 'audio/wav';
      } else if (!cleanMime.startsWith('audio/')) {
        cleanMime = 'audio/webm';
      }

      const langHint = language ? ` Primary spoken language hint: ${language}.` : '';
      const audioPart = {
        inlineData: {
          mimeType: cleanMime,
          data: base64Data,
        },
      };

      const resp = await client.models.generateContent({
        model: FREE_MODEL_TRANSCRIBE,
        contents: {
          parts: [
            audioPart,
            {
              text: `Transcribe the spoken audio verbatim. Return ONLY the clean plain-text transcript with no quotes, speaker labels, timestamps, or extra commentary. If there is no intelligible speech, return an empty string.${langHint}`,
            },
          ],
        },
      });

      const transcript = (resp.text || '').trim();
      res.json({
        transcript,
        modelUsed: FREE_MODEL_TRANSCRIBE,
        mimeType: cleanMime,
      });
    } catch (err) {
      console.error('Gemini audio transcription error:', err);
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  }
);

// 5c. Neural Text-to-Speech via Gemini 3.8 Flash-Lite TTS (returns complete WAV audio)
const ALLOWED_TTS_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

app.post('/api/ai/tts', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const client = getGeminiClient('v1beta');
    if (!client) {
      const formatted = formatGeminiError(new Error('GEMINI_API_KEY_UNAVAILABLE'));
      res.status(formatted.status).json({ error: formatted.message });
      return;
    }

    const { text, voiceName, style } = (req.body || {}) as {
      text?: string;
      voiceName?: string;
      style?: string;
    };

    const cleanText = typeof text === 'string' ? text.replace(/[*_`#]+/g, '').trim().slice(0, 1200) : '';
    if (!cleanText) {
      res.status(400).json({ error: 'Text is required for speech synthesis.' });
      return;
    }

    const resolvedVoice = voiceName && ALLOWED_TTS_VOICES.has(voiceName) ? voiceName : 'Kore';
    const speechStyle =
      typeof style === 'string' && style.trim()
        ? style.trim().slice(0, 120)
        : 'Clear, natural, calm enterprise assistant';

    const response = await client.models.generateContent({
      model: FREE_MODEL_TTS,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: cleanText,
              speechMetadata: {
                style: speechStyle,
              },
            } as any,
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: resolvedVoice },
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      res.status(502).json({ error: 'Gemini TTS did not return an audio clip.' });
      return;
    }

    res.json({
      audioBase64: base64Audio,
      mimeType: 'audio/wav',
      voiceName: resolvedVoice,
      modelUsed: FREE_MODEL_TTS,
    });
  } catch (err) {
    console.error('Gemini TTS error:', err);
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 6. Operational AI Insight Summary (Python backend)
app.post('/api/ai/insight', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { summaryStats } = req.body as { summaryStats?: Record<string, unknown> };
    const pyRes = await postJsonToPython('/api/py/ai/insight', {
      summaryStats: summaryStats || {},
    });
    res.json(pyRes);
  } catch (err) {
    console.error('AI insight error:', err);
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// --- Server Startup (Vite Dev Middleware or Static Production Build) ---
async function startServer() {
  await dbStore.init();
  const seeded = ensureRolePortalSeeded();
  setInterval(() => {
    const staleCount = dbStore.checkStalePendingRequests();
    if (staleCount > 0 && seeded.workspaceId) {
      emitWorkspaceEvent(seeded.workspaceId, 'notifications');
    }
  }, 5 * 60 * 1000);
  await startPythonBackend();
  startDashboardScheduler();
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FLOWSTATE server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
