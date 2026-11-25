#!/usr/bin/env python3
"""Publica o app na Vercel enviando os ficheiros diretamente pela API.

Porquê: no plano gratuito a Vercel não liga repositórios privados de organizações, por isso um `git push` não publica.
O token é lido de .env.local (linha vercel_token=...) e nunca é mostrado.

    python3 scripts/publicar.py            publica em produção
    python3 scripts/publicar.py --lista    mostra só os ficheiros que seriam enviados
"""
import hashlib, json, os, re, sys, time, urllib.error, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEAM = "team_AIsjRetkVd5QNIT3DDLsTRz4"
PROJECT = "prj_h4AHBgpNhAvQXmxPveBGndWVuI0H"
FOLDERS = ["api", "public", "src", "scripts", "test", "docs"]
FILES = ["package.json", "package-lock.json", "vercel.json", "server.js", "README.md", ".gitignore", ".env.example"]


def paths():
    out = [f for f in FILES if os.path.isfile(os.path.join(ROOT, f))]
    for folder in FOLDERS:
        for base, _, names in os.walk(os.path.join(ROOT, folder)):
            out += [os.path.relpath(os.path.join(base, n), ROOT) for n in names if not n.startswith(".")]
    return sorted(out)


def token():
    for line in open(os.path.join(ROOT, ".env.local")):
        m = re.match(r"\s*vercel_token\s*=\s*(.*)\s*$", line)
        if m:
            return m.group(1).strip().strip('"').strip("'")
    sys.exit("Falta a linha vercel_token= em .env.local")


def call(tok, method, path, body=None, raw=None, headers=None):
    sep = "&" if "?" in path else "?"
    req = urllib.request.Request(f"https://api.vercel.com{path}{sep}teamId={TEAM}", method=method)
    req.add_header("Authorization", "Bearer " + tok)
    data = raw
    if body is not None:
        data = json.dumps(body).encode()
        req.add_header("Content-Type", "application/json")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, data, timeout=60) as r:
            text = r.read().decode()
            return r.status, (json.loads(text) if text else {})
    except urllib.error.HTTPError as e:
        text = e.read().decode()
        try:
            return e.code, json.loads(text)
        except ValueError:
            return e.code, {"raw": text[:300]}


def main():
    listed = paths()
    if "--lista" in sys.argv:
        print("\n".join(listed))
        print(f"{len(listed)} ficheiros")
        return
    tok, files = token(), []
    for p in listed:
        data = open(os.path.join(ROOT, p), "rb").read()
        sha = hashlib.sha1(data).hexdigest()
        status, out = call(tok, "POST", "/v2/files", raw=data, headers={"x-vercel-digest": sha, "Content-Type": "application/octet-stream"})
        if status >= 300:
            sys.exit(f"Falhou o envio de {p}: {status} {out}")
        files.append({"file": p, "sha": sha, "size": len(data)})
    status, out = call(tok, "POST", "/v13/deployments?skipAutoDetectionConfirmation=1",
                       {"name": "brm-stand", "project": PROJECT, "target": "production", "files": files, "projectSettings": {"framework": None}})
    if status >= 300:
        sys.exit(f"A Vercel recusou a publicação: {status} {out.get('error')}")
    print(f"{len(files)} ficheiros enviados. A publicar…")
    for _ in range(60):
        time.sleep(5)
        _, d = call(tok, "GET", f"/v13/deployments/{out['id']}")
        if d.get("readyState") in ("READY", "ERROR", "CANCELED"):
            break
    print("Estado:", d.get("readyState"), "· região:", d.get("regions"), "·", ", ".join(d.get("alias") or []))
    if d.get("readyState") != "READY":
        sys.exit(d.get("errorMessage") or "A publicação não ficou pronta.")


if __name__ == "__main__":
    main()
