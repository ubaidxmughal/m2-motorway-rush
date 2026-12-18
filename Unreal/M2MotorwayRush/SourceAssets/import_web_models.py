"""Imports the browser game's converted vehicles (SourceAssets/Models/web/*.glb, made by tools/export-unreal-models.mjs)
into /Game/M2/Models/web/<key>/ as one combined static mesh each, then writes Saved/web_model_report.txt."""
import os
import unreal

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "Models", "web")
eal = unreal.EditorAssetLibrary
mgr = unreal.InterchangeManager.get_interchange_manager_scripted()
done = []
for f in sorted(os.listdir(SRC)):
    if not f.endswith(".glb"):
        continue
    key = f[:-4]
    only = os.environ.get("M2_ONLY")
    if only and key not in only.split(","):
        continue
    dest = "/Game/M2/Models/web/" + key
    if eal.does_directory_exist(dest):
        eal.delete_directory(dest)
    src = mgr.create_source_data(os.path.join(SRC, f))
    params = unreal.ImportAssetParameters()
    params.is_automated = True
    pipe = unreal.InterchangeGenericAssetsPipeline()
    mp = pipe.get_editor_property("mesh_pipeline")
    mp.set_editor_property("combine_static_meshes_behavior", unreal.InterchangeCombineStaticMeshesBehavior.VISIBLE_ONLY)
    params.override_pipelines.append(unreal.SoftObjectPath(pipe.get_path_name()))
    mgr.import_asset(dest, src, params)
    done.append(key)
    unreal.log("M2 web import: %s" % key)
unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, True)

lines = []
for key in done:
    path = "/Game/M2/Models/web/%s/%s" % (key, key)
    a = eal.load_asset(path)
    if isinstance(a, unreal.StaticMesh):
        b = a.get_bounding_box()
        mats = [m.get_editor_property("material_slot_name") for m in a.get_editor_property("static_materials")]
        lines.append("%s ok size=(%.0f, %.0f, %.0f) tris=%d mats=%s" % (key, b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z, a.get_num_triangles(0), mats[:8]))
    else:
        lines.append("%s MISSING (assets: %s)" % (key, eal.list_assets("/Game/M2/Models/web/" + key)[:5]))
open(os.path.join(HERE, "..", "Saved", "web_model_report.txt"), "w").write("\n".join(lines))
