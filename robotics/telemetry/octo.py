"""Authenticated writes to the configured Pollen workspace only. Never read from the driver."""
from __future__ import annotations

import json
import os
import stat
import subprocess
from pathlib import Path
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Octo:
    """Local workspace configuration is outside the source tree. No account-wide fallback."""

    def __init__(self, workspace: str, key_path: Path, vault_item: str = ""):
        self.workspace = str(UUID(workspace))
        self.key_path = key_path
        self.vault_item = vault_item
        self.url = f"https://octodb.design-bakery.com/api/workspaces/{self.workspace}/query"

    @classmethod
    def configured(cls):
        directory = Path.home() / ".config" / "octo"
        workspace = os.getenv("POLLEN_OCTO_WORKSPACE")
        path = directory / "pollen-workspace"
        if not workspace and path.exists():
            workspace = path.read_text().strip()
        if not workspace:
            return None
        return cls(workspace, directory / "pollen-analytics.key", os.getenv("POLLEN_VAULT_ITEM", ""))

    def query(self, sql: str, params=()):
        data = json.dumps({"sql": sql, "params": params}, allow_nan=False).encode()
        if self.vault_item:
            result = subprocess.run(
                [str(Path.home() / ".local/bin/octo-vault"), "proxy", self.vault_item, "POST",
                 self.url, "--data-file", "/dev/stdin"],
                input=data, capture_output=True, timeout=25, check=True,
            )
            response = json.loads(result.stdout)
        else:
            if self.key_path.is_symlink() or stat.S_IMODE(self.key_path.stat().st_mode) & 0o077:
                raise PermissionError("Private workspace key file required")
            token = self.key_path.read_text().strip()
            if not token.startswith("octo_live_ws_"):
                raise ValueError("Expected a workspace key")
            request = Request(self.url, data=data, headers={
                "Authorization": f"Bearer {token}", "Content-Type": "application/json",
                "User-Agent": "Pollen-telemetry/1.0",
            })
            with build_opener(NoRedirect).open(request, timeout=15) as result:
                response = json.load(result)
        if "rows" not in response or "error" in response:
            raise RuntimeError("Workspace rejected the statement")
        return response["rows"]

    def setup(self):
        for sql in Path(__file__).with_name("schema.sql").read_text().split(";"):
            if sql.strip():
                self.query(sql)

    def insert(self, records):
        # A replay after a lost HTTP acknowledgement must not create duplicate events.
        # Serialize writers before taking identity values for the append export watermark.
        self.query("""
            WITH writer AS MATERIALIZED (
              SELECT pg_advisory_xact_lock(1803772715)
            ), batch AS (
              SELECT r.* FROM writer, jsonb_populate_recordset(NULL::public.pollen_events, $1::jsonb) AS r
            )
            INSERT INTO public.pollen_events
              (run_id,seed,kind,truck,sim_ns,seq,source,recorded_at,target_ns,front_m,rear_m,
               speed_mps,requested_mps,command_mps,steering_rad,brake,guard,phase,h_jepa_m,dots2_m,detail)
            SELECT run_id,seed,kind,truck,sim_ns,seq,source,recorded_at,target_ns,front_m,rear_m,
               speed_mps,requested_mps,command_mps,steering_rad,brake,guard,phase,h_jepa_m,dots2_m,detail
            FROM batch ON CONFLICT (run_id,kind,truck,sim_ns,seq) DO NOTHING
        """, [records])
