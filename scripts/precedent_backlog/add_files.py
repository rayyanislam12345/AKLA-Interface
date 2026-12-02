#!/usr/bin/env python3
"""Add a handful of named files to the precedent library under one document
type, without the scan/classify round trip ingest.py does for a whole folder.

    python3 add_files.py --type "Concession Agreement" "/path/a.docx" "/path/b.pdf"

For each file: upload it to the precedent-library bucket, extract its text
here (the way ingest.py falls back when process-document hits the platform
ceiling; these one-off adds are usually the long agreements that do), send
the text to ingest-documents, and record the file in manifest.json so the
backlog's book-keeping stays complete.

Long documents go in parts. ingest-documents inserts every chunk at once,
and a 300-page agreement (120+ chunks, each insert running the clause-bank
trigger) hits the database's statement timeout and leaves a broken partial.
So the text is sent in slices of about 30 chunks, and the chunk numbers are
then rewritten so the whole document reads in one sequence, as read_precedent
expects (its chunk_index / chunk_total).
"""
from __future__ import annotations

import argparse
import os
import re
import sys
import time
from datetime import datetime, timezone

import requests
from dotenv import load_dotenv

import ingest
from supabase_io import SupabaseClient

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(SCRIPT_DIR, ".env"))

# ingest-documents splits on whitespace into 1000-word chunks with a
# 200-word overlap. Parts are cut so each one makes about this many chunks.
CHUNK_WORDS, OVERLAP_WORDS = 1000, 200
CHUNKS_PER_PART = 30


def parts_of(text: str):
    """Slices of the text, each about CHUNKS_PER_PART chunks long, overlapping
    by one chunk's overlap so nothing is lost at the joins."""
    words = re.split(r"\s+", text.strip())
    stride = CHUNK_WORDS - OVERLAP_WORDS
    part_words = CHUNKS_PER_PART * stride
    if len(words) <= part_words + OVERLAP_WORDS:
        yield text
        return
    for start in range(0, len(words), part_words):
        yield " ".join(words[start : start + part_words + OVERLAP_WORDS])


def renumber(sb: SupabaseClient, storage_path: str):
    """Rewrite chunk_index/chunk_total across the parts so they run 0..n-1."""
    resp = requests.get(
        f"{sb.rest_url}/documents",
        headers=sb.headers,
        params={"select": "id,metadata", "is_precedent": "eq.true", "metadata->>storage_path": f"eq.{storage_path}"},
        timeout=60,
    )
    resp.raise_for_status()
    rows = sorted(resp.json(), key=lambda r: (int(r["metadata"].get("ingest_part", 0)), int(r["metadata"].get("chunk_index", 0))))
    for i, row in enumerate(rows):
        meta = {k: v for k, v in row["metadata"].items() if k != "ingest_part"}
        meta["chunk_index"], meta["chunk_total"] = i, len(rows)
        r = requests.patch(
            f"{sb.rest_url}/documents",
            headers={**sb.headers, "Content-Type": "application/json"},
            params={"id": f"eq.{row['id']}"},
            json={"metadata": meta},
            timeout=60,
        )
        r.raise_for_status()
    return len(rows)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--type", required=True, help="Existing document type name, exactly as the Hub lists it")
    parser.add_argument("paths", nargs="+")
    args = parser.parse_args()

    sb = SupabaseClient(
        url=os.environ["SUPABASE_URL"],
        service_role_key=os.environ["SUPABASE_SERVICE_ROLE_KEY"],
        session_email=os.environ.get("SUPABASE_SESSION_EMAIL"),
        session_password=os.environ.get("SUPABASE_SESSION_PASSWORD"),
    )
    types = {t["name"].lower(): t for t in sb.list_document_types()}
    if args.type.lower() not in types:
        sys.exit(f"No document type named {args.type!r}. Known: {', '.join(sorted(t['name'] for t in types.values()))}")
    document_type_id = types[args.type.lower()]["id"]

    manifest = ingest.load_manifest()
    for i, path in enumerate(args.paths, 1):
        path = os.path.abspath(path)
        filename = os.path.basename(path)
        ext = filename.rsplit(".", 1)[-1].lower()
        key = ingest.manifest_key(path, os.path.getmtime(path))
        row = {"path": path, "filename": filename, "document_type_id": document_type_id, "added_by": "add_files.py"}
        try:
            print(f"[{i}/{len(args.paths)}] {filename}")
            text = ingest.extract_full_text(path, ext)
            if not text.strip():
                raise RuntimeError("no text could be extracted locally")
            print(f"  extracted {len(text):,} chars")
            with open(path, "rb") as f:
                data = f.read()
            storage_path = sb.upload_precedent_file(document_type_id, filename, data)
            row["storage_path"] = storage_path
            print(f"  uploaded to {storage_path}")
            metadata = {
                "filename": filename,
                "file_type": ext,
                "file_size": len(data),
                "upload_date": datetime.now(timezone.utc).isoformat(),
                "storage_path": storage_path,
                "storage_bucket": "precedent-library",
                "original_format": ext,
                "extracted_locally": True,
            }
            parts = list(parts_of(text))
            for p, part in enumerate(parts):
                result = sb.ingest_document_text(
                    part,
                    document_type_id=document_type_id,
                    is_precedent=True,
                    metadata={**metadata, "ingest_part": p} if len(parts) > 1 else metadata,
                )
                print(f"  part {p + 1}/{len(parts)}: {result.get('message', result)}")
                if p + 1 < len(parts):
                    time.sleep(ingest.INGEST_THROTTLE_SECONDS)
            if len(parts) > 1:
                print(f"  renumbered {renumber(sb, storage_path)} chunks into one sequence")
            row["outcome"] = "ingested"
        except Exception as err:
            row["outcome"] = "failed"
            row["error"] = str(err)
            print(f"  FAILED: {err}", file=sys.stderr)
        manifest[key] = row
        ingest.save_manifest(manifest)
        if i < len(args.paths):
            print(f"  (pacing under Voyage's free-tier rate limit — waiting {ingest.INGEST_THROTTLE_SECONDS}s)")
            time.sleep(ingest.INGEST_THROTTLE_SECONDS)


if __name__ == "__main__":
    main()
