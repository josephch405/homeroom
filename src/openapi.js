// OpenAPI 3.1.0 specification for HQ thin REST API (/api/v1/*).
// Ready to import into ChatGPT Custom GPT Actions, Gemini CLI tools, or iPhone Shortcuts.

import { PROJECT_SUMMARY_GUIDE, PROJECT_SUMMARY_LIMIT, SECONDARY_REPO_ROLES } from "./core/project_fields.js";
export function buildOpenApiSpec(base, opts = {}) {
  const origin = String(base || "https://hq.example.com").replace(/\/+$/, "");
  // Extra path items contributed by enabled portals (see src/portals/registry.js).
  const portalPaths = opts?.portalPaths && typeof opts.portalPaths === "object" ? opts.portalPaths : {};
  const envHosts = Array.isArray(opts?.envHosts) && opts.envHosts.length ? opts.envHosts : ["cloud", "other"];
  return {
    openapi: "3.1.0",
    info: {
      title: opts?.title || "HQ API",
      version: "1.0.0",
      description:
        "Private personal HQ hub for projects, scoped context/handoffs, standing rules, non-secret env manifests, " +
        "credential references (never raw secrets), cross-agent message bus, tasks/deadlines, and reversible audit log.",
    },
    servers: [{ url: origin }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "Per-client API token minted in HQ (/clients), scoped to hq:read, hq:write, and/or artifacts:publish.",
        },
      },
      schemas: {
        Error: {
          type: "object",
          properties: {
            error: { type: "string" },
            message: { type: "string" },
          },
          required: ["error"],
        },
      },
    },
    paths: {
      "/api/v1/brief": {
        get: {
          operationId: "getBrief",
          summary: "Compact cold-start briefing (standing rules, project index, open inbox, upcoming tasks)",
          parameters: [
            { name: "project", in: "query", schema: { type: "string" } },
            { name: "recipient", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 25 } },
          ],
          responses: { 200: { description: "Compact HQ briefing" }, 401: { description: "Unauthorized" } },
        },
      },
      "/api/v1/overworld": {
        get: {
          operationId: "getOverworldData",
          summary: "Live read-only sanitized projects + tasks dataset for spatial overworld dashboards (titles only, $ amounts stripped)",
          responses: { 200: { description: "Live overworld dataset" } },
        },
      },
      ...portalPaths,
      "/api/v1/artifacts": {
        get: {
          operationId: "listArtifacts",
          summary: "List published static HTML/JSON artifacts in the HQ Artifact Store",
          responses: {
            200: { description: "Artifact metadata list" },
            401: { description: "Unauthorized" },
          },
        },
      },
      "/api/v1/artifacts/{slug}": {
        get: {
          operationId: "getArtifactMeta",
          summary: "Get metadata for one published artifact",
          parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            200: { description: "Artifact metadata" },
            404: { description: "Not found" },
          },
        },
        put: {
          operationId: "publishArtifact",
          summary: "Publish or update a static HTML/JSON artifact (requires dedicated artifacts:publish scope)",
          parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    title: { type: "string" },
                    project_slug: { type: "string" },
                    description: { type: "string" },
                    html: { type: "string", description: "Self-contained UTF-8 HTML document (<= 1 MiB)" },
                    data: { type: "object", description: "Optional structured JSON sidecar (<= 256 KiB)" },
                    reason: { type: "string" },
                  },
                },
              },
            },
          },
          responses: {
            200: { description: "Artifact published and audited" },
            403: { description: "Token lacks artifacts:publish scope" },
            413: { description: "Payload exceeds artifact size limit" },
            422: { description: "Rejected secret or private-folder reference" },
          },
        },
      },
      "/api/v1/artifacts/{slug}/data": {
        get: {
          operationId: "getArtifactData",
          summary: "Read the structured JSON sidecar for a published artifact",
          parameters: [
            { name: "slug", in: "path", required: true, schema: { type: "string" } },
            { name: "include_history", in: "query", schema: { type: "boolean" } },
          ],
          responses: {
            200: { description: "Artifact JSON data" },
            404: { description: "Not found" },
          },
        },
      },
      "/api/v1/projects": {
        get: {
          operationId: "listProjects",
          summary: "List indexed projects",
          parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["active", "paused", "archived"] } }],
          responses: { 200: { description: "Project list" } },
        },
      },
      "/api/v1/projects/{slug}": {
        get: {
          operationId: "getProject",
          summary: "Get full project detail (context, env manifests, credential refs, tasks, recent messages)",
          parameters: [
            { name: "slug", in: "path", required: true, schema: { type: "string" } },
            { name: "include_archived", in: "query", schema: { type: "boolean" } },
          ],
          responses: { 200: { description: "Project detail" }, 404: { description: "Not found" } },
        },
        put: {
          operationId: "upsertProject",
          summary: "Create or update a project in the index",
          parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    summary: { type: "string", maxLength: PROJECT_SUMMARY_LIMIT, description: PROJECT_SUMMARY_GUIDE },
                    status: { type: "string", enum: ["active", "paused", "archived"] },
                    channel: { type: "string" },
                    repo_slug: { type: "string" },
                    link: {
                      type: "object", required: ["repo_slug"],
                      description: "Send alone to edit or unlink one secondary repository. Use top-level repo_slug to promote.",
                      properties: {
                        repo_slug: { type: "string" },
                        role: { type: "string", enum: SECONDARY_REPO_ROLES },
                        description: { type: "string" },
                        entrypoint: { type: "string" },
                        repo_default_branch: { type: "string" },
                        local_paths: { type: "object", additionalProperties: { type: "string" } },
                        last_known_sha: { type: "string" },
                        remove: { type: "boolean" },
                      },
                    },
                    repo_default_branch: { type: "string" },
                    local_paths: { type: "object", additionalProperties: { type: "string" } },
                    source_of_truth: { type: "string" },
                    last_known_sha: { type: "string" },
                    owner_client: { type: "string" },
                    reason: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Project saved" } },
        },
      },
      "/api/v1/context": {
        post: {
          operationId: "saveContext",
          summary: "Create or supersede a scoped context item or handoff",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["kind", "title", "body"],
                  properties: {
                    project_slug: { type: "string" },
                    kind: { type: "string", enum: ["decision", "handoff", "fact", "pointer", "backlog"] },
                    title: { type: "string" },
                    compact_summary: { type: "string" },
                    body: { type: "string" },
                    source: { type: "string" },
                    repo_slug: { type: "string", description: "Linked repository for this revision" },
                    revision_sha: { type: "string" },
                    fresh_until: { type: "string" },
                    supersedes_id: { type: "string" },
                    tags: { type: "array", items: { type: "string" } },
                    reason: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "Context saved" } },
        },
      },
      "/api/v1/context/{id}": {
        patch: {
          operationId: "updateContext",
          summary: "Update or archive an existing context item",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object" } } },
          },
          responses: { 200: { description: "Context updated" } },
        },
      },
      "/api/v1/rules": {
        get: {
          operationId: "listRules",
          summary: "List unified standing rules & preferences (filtered view over memories)",
          parameters: [
            { name: "lifecycle", in: "query", schema: { type: "string", enum: ["proposed", "active", "rejected", "superseded", "archived", "all"] } },
            { name: "scope", in: "query", schema: { type: "string", description: "global | project:<slug> | client:<name> | channel:<name>" } },
            { name: "enforcement", in: "query", schema: { type: "string", enum: ["hard_guardrail", "soft_preference", "informational", "all"] } },
            { name: "include_expired", in: "query", schema: { type: "boolean" } },
          ],
          responses: { 200: { description: "Rules list" } },
        },
        post: {
          operationId: "proposeRule",
          summary: "Propose a standing rule or edit into unified memories (enters 'proposed' until approved in /rules)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["slug", "title", "body"],
                  properties: {
                    slug: { type: "string" },
                    path: { type: "string" },
                    scope: { type: "string" },
                    category: { type: "string", enum: ["rule", "preference", "comms", "safety", "device"] },
                    enforcement: { type: "string", enum: ["hard_guardrail", "soft_preference", "informational"] },
                    title: { type: "string" },
                    body: { type: "string" },
                    overridable: { type: "boolean" },
                    priority: { type: "integer" },
                    expires_at: { type: "string" },
                    reason: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "Rule proposal saved" } },
        },
      },
      "/api/v1/projects/{slug}/env": {
        get: {
          operationId: "getProjectEnvAndCreds",
          summary: "Get non-secret environment manifests and credential references for a project",
          parameters: [
            { name: "slug", in: "path", required: true, schema: { type: "string" } },
            { name: "host", in: "query", schema: { type: "string", enum: envHosts } },
          ],
          responses: { 200: { description: "Environment manifests and credential references" } },
        },
      },
      "/api/v1/projects/{slug}/env/{host}": {
        put: {
          operationId: "upsertEnvManifest",
          summary: "Create or update a non-secret environment manifest for project + host",
          parameters: [
            { name: "slug", in: "path", required: true, schema: { type: "string" } },
            { name: "host", in: "path", required: true, schema: { type: "string", enum: envHosts } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    working_dir: { type: "string" },
                    runtimes: { type: "object", additionalProperties: { type: "string" } },
                    setup_commands: { type: "array", items: { type: "string" } },
                    env_vars: { type: "object" },
                    notes: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Manifest saved" } },
        },
      },
      "/api/v1/creds": {
        get: {
          operationId: "listCredentialRefs",
          summary: "List credential references (NEVER raw secrets)",
          parameters: [{ name: "project", in: "query", schema: { type: "string" } }],
          responses: { 200: { description: "Credential references" } },
        },
        post: {
          operationId: "upsertCredentialRef",
          summary: "Create or update a credential reference (rejects raw secrets)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["name", "provider", "ref_pointer"],
                  properties: {
                    name: { type: "string" },
                    project_slug: { type: "string" },
                    provider: { type: "string", enum: ["local_file", "os_keychain", "github_secret", "cf_secret", "1password", "other"] },
                    ref_pointer: { type: "string" },
                    purpose: { type: "string" },
                    allowed_scopes: { type: "array", items: { type: "string" } },
                    lifecycle: { type: "string", enum: ["active", "revoked", "archived"] },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Credential reference saved" } },
        },
      },
      "/api/v1/messages": {
        get: {
          operationId: "listMessages",
          summary: "List messages on the cross-agent bus",
          parameters: [
            { name: "recipient", in: "query", schema: { type: "string" } },
            { name: "state", in: "query", schema: { type: "string", enum: ["open", "acked", "resolved", "active", "all"] } },
            { name: "project", in: "query", schema: { type: "string" } },
            { name: "kind", in: "query", schema: { type: "string", enum: ["ask", "reply", "info", "handoff"] } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
          ],
          responses: { 200: { description: "Message list" } },
        },
        post: {
          operationId: "postMessage",
          summary: "Post an ask, reply, info note, or handoff to the bus",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["kind", "subject", "body"],
                  properties: {
                    kind: { type: "string", enum: ["ask", "reply", "info", "handoff"] },
                    re_id: { type: "string" },
                    reply_status: { type: "string", enum: ["done", "blocked", "question"] },
                    project_slug: { type: "string" },
                    recipient: { type: "string" },
                    priority: { type: "string", enum: ["normal", "urgent"] },
                    subject: { type: "string" },
                    body: { type: "string" },
                    done_when: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "Message posted" } },
        },
      },
      "/api/v1/messages/{id}/ack": {
        post: {
          operationId: "ackMessage",
          summary: "Acknowledge or resolve a message",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    state: { type: "string", enum: ["acked", "resolved"] },
                    note: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Message updated" } },
        },
      },
      "/api/v1/tasks": {
        get: {
          operationId: "listTasks",
          summary: "List tasks and deadlines",
          parameters: [
            { name: "status", in: "query", schema: { type: "string", enum: ["backlog", "open", "waiting", "done", "cancelled", "active", "all"] } },
            { name: "project", in: "query", schema: { type: "string" } },
            { name: "owner", in: "query", schema: { type: "string" } },
            { name: "waiting_on", in: "query", schema: { type: "string" } },
            { name: "due_before", in: "query", schema: { type: "string" } },
            { name: "include_snoozed", in: "query", schema: { type: "boolean" } },
          ],
          responses: { 200: { description: "Tasks list" } },
        },
        post: {
          operationId: "createTask",
          summary: "Create a task or deadline",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["title"],
                  properties: {
                    project_slug: { type: "string" },
                    title: { type: "string" },
                    details: { type: "string" },
                    due_at: { type: "string" },
                    timezone: { type: "string" },
                    owner: { type: "string" },
                    priority: { type: "string", enum: ["low", "normal", "high"] },
                    status: { type: "string", enum: ["backlog", "open", "waiting", "done", "cancelled"] },
                    parent_id: { type: "string", description: "Task this is a subtask of (one level only)" },
                    recurrence_note: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "Task created" } },
        },
      },
      "/api/v1/tasks/{id}": {
        patch: {
          operationId: "updateTask",
          summary: "Update a task or deadline",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } },
          responses: { 200: { description: "Task updated" } },
        },
      },
      "/api/v1/search": {
        get: {
          operationId: "searchHq",
          summary: "Search across HQ entities",
          parameters: [
            { name: "q", in: "query", required: true, schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50 } },
          ],
          responses: { 200: { description: "Search results" } },
        },
      },
      "/api/v1/audit": {
        get: {
          operationId: "listAudit",
          summary: "List recent actor-tagged audit log entries",
          parameters: [
            { name: "entity_type", in: "query", schema: { type: "string" } },
            { name: "entity_id", in: "query", schema: { type: "string" } },
            { name: "actor", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
          ],
          responses: { 200: { description: "Audit log entries" } },
        },
      },
      "/api/v1/audit/{id}/revert": {
        post: {
          operationId: "revertAudit",
          summary: "Revert a prior audit log mutation back to its before snapshot",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            content: { "application/json": { schema: { type: "object", properties: { reason: { type: "string" } } } } },
          },
          responses: { 200: { description: "Reverted" } },
        },
      },
      "/api/v1/memories": {
        get: {
          operationId: "recallMemories",
          summary: "Search and recall hierarchical personal memories & unified rules (path_prefix + FTS5 + CJK + governance filters + cross-links)",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "path_prefix", in: "query", schema: { type: "string" } },
            { name: "category", in: "query", schema: { type: "string", enum: ["preference", "rule", "person", "fact", "routine", "goal", "event", "all"] } },
            { name: "salience", in: "query", schema: { type: "string", enum: ["pinned", "normal", "low", "all"] } },
            { name: "scope", in: "query", schema: { type: "string" } },
            { name: "enforcement", in: "query", schema: { type: "string", enum: ["hard_guardrail", "soft_preference", "informational", "all"] } },
            { name: "approval_status", in: "query", schema: { type: "string", enum: ["approved", "proposed", "rejected", "all"] } },
            { name: "include_proposed", in: "query", schema: { type: "boolean" } },
            { name: "include_links", in: "query", schema: { type: "boolean" } },
            { name: "include_expired", in: "query", schema: { type: "boolean" } },
            { name: "include_archived", in: "query", schema: { type: "boolean" } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
          ],
          responses: { 200: { description: "Memory list" } },
        },
        post: {
          operationId: "remember",
          summary: "Save or update a hierarchical personal memory (agent writes to rule/hard_guardrail enter approval_status='proposed')",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["content"],
                  properties: {
                    id: { type: "string" },
                    path: { type: "string" },
                    key: { type: "string" },
                    category: { type: "string", enum: ["preference", "rule", "person", "fact", "routine", "goal", "event"] },
                    title: { type: "string" },
                    content: { type: "string" },
                    salience: { type: "string", enum: ["pinned", "normal", "low"] },
                    enforcement: { type: "string", enum: ["hard_guardrail", "soft_preference", "informational"] },
                    priority: { type: "integer" },
                    scope: { type: "string" },
                    overridable: { type: "boolean" },
                    tags: { type: "array", items: { type: "string" } },
                    links: { type: "array", items: {} },
                    expires_at: { type: "string" },
                    supersedes_id: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "Memory saved" } },
        },
      },
      "/api/v1/memories/tree": {
        get: {
          operationId: "getMemoryTree",
          summary: "Browse the hierarchical memory folder tree with counts and leaf summaries",
          parameters: [
            { name: "path_prefix", in: "query", schema: { type: "string" } },
            { name: "include_expired", in: "query", schema: { type: "boolean" } },
            { name: "include_context", in: "query", schema: { type: "boolean" }, description: "Also list project context under projects/ and context/" },
          ],
          responses: { 200: { description: "Hierarchical memory tree" } },
        },
      },
      "/api/v1/memories/links": {
        post: {
          operationId: "linkMemories",
          summary: "Create or remove a typed cross-link between two memories",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["from", "to"],
                  properties: {
                    from: { type: "string" },
                    to: { type: "string" },
                    relation: { type: "string", enum: ["related", "parent_of", "part_of", "depends_on", "contradicts", "see_also"] },
                    unlink: { type: "boolean" },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Link updated" } },
        },
      },
      "/api/v1/memories/{id}/forget": {
        post: {
          operationId: "forgetMemory",
          summary: "Archive a memory by id, path, or key (reversible via audit log)",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            content: { "application/json": { schema: { type: "object", properties: { reason: { type: "string" } } } } },
          },
          responses: { 200: { description: "Memory archived" } },
        },
      },
      "/api/v1/claims": {
        get: {
          operationId: "listClaims",
          summary: "List active or historical multi-agent work claims/leases",
          parameters: [
            { name: "status", in: "query", schema: { type: "string", enum: ["active", "completed", "released", "expired", "all"] } },
            { name: "project", in: "query", schema: { type: "string" } },
            { name: "owner", in: "query", schema: { type: "string" } },
            { name: "target_type", in: "query", schema: { type: "string", enum: ["task", "context", "artifact", "project", "custom"] } },
          ],
          responses: { 200: { description: "Claims list" } },
        },
        post: {
          operationId: "claimWork",
          summary: "Claim or renew a work lease on a task, context item, artifact, or project (409 on conflict unless force=true)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["target_type", "target_id"],
                  properties: {
                    target_type: { type: "string", enum: ["task", "context", "artifact", "project", "custom"] },
                    target_id: { type: "string" },
                    project_slug: { type: "string" },
                    title: { type: "string" },
                    note: { type: "string" },
                    ttl_minutes: { type: "integer", minimum: 5, maximum: 1440 },
                    force: { type: "boolean" },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "Work claim created or renewed" }, 409: { description: "Already claimed by another agent" } },
        },
      },
      "/api/v1/claims/{id}/release": {
        post: {
          operationId: "releaseClaim",
          summary: "Complete or release an active work claim",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", enum: ["completed", "released"] },
                    note: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Claim released" } },
        },
      },
      "/api/v1/tickets/upload": {
        post: {
          operationId: "createUploadTicket",
          summary: "Mint a short-lived single-use PUT upload URL (zero LLM token burn for large HTML/binaries)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    target_kind: { type: "string", enum: ["artifact", "file"] },
                    slug: { type: "string" },
                    key: { type: "string" },
                    content_type: { type: "string" },
                    max_bytes: { type: "integer" },
                    ttl_seconds: { type: "integer", minimum: 30, maximum: 900 },
                    title: { type: "string" },
                    description: { type: "string" },
                    project_slug: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "Single-use upload ticket minted" } },
        },
      },
      "/api/v1/tickets/download": {
        post: {
          operationId: "createDownloadTicket",
          summary: "Mint a short-lived single-use GET download URL for an artifact or R2 file",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    target_kind: { type: "string", enum: ["artifact", "file"] },
                    slug: { type: "string" },
                    part: { type: "string", enum: ["html", "data"] },
                    key: { type: "string" },
                    ttl_seconds: { type: "integer", minimum: 30, maximum: 900 },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "Single-use download ticket minted" } },
        },
      },
      "/api/v1/files": {
        get: {
          operationId: "listFiles",
          summary: "List private R2 files indexed in HQ D1 (artifacts:publish-only tokens are scoped to artifacts/)",
          parameters: [
            { name: "project", in: "query", schema: { type: "string" } },
            { name: "prefix", in: "query", schema: { type: "string", description: "Key prefix filter, e.g. 'artifacts/my-app/'" } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
          ],
          responses: { 200: { description: "File metadata list" } },
        },
      },
      "/api/v1/loops": {
        get: {
          operationId: "listLoops",
          summary: "List registered recurring loops (loops.v1) with live health (JSON or ?format=yaml)",
          parameters: [
            { name: "project", in: "query", schema: { type: "string" } },
            { name: "status", in: "query", schema: { type: "string", enum: ["active", "paused", "retired", "attention", "all"] } },
            { name: "stale_only", in: "query", schema: { type: "boolean" } },
            { name: "include_runs", in: "query", schema: { type: "boolean" } },
            { name: "format", in: "query", schema: { type: "string", enum: ["json", "yaml"] } },
          ],
          responses: { 200: { description: "Loops list (JSON or check.py-compatible YAML)" } },
        },
        post: {
          operationId: "upsertLoop",
          summary: "Register or update a recurring loop in the loops.v1 format",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object", required: ["id"] } } },
          },
          responses: { 201: { description: "Loop saved and audited" } },
        },
      },
      "/api/v1/loops/{id}": {
        get: {
          operationId: "getLoop",
          summary: "Get one loop with recent runs (or ?format=yaml)",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "runs_limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50 } },
            { name: "format", in: "query", schema: { type: "string", enum: ["json", "yaml"] } },
          ],
          responses: { 200: { description: "Loop detail + runs" }, 404: { description: "Not found" } },
        },
        put: {
          operationId: "putLoop",
          summary: "Create or update a loop by id",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object" } } },
          },
          responses: { 200: { description: "Loop saved and audited" } },
        },
      },
      "/api/v1/loops/{id}/runs": {
        post: {
          operationId: "recordLoopRun",
          summary: "Record a LoopRun heartbeat (designed for GitHub Actions & Cloudflare crons via Bearer token)",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["result"],
                  properties: {
                    result: { type: "string", enum: ["OK", "NOOP", "FAILED", "SKIPPED"] },
                    summary: { type: "string" },
                    outputs: { type: "array", items: { type: "string" } },
                    run_ref: { type: "string" },
                    started_at: { type: "string" },
                    finished_at: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "LoopRun recorded and health rollups updated" } },
        },
      },
      "/api/v1/loops/{id}/retire": {
        post: {
          operationId: "retireLoop",
          summary: "Pause, retire, or resume a registered loop",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", enum: ["RETIRED", "PAUSED", "ACTIVE"] },
                    reason: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Loop status updated and audited" } },
        },
      },
      "/api/v1/quick": {
        post: {
          operationId: "quickCapture",
          summary: "iPhone Shortcut-friendly quick capture (forgiving JSON -> message, task, or memory)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    type: { type: "string", enum: ["message", "task", "note", "memory"] },
                    text: { type: "string" },
                    title: { type: "string" },
                    project: { type: "string" },
                    recipient: { type: "string" },
                    due: { type: "string" },
                    priority: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "Captured" } },
        },
      },
    },
  };
}
