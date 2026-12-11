import {
  auth,
  firestoreApiKey,
  firestoreDatabaseId,
  firestoreProjectId,
} from './workspaceAuth';

export const REST_SERVER_TIMESTAMP = Symbol('REST_SERVER_TIMESTAMP');

export interface RestIncrement {
  readonly __restIncrement: number;
}

export function restIncrement(amount: number): RestIncrement {
  return { __restIncrement: Math.trunc(amount) };
}

function isRestIncrement(v: unknown): v is RestIncrement {
  return Boolean(v && typeof v === 'object' && '__restIncrement' in v);
}

type FirestoreRestValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreRestValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreRestValue> } };

function encodeRestValue(val: unknown): FirestoreRestValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => encodeRestValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreRestValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v === undefined) continue;
      fields[k] = encodeRestValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeRestValue(val: FirestoreRestValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) {
    const ms = Date.parse(val.timestampValue);
    return Number.isFinite(ms) ? ms : Date.now();
  }
  if ('arrayValue' in val) {
    const arr = val.arrayValue?.values || [];
    return arr.map((item) => decodeRestValue(item));
  }
  if ('mapValue' in val) {
    return decodeRestFields(val.mapValue?.fields);
  }
  return undefined;
}

export function decodeRestFields(
  fields: Record<string, FirestoreRestValue> | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeRestValue(v);
  }
  return out;
}

function getBaseDocumentsPath(): string {
  return `projects/${encodeURIComponent(firestoreProjectId)}/databases/${encodeURIComponent(
    firestoreDatabaseId
  )}/documents`;
}

function getDocResourceName(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, '');
  return `projects/${firestoreProjectId}/databases/${firestoreDatabaseId}/documents/${clean}`;
}

async function getFirebaseIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sessione Firebase assente: effettua nuovamente l’accesso.');
  }
  return user.getIdToken();
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  timeoutMessage: string
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(timeoutMessage);
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export type RestWriteOp =
  | {
      type: 'set';
      path: string;
      data: Record<string, unknown>;
      exists?: boolean;
    }
  | {
      type: 'update';
      path: string;
      data: Record<string, unknown>;
    }
  | {
      type: 'delete';
      path: string;
    };

function buildRestWritePayload(op: RestWriteOp): Record<string, unknown> {
  const name = getDocResourceName(op.path);
  if (op.type === 'delete') {
    return { delete: name };
  }

  const fields: Record<string, FirestoreRestValue> = {};
  const fieldPaths: string[] = [];
  const updateTransforms: Record<string, unknown>[] = [];

  for (const [key, value] of Object.entries(op.data)) {
    if (value === undefined) continue;
    if (value === REST_SERVER_TIMESTAMP) {
      updateTransforms.push({
        fieldPath: key,
        setToServerValue: 'REQUEST_TIME',
      });
      continue;
    }
    if (isRestIncrement(value)) {
      updateTransforms.push({
        fieldPath: key,
        increment: { integerValue: String(value.__restIncrement) },
      });
      continue;
    }
    fields[key] = encodeRestValue(value);
    fieldPaths.push(key);
  }

  const writeObj: Record<string, unknown> = {
    update: {
      name,
      fields,
    },
  };

  if (op.type === 'update') {
    writeObj.updateMask = { fieldPaths };
    writeObj.currentDocument = { exists: true };
  } else if (typeof op.exists === 'boolean') {
    writeObj.currentDocument = { exists: op.exists };
  }

  if (updateTransforms.length > 0) {
    writeObj.updateTransforms = updateTransforms;
  }

  return writeObj;
}

export async function commitRestWrites(
  ops: RestWriteOp[],
  timeoutMs = 15000,
  timeoutMessage = 'Salvataggio su Firestore scaduto: verifica la connessione e riprova.'
): Promise<void> {
  if (ops.length === 0) return;
  const idToken = await getFirebaseIdToken();
  const url = `https://firestore.googleapis.com/v1/${getBaseDocumentsPath()}:commit?key=${encodeURIComponent(
    firestoreApiKey
  )}`;

  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        writes: ops.map(buildRestWritePayload),
      }),
    },
    timeoutMs,
    timeoutMessage
  );

  if (!res.ok) {
    const rawText = await res.text().catch(() => '');
    let message = `Firestore REST error (${res.status})`;
    try {
      const parsed = JSON.parse(rawText) as { error?: { message?: string; status?: string } };
      if (parsed?.error?.message) {
        message = parsed.error.status
          ? `${parsed.error.status}: ${parsed.error.message}`
          : parsed.error.message;
      }
    } catch {
      if (rawText) message = rawText.slice(0, 300);
    }
    throw new Error(message);
  }
}

export async function getDocumentRest(
  relativePath: string,
  timeoutMs = 8000
): Promise<{ id: string; data: Record<string, unknown> } | null> {
  const idToken = await getFirebaseIdToken();
  const clean = relativePath
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const url = `https://firestore.googleapis.com/v1/${getBaseDocumentsPath()}/${clean}?key=${encodeURIComponent(
    firestoreApiKey
  )}`;

  const res = await fetchWithTimeout(
    url,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    },
    timeoutMs,
    'Lettura documento Firestore scaduta.'
  );

  if (res.status === 404) return null;
  if (!res.ok) {
    const rawText = await res.text().catch(() => '');
    throw new Error(rawText || `Firestore REST GET error (${res.status})`);
  }

  const docJson = (await res.json()) as {
    name?: string;
    fields?: Record<string, FirestoreRestValue>;
  };
  const docId = docJson.name ? docJson.name.split('/').pop() || '' : clean.split('/').pop() || '';
  return {
    id: docId,
    data: decodeRestFields(docJson.fields),
  };
}

export interface RestStructuredFilter {
  fieldPath: string;
  op: 'EQUAL' | 'ARRAY_CONTAINS' | 'IN';
  value: unknown;
}

export async function runQueryRest(params: {
  parentPath?: string;
  collectionId: string;
  filters?: RestStructuredFilter[];
  orderBy?: { fieldPath: string; direction: 'ASCENDING' | 'DESCENDING' };
  limit?: number;
  timeoutMs?: number;
}): Promise<{ id: string; data: Record<string, unknown> }[]> {
  const idToken = await getFirebaseIdToken();
  const parentSuffix = params.parentPath
    ? `/${params.parentPath
        .replace(/^\/+/, '')
        .split('/')
        .map((s) => encodeURIComponent(s))
        .join('/')}`
    : '';
  const url = `https://firestore.googleapis.com/v1/${getBaseDocumentsPath()}${parentSuffix}:runQuery?key=${encodeURIComponent(
    firestoreApiKey
  )}`;

  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId: params.collectionId }],
  };

  if (params.filters && params.filters.length > 0) {
    const fieldFilters = params.filters.map((f) => ({
      fieldFilter: {
        field: { fieldPath: f.fieldPath },
        op: f.op,
        value: encodeRestValue(f.value),
      },
    }));
    structuredQuery.where =
      fieldFilters.length === 1
        ? fieldFilters[0]
        : {
            compositeFilter: {
              op: 'AND',
              filters: fieldFilters,
            },
          };
  }

  if (params.orderBy) {
    structuredQuery.orderBy = [
      {
        field: { fieldPath: params.orderBy.fieldPath },
        direction: params.orderBy.direction,
      },
    ];
  }

  if (params.limit && params.limit > 0) {
    structuredQuery.limit = params.limit;
  }

  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ structuredQuery }),
    },
    params.timeoutMs ?? 8000,
    'Interrogazione Firestore scaduta.'
  );

  if (!res.ok) {
    const rawText = await res.text().catch(() => '');
    let message = `Firestore REST query error (${res.status})`;
    try {
      const parsed = JSON.parse(rawText) as
        | { error?: { message?: string; status?: string } }
        | { error?: { message?: string; status?: string } }[];
      const errObj = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
      if (errObj?.message) {
        message = errObj.status ? `${errObj.status}: ${errObj.message}` : errObj.message;
      }
    } catch {
      if (rawText) message = rawText.slice(0, 300);
    }
    throw new Error(message);
  }

  const rows = (await res.json()) as Array<{
    document?: {
      name?: string;
      fields?: Record<string, FirestoreRestValue>;
    };
  }>;

  const docs: { id: string; data: Record<string, unknown> }[] = [];
  for (const row of rows) {
    if (!row.document?.name) continue;
    const id = row.document.name.split('/').pop() || '';
    if (!id) continue;
    docs.push({
      id,
      data: decodeRestFields(row.document.fields),
    });
  }
  return docs;
}
