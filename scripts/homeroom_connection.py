"""Outbound Homeroom client. Handlers and destinations come from the host."""
import json
import os
import re
from urllib import request


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Connection:
    def __init__(self):
        origin = os.environ["HOMEROOM_URL"].rstrip("/")
        token = os.environ["HOMEROOM_CONNECTION_TOKEN"]
        if not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::\d+)?", origin):
            raise ValueError("Set HOMEROOM_URL to the HTTPS origin.")
        if not re.fullmatch(r"hq_host_[\w-]{43}", token, re.ASCII):
            raise ValueError("Check the connection token.")
        self._base = origin + "/oauth/connections/"
        self._token = token
        self._client = request.build_opener(NoRedirect())

    def _post(self, path, data):
        body = json.dumps(data, separators=(",", ":"), allow_nan=False).encode()
        message = request.Request(self._base + path, data=body, headers={
            "Authorization": "Bearer " + self._token, "Content-Type": "application/json"})
        with self._client.open(message, timeout=25) as response:
            return json.load(response)

    def run(self, adapters):
        """Each local adapter is (supported permissions, callback). Run once."""
        offered = [name + "." + key for name, (keys, _) in adapters.items() for key in keys]
        reply = self._post("hello", {"capabilities": offered})
        failed = []
        for entry in reply["bindings"]:
            name = entry["elective"]
            binding = entry["binding"]
            permissions = frozenset(entry["permissions"])
            if (name not in adapters or not re.fullmatch(r"[a-z][a-z0-9_]{0,23}", name)
                    or not re.fullmatch(r"[a-f0-9-]{36}", binding)
                    or not permissions or not permissions.issubset(adapters[name][0])):
                raise ValueError("Unexpected binding.")
            path = name + "/" + binding + "/"

            def send(operation, data, prefix=path):
                if operation not in ("poll", "confirm", "finish"):
                    raise ValueError("Unsupported operation.")
                return self._post(prefix + operation, data)

            try:
                adapters[name][1](send, permissions)
            except Exception:
                failed.append(name)
        if failed:
            raise RuntimeError("Check these Electives: " + ", ".join(failed))
        return len(reply["bindings"])
