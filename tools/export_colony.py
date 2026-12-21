"""Reads the game's menu ship (Marathon/view/colony.tscn) into planet/colony.json for the site.

Usage: python3 tools/export_colony.py ../MarathonCollection/Marathon/view/colony.tscn
"""
import json, re, sys

text = open(sys.argv[1]).read()
blocks = re.split(r"\n(?=\[)", text)
resources, nodes = {}, []
vec = lambda s: [float(v) for v in re.findall(r"-?[\d.]+", s.replace("Vector3", ""))]
for block in blocks:
    head = block.split("\n", 1)[0]
    props = dict(re.findall(r"^(\S+) = (.+)$", block, re.M))
    if head.startswith("[sub_resource"):
        rid = re.search(r'id="([^"]+)"', head).group(1)
        kind = re.search(r'type="([^"]+)"', head).group(1)
        entry = {"type": kind}
        for key, value in props.items():
            name = key.split("/")[-1]
            entry[name] = value == "true" if value in ("true", "false") else vec(value) if "Vector3" in value else float(value) if re.fullmatch(r"-?[\d.]+", value) else value
        resources[rid] = entry
    elif head.startswith("[node") and "MeshInstance3D" in head:
        ref = lambda key: re.search(r'"([^"]+)"', props[key]).group(1)
        nodes.append({
            "name": re.search(r'name="([^"]+)"', head).group(1),
            "mesh": ref("mesh"),
            "material": ref("material_override"),
            "position": vec(props.get("position", "0,0,0")),
            "rotation": vec(props.get("rotation", "0,0,0")),
            "scale": vec(props.get("scale", "1,1,1")),
        })
meshes = {k: v for k, v in resources.items() if v["type"].endswith("Mesh")}
materials = {k: {"rock": v.get("rock", False), "paint": v["paint"]} for k, v in resources.items() if v["type"] == "ShaderMaterial"}
json.dump({"meshes": meshes, "materials": materials, "nodes": nodes}, open("planet/colony.json", "w"), separators=(",", ":"))
print(len(nodes), "nodes,", list(meshes), list(materials))
