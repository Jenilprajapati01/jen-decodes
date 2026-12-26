import hashlib
import json
from functools import lru_cache
from threading import Lock

from langchain_chroma import Chroma
from langchain_core.documents import Document
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_text_splitters import RecursiveCharacterTextSplitter
from pypdf import PdfReader

from config import BASE_DIR, DATA_DIR, DB_DIR

INDEX_VERSION = "minilm-v1-800-120"
MANIFEST = DB_DIR / "documents.json"
APP_GUIDE_PATH = BASE_DIR / "app_guide.json"
APP_GUIDE_NAME = "jen.decodes app guide"
_store_lock = Lock()


@lru_cache(maxsize=1)
def embeddings():
    import torch

    torch.set_num_threads(4)
    return HuggingFaceEmbeddings(
        model_name="sentence-transformers/all-MiniLM-L6-v2",
        model_kwargs={"device": "cpu"},
        encode_kwargs={"normalize_embeddings": True},
    )


def vector_store():
    with _store_lock:
        return _open_store()


@lru_cache(maxsize=1)
def _open_store():
    return Chroma(
        collection_name="pdf_documents",
        persist_directory=str(DB_DIR),
        embedding_function=embeddings(),
        collection_metadata={"hnsw:space": "cosine"},
    )


def read_index():
    if not MANIFEST.exists():
        return {}
    return json.loads(MANIFEST.read_text(encoding="utf-8"))


def extract_pages(path, document_id):
    pages = []
    failures = 0
    for number, page in enumerate(PdfReader(path).pages, start=1):
        try:
            content = (page.extract_text() or "").strip()
        except Exception as exc:
            failures += 1
            print(f"  Page {number} unreadable: {exc}", flush=True)
            continue
        if content:
            pages.append(Document(page_content=content, metadata={
                "filename": path.name, "page": number, "document_id": document_id,
            }))
    return pages, failures


def read_app_guide():
    return json.loads(APP_GUIDE_PATH.read_text(encoding="utf-8"))


def extract_guide(document_id):
    return [
        Document(
            page_content=f"{APP_GUIDE_NAME} - {section['title']}\n{section['body']}",
            metadata={
                "filename": APP_GUIDE_NAME, "section": section["title"],
                "document_id": document_id,
            },
        )
        for section in read_app_guide()
    ], 0


def ingest():
    if not DATA_DIR.is_dir():
        raise SystemExit(f"PDF directory not found: {DATA_DIR}")
    previous = read_index()
    by_digest = {entry["digest"]: entry for entry in previous.values() if "digest" in entry}
    index = {}
    store = vector_store()
    splitter = RecursiveCharacterTextSplitter(chunk_size=800, chunk_overlap=120)
    pdfs = sorted(path for path in DATA_DIR.iterdir() if path.is_file() and path.suffix.lower() == ".pdf")
    for path in [*pdfs, APP_GUIDE_PATH]:
        guide = path == APP_GUIDE_PATH
        name = APP_GUIDE_NAME if guide else path.name
        with path.open("rb") as file:
            digest = hashlib.file_digest(file, "sha256").hexdigest()
        document_id = hashlib.sha256(
            f"{INDEX_VERSION}:{path.name}:{digest}".encode()
        ).hexdigest()
        entry = previous.get(name, {})
        if entry.get("document_id") == document_id:
            entry = {**entry, "digest": digest}
            index[name] = entry
            by_digest[digest] = entry
            print(f"Unchanged: {name} ({entry['status']})", flush=True)
            continue
        cached = by_digest.get(digest)
        if cached:
            index[name] = {**cached, "filename": name}
            print(f"Reused: {name} (same contents as {cached['filename']})", flush=True)
            continue
        print(f"Reading {name}", flush=True)
        try:
            pages, failures = extract_guide(document_id) if guide else extract_pages(path, document_id)
        except Exception as exc:
            print(f"  Unreadable: {exc}", flush=True)
            pages, failures = [], 1
        chunks = splitter.split_documents(pages)
        existing_ids = set(store.get(
            where={"document_id": document_id}, include=[]
        )["ids"])
        for offset in range(0, len(chunks), 128):
            batch = [
                (f"{document_id}:{i}", chunks[i])
                for i in range(offset, min(offset + 128, len(chunks)))
                if f"{document_id}:{i}" not in existing_ids
            ]
            if batch:
                ids, documents = zip(*batch)
                store.add_documents(list(documents), ids=list(ids))
        status = "indexed" if chunks else ("unreadable" if failures else "no extractable text")
        index[name] = {
            "filename": name, "document_id": document_id, "digest": digest, "status": status,
            "pages": len(pages), "chunks": len(chunks), "unreadable_pages": failures,
        }
        by_digest[digest] = index[name]
        unit = "sections" if guide else "text pages"
        print(f"  {status}: {len(pages)} {unit}, {len(chunks)} chunks", flush=True)

    temp = MANIFEST.with_suffix(".tmp")
    temp.write_text(json.dumps(index, indent=2), encoding="utf-8")
    temp.replace(MANIFEST)
    active = {entry["document_id"] for entry in index.values()}
    stale_ids = []
    offset = 0
    while True:
        records = store.get(limit=1000, offset=offset, include=["metadatas"])
        if not records["ids"]:
            break
        stale_ids.extend(
            key for key, meta in zip(records["ids"], records["metadatas"])
            if meta["document_id"] not in active
        )
        offset += len(records["ids"])
    for offset in range(0, len(stale_ids), 1000):
        store.delete(ids=stale_ids[offset:offset + 1000])
    print(f"Removed {len(stale_ids)} stale chunks.", flush=True)


if __name__ == "__main__":
    ingest()
