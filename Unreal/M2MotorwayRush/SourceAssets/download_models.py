"""Downloads the game's 3D models from Sketchfab (glb) and writes CREDITS.md.
Token: Saved/sketchfab_token.txt (git-ignored)."""
import json, os, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "Models")
TOKEN = open(os.path.join(HERE, "..", "Saved", "sketchfab_token.txt")).read().strip()
MODELS = {
    "dog": "7dcc84a595d641fdba37c9d10b551577",
    "truck_paki": "b2d83b8170344f8eb4898eccd4032737",
    "truck_bedford": "07e10d41d3a6428886747f21c9b69ea4",
    "mehran": "07af5bfb6f484e3d93d97743ef04dfd0",
    "corolla": "aab1b90a73f7416890c31a8927cc5038",
    "civic": "c85044cb3e294bd5a1043a20afd3e263",
    "alto": "0fda9e9048524ddba8f13e64de958f70",
    "police": "b3306f377c694fb0925996411bd1c6d5",
    "coach": "5fcf60ce47004065a0616de70962f52c",
    "mosque": "b0ca82895c484acfa8e172b3881a2fb9",
    "mudhouse": "05a40bbcdacc48b4af93f60a6836ecb4",
}
credits = ["# 3D model credits", "", "Downloaded from Sketchfab. Attribution required by each license.", "",
           "| File | Model | Author | License | URL |", "|---|---|---|---|---|"]
for name, uid in MODELS.items():
    info = json.load(urllib.request.urlopen("https://api.sketchfab.com/v3/models/" + uid, timeout=30))
    req = urllib.request.Request("https://api.sketchfab.com/v3/models/%s/download" % uid, headers={"Authorization": "Token " + TOKEN})
    d = json.load(urllib.request.urlopen(req, timeout=60))
    glb = d.get("glb")
    if not glb:
        print("no glb for", name); continue
    dst = os.path.join(OUT, name + ".glb")
    if not os.path.exists(dst):
        urllib.request.urlretrieve(glb["url"], dst)
    print("%-14s %6.1f MB  %s" % (name, os.path.getsize(dst) / 1e6, info["name"]))
    credits.append("| %s.glb | %s | %s | %s | %s |" % (name, info["name"], info["user"]["displayName"], (info.get("license") or {}).get("label", "?"), info["viewerUrl"]))
open(os.path.join(HERE, "MODEL_CREDITS.md"), "w", encoding="utf-8").write("\n".join(credits) + "\n")
