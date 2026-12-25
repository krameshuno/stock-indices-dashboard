"""Publish files to Firebase Hosting through its REST API.

The firebase command line tool takes about half a minute to install and run. This takes a few
seconds, which matters for a site that is published many times a day.
"""

from __future__ import annotations

import gzip
import hashlib
import json

from google.auth.transport.requests import AuthorizedSession
from google.oauth2 import service_account

API = "https://firebasehosting.googleapis.com/v1beta1"
SCOPES = ["https://www.googleapis.com/auth/firebase", "https://www.googleapis.com/auth/cloud-platform"]
KEEP_VERSIONS = 20      # older ones are deleted, so storage stays tiny


class Site:
    def __init__(self, site: str, key: str):
        info = json.loads(key)
        self.site, self.project = site, info["project_id"]
        self.http = AuthorizedSession(service_account.Credentials.from_service_account_info(info, scopes=SCOPES))

    def call(self, method: str, path: str, **kwargs) -> dict:
        response = self.http.request(method, f"{API}/{path}", timeout=30, **kwargs)
        if not response.ok:
            raise RuntimeError(f"Firebase answered {response.status_code} to {method} {path}: {response.text[:300]}")
        return response.json() if response.content else {}

    def create_if_missing(self) -> None:
        """Create the site and limit how many old versions it keeps. Safe to run again."""
        found = self.http.get(f"{API}/projects/{self.project}/sites/{self.site}", timeout=30)
        if found.status_code == 404:
            self.call("POST", f"projects/{self.project}/sites", params={"siteId": self.site}, json={})
            print(f"Created the Hosting site {self.site}")
        self.call("PATCH", f"sites/{self.site}/config", params={"updateMask": "maxVersions"}, json={"maxVersions": str(KEEP_VERSIONS)})

    def publish(self, files: dict[str, bytes], headers: dict[str, dict[str, str]], redirects: list[tuple[str, str]] = ()) -> None:
        """Replace the whole site with these files ({"/index.html": b"..."}). Redirects are
        (path, address) pairs, and the first match wins."""
        packed = {path: gzip.compress(content, mtime=0) for path, content in files.items()}
        hashes = {path: hashlib.sha256(content).hexdigest() for path, content in packed.items()}
        config = {"headers": [{"glob": path, "headers": values} for path, values in headers.items()]}
        if redirects:
            config["redirects"] = [{"glob": path, "statusCode": 302, "location": to} for path, to in redirects]
        version = self.call("POST", f"sites/{self.site}/versions", json={"config": config})["name"]
        wanted = self.call("POST", f"{version}:populateFiles", json={"files": hashes})
        for path, digest in hashes.items():
            if digest in wanted.get("uploadRequiredHashes", []):
                upload = self.http.post(f"{wanted['uploadUrl']}/{digest}", data=packed[path], timeout=30,
                                        headers={"Content-Type": "application/octet-stream"})
                upload.raise_for_status()
        self.call("PATCH", version, params={"updateMask": "status"}, json={"status": "FINALIZED"})
        self.call("POST", f"sites/{self.site}/releases", params={"versionName": version}, json={})
