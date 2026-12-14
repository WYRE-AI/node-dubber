"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.ts
var index_exports = {};
__export(index_exports, {
  API_HOST: () => API_HOST,
  AccountsResource: () => AccountsResource,
  AuthenticationError: () => AuthenticationError,
  ConflictError: () => ConflictError,
  DEFAULT_REGION: () => DEFAULT_REGION,
  DubPointsResource: () => DubPointsResource,
  DubberClient: () => DubberClient,
  DubberError: () => DubberError,
  DubberTokenProvider: () => DubberTokenProvider,
  ForbiddenError: () => ForbiddenError,
  GroupsResource: () => GroupsResource,
  HttpClient: () => HttpClient,
  NotFoundError: () => NotFoundError,
  NotificationsResource: () => NotificationsResource,
  PaginationLimitError: () => PaginationLimitError,
  ProfileResource: () => ProfileResource,
  RateLimitError: () => RateLimitError,
  RecordingsResource: () => RecordingsResource,
  ServerError: () => ServerError,
  TOKEN_PATH: () => TOKEN_PATH,
  TokenCache: () => TokenCache,
  UsersResource: () => UsersResource,
  ValidationError: () => ValidationError,
  baseUrlForRegion: () => baseUrlForRegion,
  defaultTokenCache: () => defaultTokenCache,
  parseDubberError: () => parseDubberError,
  unwrapList: () => unwrapList
});
module.exports = __toCommonJS(index_exports);

// src/auth.ts
var import_node_crypto = require("crypto");

// src/errors.ts
var DubberError = class extends Error {
  constructor(message, statusCode, response) {
    super(message);
    this.statusCode = statusCode;
    this.response = response;
    Object.setPrototypeOf(this, new.target.prototype);
  }
};
var PaginationLimitError = class extends DubberError {
  constructor(message, partial, reason) {
    super(message, 0, void 0);
    this.partial = partial;
    this.reason = reason;
  }
};
var AuthenticationError = class extends DubberError {
};
var ForbiddenError = class extends DubberError {
};
var NotFoundError = class extends DubberError {
};
var ValidationError = class extends DubberError {
};
var ConflictError = class extends DubberError {
};
var RateLimitError = class extends DubberError {
  retryAfter = 5;
};
var ServerError = class extends DubberError {
};
function str(value) {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number") return String(value);
  return void 0;
}
function extractMessage(body) {
  if (typeof body === "string") return body.trim() || void 0;
  if (body === null || typeof body !== "object") return void 0;
  const b = body;
  return str(b["message"]) ?? str(b["error_description"]) ?? str(b["error"]?.["message"]) ?? str(b["error"]) ?? str(b["Error"]);
}
function parseDubberError(status, body, headers) {
  const message = extractMessage(body);
  switch (status) {
    case 400:
    case 422:
      return new ValidationError(message ?? "Bad request", status, body);
    case 401:
      return new AuthenticationError(message ?? "Authentication failed", status, body);
    case 403:
      return new ForbiddenError(message ?? "Forbidden", status, body);
    case 404:
      return new NotFoundError(message ?? "Resource not found", status, body);
    case 409:
      return new ConflictError(message ?? "Conflict", status, body);
    case 429: {
      const error = new RateLimitError(message ?? "Rate limit exceeded", status, body);
      const retryAfter = Number.parseInt(headers?.get("retry-after") ?? "", 10);
      if (Number.isFinite(retryAfter)) error.retryAfter = retryAfter;
      return error;
    }
  }
  if (status >= 500) return new ServerError(message ?? `Server error: ${status}`, status, body);
  return new DubberError(message ?? `HTTP ${status}`, status, body);
}

// src/auth.ts
var EXPIRY_MARGIN_MS = 18e5;
var TOKEN_TIMEOUT_MS = 3e4;
var TokenCache = class {
  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
  }
  entries = /* @__PURE__ */ new Map();
  get(key) {
    return this.entries.get(key);
  }
  set(key, token) {
    this.entries.delete(key);
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== void 0) this.entries.delete(oldest);
    }
    this.entries.set(key, token);
  }
  delete(key) {
    this.entries.delete(key);
  }
  clear() {
    this.entries.clear();
  }
  get size() {
    return this.entries.size;
  }
};
var defaultTokenCache = new TokenCache();
var inFlight = /* @__PURE__ */ new Map();
var DubberTokenProvider = class {
  constructor(opts) {
    this.opts = opts;
    this.key = (0, import_node_crypto.createHash)("sha256").update(
      [opts.baseUrl, opts.clientId, opts.clientSecret, opts.authId, opts.authToken].join("\n")
    ).digest("hex");
  }
  key;
  async headers() {
    const token = await this.getToken();
    return { Authorization: `Bearer ${token.accessToken}` };
  }
  async handleUnauthorized() {
    this.opts.cache.delete(this.key);
    return true;
  }
  /** Cached token when still valid (with a margin), otherwise a fresh mint. */
  async getToken() {
    const cached = this.opts.cache.get(this.key);
    if (cached && Date.now() < cached.expiresAt - EXPIRY_MARGIN_MS) return cached;
    let pending = inFlight.get(this.key);
    if (!pending) {
      pending = this.mint().finally(() => inFlight.delete(this.key));
      inFlight.set(this.key, pending);
    }
    return pending;
  }
  async mint() {
    const base = this.opts.baseUrl.replace(/\/+$/, "");
    const response = await fetch(`${base}/token`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        grant_type: "password",
        client_id: this.opts.clientId,
        client_secret: this.opts.clientSecret,
        username: this.opts.authId,
        password: this.opts.authToken
      }).toString(),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS)
    });
    const rawText = await response.text();
    let body = rawText;
    try {
      body = JSON.parse(rawText);
    } catch {
    }
    if (!response.ok) throw parseDubberError(response.status, body, response.headers);
    const b = body ?? {};
    if (typeof b["access_token"] !== "string" || b["access_token"] === "") {
      throw new DubberError("Dubber token endpoint returned no access_token", response.status, body);
    }
    const token = {
      accessToken: b["access_token"],
      expiresAt: Date.now() + (Number(b["expires_in"]) || 0) * 1e3,
      tokenType: typeof b["token_type"] === "string" ? b["token_type"] : void 0
    };
    this.opts.cache.set(this.key, token);
    return token;
  }
};

// src/config.ts
var DEFAULT_REGION = "sandbox";
var API_HOST = "https://api.dubber.net";
function baseUrlForRegion(region) {
  const clean = region.trim().replace(/^\/+|\/+$/g, "");
  return `${API_HOST}/${clean}/v1`;
}
var TOKEN_PATH = "/token";

// src/http.ts
var RETRYABLE_STATUSES = /* @__PURE__ */ new Set([429, 500, 502, 503, 504]);
var TIMEOUT_MS = 3e4;
function parseFilename(disposition) {
  if (!disposition) return void 0;
  const extended = /filename\*\s*=\s*[^']*''([^;]+)/i.exec(disposition);
  if (extended?.[1]) return decodeURIComponent(extended[1].trim());
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
  return plain?.[1]?.trim();
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function backoff(attempt) {
  return Math.min(1e3 * 2 ** (attempt - 1), 3e4);
}
function parseBody(rawText) {
  if (rawText.length === 0) return void 0;
  try {
    return JSON.parse(rawText);
  } catch {
    return rawText;
  }
}
var HttpClient = class {
  baseUrl;
  auth;
  maxRetries;
  constructor(config) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.auth = config.auth;
    this.maxRetries = config.maxRetries ?? 3;
  }
  async request(path, options = {}) {
    const { method = "GET", params, body, responseType = "json" } = options;
    const idempotent = options.idempotent ?? method === "GET";
    const maxRetries = idempotent ? this.maxRetries : 0;
    const url = this.buildUrl(path, params);
    let attempt = 0;
    let attemptedAuthRefresh = false;
    for (; ; ) {
      const headers = {
        Accept: responseType === "binary" ? "*/*" : "application/json",
        ...body !== void 0 ? { "Content-Type": "application/json" } : {},
        ...options.headers,
        ...this.auth ? await this.auth.headers() : {}
      };
      let response;
      try {
        response = await fetch(url, {
          method,
          headers,
          body: body !== void 0 ? JSON.stringify(body) : void 0,
          signal: AbortSignal.timeout(TIMEOUT_MS)
        });
      } catch (err) {
        if (attempt >= maxRetries) throw err;
        attempt += 1;
        await sleep(backoff(attempt));
        continue;
      }
      if (response.ok) {
        if (responseType === "binary") {
          return {
            data: new Uint8Array(await response.arrayBuffer()),
            contentType: response.headers.get("content-type") ?? "application/octet-stream",
            filename: parseFilename(response.headers.get("content-disposition"))
          };
        }
        return parseBody(await response.text());
      }
      const error = parseDubberError(response.status, parseBody(await response.text()), response.headers);
      if (error instanceof AuthenticationError && !attemptedAuthRefresh && this.auth?.handleUnauthorized) {
        attemptedAuthRefresh = true;
        if (await this.auth.handleUnauthorized().catch(() => false)) continue;
      }
      const retryable = RETRYABLE_STATUSES.has(response.status) && (error instanceof RateLimitError || error instanceof ServerError);
      if (!retryable || attempt >= maxRetries) throw error;
      attempt += 1;
      const retryAfter = Number.parseInt(response.headers.get("retry-after") ?? "", 10);
      await sleep(Number.isFinite(retryAfter) ? Math.min(retryAfter * 1e3, 3e4) : backoff(attempt));
    }
  }
  /** Strip trailing slashes; undefined param values are dropped. */
  buildUrl(path, params) {
    let normalizedPath = path.startsWith("/") ? path : `/${path}`;
    if (normalizedPath.length > 1) normalizedPath = normalizedPath.replace(/\/+$/, "");
    let url = `${this.baseUrl}${normalizedPath}`;
    if (params) {
      const searchParams = new URLSearchParams();
      for (const [key, value] of Object.entries(params)) {
        if (value === void 0) continue;
        searchParams.append(key, String(value));
      }
      const qs = searchParams.toString();
      if (qs) url += `${url.includes("?") ? "&" : "?"}${qs}`;
    }
    return url;
  }
};

// src/resources/accounts.ts
var AccountsResource = class {
  constructor(http) {
    this.http = http;
  }
  /** The Group Methods docs list account creation as `POST /accounts` (unscoped by group in the path). */
  async create(data) {
    return this.http.request("/accounts", { method: "POST", body: data });
  }
  async get(accountId) {
    return this.http.request(`/accounts/${encodeURIComponent(accountId)}`);
  }
  async update(accountId, data) {
    return this.http.request(`/accounts/${encodeURIComponent(accountId)}`, {
      method: "PUT",
      body: data
    });
  }
};

// src/types/index.ts
function unwrapList(body, ...wrapperKeys) {
  if (Array.isArray(body)) return body;
  if (body && typeof body === "object") {
    const b = body;
    for (const key of wrapperKeys) {
      const value = b[key];
      if (Array.isArray(value)) return value;
    }
  }
  return [];
}

// src/resources/dub-points.ts
var MAX_COUNT = 100;
var MAX_PAGES = 50;
var DubPointsResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * Fetch one page of dub points for an account, optionally filtered by `user` (Dubber user id).
   * `count` is 1..100 (Dubber default 20); `page` is a non-negative integer with an undocumented base.
   * Throws ValidationError for invalid count/page before any request.
   * Use listAll or listAllWithStatus to fetch every page.
   */
  async list(accountId, params) {
    if (params?.count !== void 0 && (!Number.isInteger(params.count) || params.count < 1 || params.count > MAX_COUNT)) {
      throw new ValidationError(`count must be an integer between 1 and ${MAX_COUNT}`, 0, void 0);
    }
    if (params?.page !== void 0 && (!Number.isInteger(params.page) || params.page < 0)) {
      throw new ValidationError("page must be a non-negative integer", 0, void 0);
    }
    const body = await this.http.request(`/accounts/${encodeURIComponent(accountId)}/dub_points`, {
      params: params && { user: params.user, count: params.count, page: params.page }
    });
    return unwrapList(body, "dub_points", "data");
  }
  /**
   * Fetch every dub point (optionally for one user), count=100 per request.
   *
   * UNCERTAINTY: Dubber documents a `page` param for this endpoint but not
   * whether it is 0- or 1-based. So the first request omits `page` (Dubber's
   * default first page), then we request page=1, 2, 3, ...: if pages are
   * 1-based, page=1 repeats the first page (all ids already seen, skipped by
   * dedupe); if 0-based, page=1 is the genuine second page. Either way page=2
   * onward is correct. Stops on a short/empty page, or a page past page=1
   * yielding no new ids (guards against a server ignoring `page`), with a hard
   * cap of {@link MAX_PAGES} requests. Results are deduped by id.
   * By default (`onLimit: 'return'`), returns collected results even when incomplete.
   * With `onLimit: 'throw'`, throws PaginationLimitError with partial results and a reason for either incomplete stop.
   * Use listAllWithStatus to inspect truncation, stopReason, and the number of requests.
   */
  async listAll(accountId, params) {
    const result = await this.listAllWithStatus(accountId, params);
    if (result.truncated && params?.onLimit === "throw") {
      const reason = result.stopReason === "no-progress" ? "no-progress" : "limit";
      const message = reason === "limit" ? `listAll stopped at the ${MAX_PAGES}-request pagination limit; more dub points may exist ` : "listAll stopped because a later full page returned no new dub points (the server may be ignoring page); results may be incomplete ";
      throw new PaginationLimitError(
        message + `(${result.dubPoints.length} collected). Use listAllWithStatus or narrow with user.`,
        result.dubPoints,
        reason
      );
    }
    return result.dubPoints;
  }
  /**
   * Fetch deduped dub points as in listAll, reporting requests and stopReason.
   * A short/empty page is 'complete'; the 50-request cap is 'limit'; a full page past page=1
   * with no new ids is 'no-progress'. Both 'limit' and 'no-progress' set truncated to true.
   * A repeated page=1 is skipped for compatibility with 1-based paging and does not stop pagination.
   */
  async listAllWithStatus(accountId, params) {
    const seen = /* @__PURE__ */ new Set();
    const all = [];
    let requests = 0;
    for (let request = 0; request < MAX_PAGES; request++) {
      const page = await this.list(accountId, {
        user: params?.user,
        count: MAX_COUNT,
        page: request === 0 ? void 0 : request
      });
      requests++;
      let added = 0;
      for (const dp of page) {
        if (seen.has(dp.id)) continue;
        seen.add(dp.id);
        all.push(dp);
        added++;
      }
      if (page.length < MAX_COUNT) {
        return { dubPoints: all, truncated: false, stopReason: "complete", requests };
      }
      if (added === 0 && request > 1) {
        return { dubPoints: all, truncated: true, stopReason: "no-progress", requests };
      }
    }
    return { dubPoints: all, truncated: true, stopReason: "limit", requests };
  }
  async create(accountId, data) {
    return this.http.request(`/accounts/${encodeURIComponent(accountId)}/dub_points`, {
      method: "POST",
      body: data
    });
  }
  async get(dubPointId) {
    return this.http.request(`/dub_points/${encodeURIComponent(dubPointId)}`);
  }
  /** Look up a Dub.Point by external-system identifiers (e.g. a BroadWorks user id). */
  async find(params) {
    const body = await this.http.request("/dub_points/find", { params });
    return unwrapList(body, "dub_points", "data");
  }
};

// src/resources/groups.ts
var GroupsResource = class {
  constructor(http) {
    this.http = http;
  }
  async get(groupId) {
    return this.http.request(`/groups/${encodeURIComponent(groupId)}`);
  }
  async createChild(groupId, data) {
    return this.http.request(`/groups/${encodeURIComponent(groupId)}/groups`, {
      method: "POST",
      body: data
    });
  }
  async listUnidentifiedRecordings(groupId) {
    const body = await this.http.request(
      `/groups/${encodeURIComponent(groupId)}/unidentified_recordings`
    );
    return unwrapList(body, "recordings", "data");
  }
  async createUnidentifiedRecording(groupId, data) {
    return this.http.request(
      `/groups/${encodeURIComponent(groupId)}/unidentified_recordings`,
      { method: "POST", body: data }
    );
  }
};

// src/resources/notifications.ts
var NotificationsResource = class {
  constructor(http) {
    this.http = http;
  }
  async list(accountId) {
    const body = await this.http.request(`/accounts/${encodeURIComponent(accountId)}/notifications`);
    return unwrapList(body, "notifications", "data");
  }
  async create(accountId, data) {
    return this.http.request(`/accounts/${encodeURIComponent(accountId)}/notifications`, {
      method: "POST",
      body: data
    });
  }
  async get(notificationId) {
    return this.http.request(`/notifications/${encodeURIComponent(notificationId)}`);
  }
  async update(notificationId, data) {
    return this.http.request(`/notifications/${encodeURIComponent(notificationId)}`, {
      method: "PUT",
      body: data
    });
  }
  /** A newly created rest hook needs an explicit activation step before it fires. */
  async activate(notificationId) {
    return this.http.request(`/notifications/${encodeURIComponent(notificationId)}/activate`, {
      method: "POST"
    });
  }
  /** Unclaimed/undelivered notification events pending for this subscription. */
  async listUnclaimed(notificationId) {
    const body = await this.http.request(
      `/notifications/${encodeURIComponent(notificationId)}/unclaimed`
    );
    return unwrapList(body, "events", "data");
  }
  async delete(notificationId) {
    await this.http.request(`/notifications/${encodeURIComponent(notificationId)}`, {
      method: "DELETE"
    });
  }
};

// src/resources/profile.ts
var ProfileResource = class {
  constructor(http) {
    this.http = http;
  }
  /** The authenticated user/application's own profile. */
  async get() {
    return this.http.request("/profile");
  }
};

// src/resources/recordings.ts
var CONTENT_DISPOSITION_RE = /^(inline|attachment|attachment;filename=[^;\r\n"\\/]+\.mp3)$/;
function checkCount(name, value) {
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new RangeError(`recordings.list: \`${name}\` must be an integer between 1 and 100 (got ${String(value)})`);
  }
}
function toQuery(params) {
  if (!params) return void 0;
  const { count, page, before_id, after_id, query, dub_point, team, limit, offset } = params;
  if (offset !== void 0) {
    throw new Error(
      "recordings.list: `offset` is not supported. Dubber has no offset paging and silently ignores it; it pages with a `before_id` cursor (id of the last recording of the previous page). Use `before_id`, or `client.recordings.iterate(accountId)` to walk all recordings."
    );
  }
  if (limit !== void 0 && count !== void 0 && limit !== count) {
    throw new Error("recordings.list: pass either `count` or the deprecated `limit`, not both with different values");
  }
  const effectiveCount = count ?? limit;
  if (effectiveCount !== void 0) checkCount(count !== void 0 ? "count" : "limit", effectiveCount);
  if (page !== void 0 && (!Number.isInteger(page) || page < 0)) {
    throw new RangeError(`recordings.list: \`page\` must be a non-negative integer (got ${String(page)})`);
  }
  if (page !== void 0 && (before_id !== void 0 || after_id !== void 0)) {
    throw new Error("recordings.list: `page` cannot be combined with `before_id`/`after_id`");
  }
  if (dub_point !== void 0 && team !== void 0) {
    throw new Error("recordings.list: `dub_point` and `team` cannot be used together");
  }
  const out = {};
  if (effectiveCount !== void 0) out.count = effectiveCount;
  if (page !== void 0) out.page = page;
  if (before_id !== void 0) out.before_id = before_id;
  if (after_id !== void 0) out.after_id = after_id;
  if (query !== void 0) out.query = query;
  if (dub_point !== void 0) out.dub_point = dub_point;
  if (team !== void 0) out.team = team;
  return out;
}
var RecordingsResource = class {
  constructor(http) {
    this.http = http;
  }
  /**
   * List an account's recordings, newest first. Dubber returns 20 by default;
   * use `count` (max 100) and `before_id` to page, or {@link iterate} to walk all of them.
   */
  async list(accountId, params) {
    const body = await this.http.request(`/accounts/${encodeURIComponent(accountId)}/recordings`, {
      params: toQuery(params)
    });
    return unwrapList(body, "recordings", "data");
  }
  /**
   * Walk an account's recordings newest-first, yielding each one. Pages with
   * `count` (default 100) and `before_id` = id of the last recording of the
   * previous page, until a page is empty or shorter than `count`. Throws if a full page
   * does not advance the cursor (missing/empty last id, or same as the cursor). Dubber has
   * no date filter, so none is applied here; stop iterating when you have enough.
   */
  async *iterate(accountId, params = {}) {
    const { count = 100, before_id, query, dub_point, team } = params;
    let cursor = before_id;
    for (; ; ) {
      const page = await this.list(accountId, {
        count,
        before_id: cursor,
        query,
        dub_point,
        team
      });
      if (page.length === 0) return;
      const full = page.length >= count;
      let next;
      if (full) {
        const last = page[page.length - 1].id;
        next = last === void 0 || last === null ? "" : String(last);
        if (next === "" || next === cursor) {
          throw new Error(
            `recordings.iterate: received a full page of ${page.length} but its last recording id is ${next === "" ? "missing or empty" : `unchanged from the cursor (${next})`}, so the cursor did not advance and paging cannot continue safely`
          );
        }
      }
      for (const recording of page) yield recording;
      if (!full) return;
      cursor = next;
    }
  }
  /** Single-shot recording upload/creation. */
  async create(accountId, data) {
    return this.http.request(`/accounts/${encodeURIComponent(accountId)}/recordings`, {
      method: "POST",
      body: data
    });
  }
  /**
   * Fetch recording details. With `listener` the response also carries
   * `recording_url`, a short-lived pre-signed S3 URL (a secret: don't log it).
   */
  async get(recordingId, params) {
    const disposition = params?.content_disposition ?? params?.contentDisposition;
    if (disposition !== void 0 && !CONTENT_DISPOSITION_RE.test(disposition)) {
      throw new ValidationError(
        'content_disposition must be "inline", "attachment", or "attachment;filename=<name>.mp3"',
        0,
        void 0
      );
    }
    const query = { listener: params?.listener, content_disposition: disposition };
    return this.http.request(`/recordings/${encodeURIComponent(recordingId)}`, { params: query });
  }
  async getWaveform(recordingId) {
    return this.http.request(`/recordings/${encodeURIComponent(recordingId)}/waveform`);
  }
  /** Fetch the recorded audio itself as binary (content-type/filename from response headers). */
  async download(recordingId) {
    return this.http.request(`/recordings/${encodeURIComponent(recordingId)}`, {
      responseType: "binary",
      headers: { Accept: "audio/*, */*" }
    });
  }
  async delete(recordingId) {
    await this.http.request(`/recordings/${encodeURIComponent(recordingId)}`, { method: "DELETE" });
  }
  async updateMetadata(recordingId, metadata) {
    return this.http.request(`/recordings/${encodeURIComponent(recordingId)}/metadata`, {
      method: "PUT",
      body: metadata
    });
  }
  async addTags(recordingId, tags) {
    return this.http.request(`/recordings/${encodeURIComponent(recordingId)}/tags`, {
      method: "POST",
      body: { tags }
    });
  }
  async deleteTags(recordingId, tags) {
    return this.http.request(`/recordings/${encodeURIComponent(recordingId)}/tags`, {
      method: "DELETE",
      body: { tags }
    });
  }
  /** Multipart upload, step 1: initiate. Same endpoint as {@link create}; the account_id path distinguishes it. */
  async initiateMultipart(accountId, data) {
    return this.create(accountId, { ...data, multipart: true });
  }
  /** Multipart upload, step 2: get the target/part URL to PUT audio bytes to. */
  async getUploadTarget(recordingId) {
    return this.http.request(`/recordings/${encodeURIComponent(recordingId)}/upload`);
  }
  /** Multipart upload, step 3: mark the upload complete once all parts are sent. */
  async completeUpload(recordingId, data) {
    return this.http.request(`/recordings/${encodeURIComponent(recordingId)}/complete_upload`, {
      method: "PUT",
      body: data ?? {}
    });
  }
};

// src/resources/users.ts
var UsersResource = class {
  constructor(http) {
    this.http = http;
  }
  async list(accountId) {
    const body = await this.http.request(`/accounts/${encodeURIComponent(accountId)}/users`);
    return unwrapList(body, "users", "data");
  }
  async create(accountId, data) {
    return this.http.request(`/accounts/${encodeURIComponent(accountId)}/users`, {
      method: "POST",
      body: data
    });
  }
  async get(userId) {
    return this.http.request(`/users/${encodeURIComponent(userId)}`);
  }
  async update(userId, data) {
    return this.http.request(`/users/${encodeURIComponent(userId)}`, {
      method: "PUT",
      body: data
    });
  }
  async delete(userId) {
    await this.http.request(`/users/${encodeURIComponent(userId)}`, { method: "DELETE" });
  }
};

// src/client.ts
var DubberClient = class {
  groups;
  accounts;
  recordings;
  users;
  profile;
  notifications;
  dubPoints;
  auth;
  baseUrl;
  clientId;
  clientSecret;
  constructor(config) {
    for (const key of ["clientId", "clientSecret", "authId", "authToken"]) {
      const value = config[key];
      if (typeof value !== "string" || value.trim() === "") {
        throw new Error(`Dubber credential "${key}" is required and must be a non-empty string.`);
      }
    }
    const baseUrl = config.baseUrl ?? baseUrlForRegion(config.region ?? DEFAULT_REGION);
    this.baseUrl = baseUrl;
    this.clientId = config.clientId;
    this.clientSecret = config.clientSecret;
    const cache = config.tokenCache ?? defaultTokenCache;
    this.auth = new DubberTokenProvider({
      baseUrl,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      authId: config.authId,
      authToken: config.authToken,
      cache
    });
    const http = new HttpClient({
      baseUrl,
      auth: this.auth,
      ...config.maxRetries !== void 0 ? { maxRetries: config.maxRetries } : {}
    });
    this.groups = new GroupsResource(http);
    this.accounts = new AccountsResource(http);
    this.recordings = new RecordingsResource(http);
    this.users = new UsersResource(http);
    this.profile = new ProfileResource(http);
    this.notifications = new NotificationsResource(http);
    this.dubPoints = new DubPointsResource(http);
  }
  /** Mint (or read cached) a token; never throws. A successful mint does not prove any specific product access. */
  async testConnection() {
    try {
      await this.auth.getToken();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  /**
   * Revoke the current OAuth token (Dubber's documented `POST /revoke`).
   *
   * The interactive console lists this endpoint under "OAuth 2 Methods" with
   * no further parameter detail. This follows the standard OAuth 2.0 token
   * revocation shape (RFC 7009: the token plus client credentials as a
   * form-encoded POST body) rather than guessing at a Dubber-specific one —
   * verify against a live sandbox call before relying on it in production.
   */
  async revokeToken() {
    const token = await this.auth.getToken();
    const base = this.baseUrl.replace(/\/+$/, "");
    const response = await fetch(`${base}/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: token.accessToken,
        client_id: this.clientId,
        client_secret: this.clientSecret
      }).toString(),
      signal: AbortSignal.timeout(3e4)
    });
    if (!response.ok) {
      const rawText = await response.text();
      let body = rawText;
      try {
        body = JSON.parse(rawText);
      } catch {
      }
      throw parseDubberError(response.status, body, response.headers);
    }
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  API_HOST,
  AccountsResource,
  AuthenticationError,
  ConflictError,
  DEFAULT_REGION,
  DubPointsResource,
  DubberClient,
  DubberError,
  DubberTokenProvider,
  ForbiddenError,
  GroupsResource,
  HttpClient,
  NotFoundError,
  NotificationsResource,
  PaginationLimitError,
  ProfileResource,
  RateLimitError,
  RecordingsResource,
  ServerError,
  TOKEN_PATH,
  TokenCache,
  UsersResource,
  ValidationError,
  baseUrlForRegion,
  defaultTokenCache,
  parseDubberError,
  unwrapList
});
//# sourceMappingURL=index.cjs.map