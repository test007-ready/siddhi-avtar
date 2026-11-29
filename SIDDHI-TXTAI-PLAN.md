> **ARCHIVE NOTE (18 Nov 2026):** RAG / knowledge-graph / agent-memory was deleted by owner order. Every `prana_*` table, the `/api/rag/*` routes (now **410 Gone**), and the `rag_search` / `graph_rag` / `remember` tools are gone. Any RAG reference below is historical, not current truth. Current truth: `AGENTS.md` → **RAG is DELETED**.

# SIDDHI — txtai Multi-Managed RAG Integration Plan

## Goal
Integrate txtai as the high-ended, multi-managed RAG backend for SIDDHI, replacing/enhancing the current pgvector + fastembed approach with:
- Multiple named RAG indexes (one per employee, domain, or knowledge base)
- Hybrid search (semantic + keyword + graph links)
- LLM orchestration with citations
- Citations and references for trust
- REST API for indexing/search/manage
- Full CRUD from the frontend
- Tap Law: nothing published without owner tap

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│  SIDDHI App (browser)                                        │
│  ┌──────────────────────────────────────────────────────┐   │
│  │  scr-rag · RAG Manager Console                       │   │
│  │  - List/create/delete RAG indexes                    │   │
│  │  - Upload docs, ingest URLs, add notes               │   │
│  │  - Search with hybrid (semantic + keyword)            │   │
│  │  - View citations, references, graph links            │   │
│  │  - Assign index to employee/domain                   │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────────┐
│  SIDDHI API (Node.js, port 3012)                            │
│  /api/rag/* routes:                                         │
│    POST /api/rag/indexes          — create index             │
│    GET  /api/rag/indexes          — list indexes            │
│    DELETE /api/rag/indexes/:name  — delete index            │
│    POST /api/rag/indexes/:name/ingest — ingest content      │
│    GET  /api/rag/search           — search across indexes   │
│    POST /api/rag/ask              — RAG question answering  │
│    GET  /api/rag/citations        — get citations           │
│  Bridge to txtai service via HTTP                           │
└─────────────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────────┐
│  txtai Service (Python, port 8082)                          │
│  - Multiple embeddings indexes (one per domain)              │
│  - Hybrid search (dense + sparse + graph)                   │
│  - RAG pipeline with citations                              │
│  - Document text extraction (PDF, DOCX, XLSX, web)           │
│  - LLM orchestration (uses OmniRoute)                       │
│  - SQLite storage for metadata + vectors                     │
└─────────────────────────────────────────────────────────────┘
```

## Phase 1 — txtai Service Setup (Python microservice)

### 1.1 Install txtai in venv
- Location: /opt/txtai-venv (already creating)
- Install: txtai[all] for full features
- Verify: python -c "import txtai; print(txtai.__version__)"

### 1.2 Create txtai service
- File: /opt/siddhi-ai/txtai-service/server.py
- Port: 8082
- Features:
  - Multi-index manager (create, list, delete, search, ingest)
  - SQLite storage per index
  - Hybrid search (dense + sparse)
  - Document extraction (PDF, DOCX, XLSX, web)
  - RAG pipeline with citations
  - LLM integration via OmniRoute

### 1.3 Service endpoints
- GET /health → { ok, indexes: [...], memory_mb }
- GET /indexes → list all indexes with metadata
- POST /indexes { name, model, description } → create index
- DELETE /indexes/{name} → delete index
- POST /indexes/{name}/ingest { content, metadata } → ingest content
- POST /indexes/{name}/search { query, limit, hybrid } → search
- POST /indexes/{name}/ask { question, context_limit } → RAG answer with citations
- POST /indexes/{name}/ingest-file { file_base64, filename } → ingest document
- POST /indexes/{name}/ingest-url { url } → ingest web page
- GET /indexes/{name}/graph → graph links between nodes

### 1.4 Docker integration
- Add to docker-compose.yml as siddhi-txtai service
- Or run as systemd service on host (like siddhi-embed)
- RAM: ~200-400MB for embeddings + LLM (if local), or ~100MB if using API

## Phase 2 — Node.js Bridge (siddhi-api)

### 2.1 Create bridge module
- File: api/lib/txtai.js (or add to server.js)
- Functions:
  - txtai.status() → health check
  - txtai.indexes() → list indexes
  - txtai.createIndex(name, model, description) → create
  - txtai.deleteIndex(name) → delete
  - txtai.ingest(name, content, metadata) → ingest
  - txtai.search(name, query, limit, hybrid) → search
  - txtai.ask(name, question, contextLimit) → RAG answer + citations
  - txtai.ingestFile(name, base64, filename) → ingest document
  - txtai.ingestUrl(name, url) → ingest web page

### 2.2 Add routes to server.js
- GET /api/rag/status → txtai health
- GET /api/rag/indexes → list indexes
- POST /api/rag/indexes → create index (Tap Law: staged)
- DELETE /api/rag/indexes/:name → delete index (Tap Law: confirm)
- POST /api/rag/indexes/:name/ingest → ingest content
- POST /api/rag/indexes/:name/ingest-file → ingest document
- POST /api/rag/indexes/:name/ingest-url → ingest web page
- POST /api/rag/search → search across indexes
- POST /api/rag/ask → RAG question answering with citations
- GET /api/rag/indexes/:name/graph → graph links

### 2.3 Wire into agent loop
- In agent.js handlePost, add RAG context from txtai indexes
- Per-employee RAG: each employee gets their own index
- RAG hits are added to the system prompt context
- Citations are included in the response

## Phase 3 — Frontend (RAG Manager Console)

### 3.1 Add RAG screen
- Screen: scr-rag (in sidebar, after Skills)
- Features:
  - List all RAG indexes with status, size, last updated
  - Create new index (name, model, description)
  - Delete index (Tap Law: confirm modal)
  - Ingest content (text, file upload, URL)
  - Search across indexes (hybrid toggle)
  - View citations and references
  - Assign index to employee/domain
  - Graph view of knowledge links

### 3.2 High-ended UI
- Premium glass cards for each index
- Real-time search with streaming results
- Citation badges with source links
- Graph visualization of knowledge links
- Drag-and-drop file upload
- URL ingestion with preview

## Phase 4 — Multi-Managed RAGs

### 4.1 Index types
- Employee index: one per employee (their knowledge base)
- Domain index: one per domain (marketing, finance, etc.)
- Global index: shared knowledge across all employees
- Project index: one per project/assignment

### 4.2 Index management
- Create, delete, rename, merge indexes
- Move content between indexes
- Clone index
- Export/import index

### 4.3 Access control
- Per-employee access to specific indexes
- Read-only vs read-write
- Tap Law for mutations

## Phase 5 — Testing & Verification

### 5.1 Unit tests
- txtai service health
- Index CRUD operations
- Search accuracy
- RAG answer quality
- Citations correctness

### 5.2 Integration tests
- Full pipeline: ingest → search → ask → citation
- Multi-index search
- Employee-specific RAG
- File ingestion (PDF, DOCX, XLSX)
- URL ingestion

### 5.3 Live tests
- Create index → ingest content → search → verify results
- Ask question → verify answer + citation
- Delete index → verify cleanup
- Multi-index search → verify cross-index results

## RAM Budget
- txtai service: ~200-400MB (with all-MiniLM-L6-v2 embeddings)
- Embeddings model: ~50MB
- LLM: uses OmniRoute (no local LLM needed)
- Total added: ~250-450MB
- Current available: ~919MB
- After txtai: ~470-670MB (still above 1.1GB floor? No, but close)
- Consider: use a smaller embedding model or run txtai on-demand

## Implementation Order
1. Wait for txtai installation to complete
2. Create txtai Python service
3. Create Node.js bridge
4. Add routes to server.js
5. Add frontend RAG console
6. Wire into agent loop
7. Test everything
8. Deploy

## Dependencies
- Python 3.10+ (available: 3.11.2)
- txtai (installing in background)
- OmniRoute for LLM (already running)
- fastembed (existing, can be replaced or kept as fallback)
- Postgres pgvector (existing, can be used as txtai storage backend)

## Tap Law Compliance
- Index creation: staged (owner approves)
- Index deletion: confirm modal + owner tap
- Content ingestion: staged (owner approves)
- Search: read-only, no tap needed
- RAG ask: read-only, no tap needed
- Everything logged in sidhi_heal_log / siddhi_staged_ops
